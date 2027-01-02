// The app's one page. It has two views: a small see-through card that floats above the
// meeting, and a full view with the recording history. It records the meeting window, the
// other people (the computer's sound) and the user (the microphone) into one file.
import "./bridge";
import { fixedSize, frameSize } from "./fixed-size";
import { loadHistory, pausePlayer, showHome } from "./history";
import { loadTips } from "./tips";
import { loadTranscriptSettings } from "./transcript-settings";

const api = window.inmeeting;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
// A control that exists in both views has one data-role, and every copy is updated.
const all = <T extends HTMLElement = HTMLElement>(role: string) => [
  ...document.querySelectorAll<T>(`[data-role="${role}"]`),
];
const setText = (role: string, text: string) => all(role).forEach((node) => (node.textContent = text));
const setNote = (text: string) => setText("note", text);
const setMeter = (role: string, value: number) => all<HTMLMeterElement>(role).forEach((meter) => (meter.value = value));

type Session = {
  recorder: MediaRecorder;
  streams: MediaStream[];
  audio: AudioContext;
  timer: number;
  startedAt: number;
};

let session: Session | null = null;
let tipShowing = false;

/** The guidance overlay comes on with a recording. The button turns it on or off by hand. */
async function setTip(visible: boolean) {
  await api.showTip(visible);
  tipShowing = visible;
  setText("tip", visible ? "Hide tip" : "Show tip");
}

/** The full view has three screens. The jay and the wordmark lead back to the first. */
type Screen = "recordings" | "tips" | "settings";
function setScreen(screen: Screen) {
  if (screen !== "recordings") pausePlayer();
  el("screen-recordings").hidden = screen !== "recordings";
  el("screen-tips").hidden = screen !== "tips";
  el("screen-settings").hidden = screen !== "settings";
  for (const button of document.querySelectorAll<HTMLElement>("[data-screen]")) {
    const on = button.dataset.screen === screen;
    button.classList.toggle("bg-brand", on);
    button.classList.toggle("text-cloud", on);
    button.classList.toggle("text-mist", !on);
  }
  if (screen === "recordings") showHome();
  if (screen === "tips") void loadTips();
  if (screen === "settings") void loadTranscriptSettings();
}

/** Switches between the small card and the full window. */
async function setView(view: "small" | "full") {
  if (view === "small") pausePlayer();
  await api.setView(view);
  el("small").hidden = view !== "small";
  el("full").hidden = view !== "full";
  if (view === "full") await loadHistory();
}

// MP4 opens in QuickTime. WebM is the fallback every Chromium build supports.
const FORMATS = [
  // avc1, not avc3: QuickTime shows no picture for avc3. avc1 allows one picture size
  // per file, which is why the video goes through fixedSize() first.
  { mime: "video/mp4;codecs=avc1,mp4a.40.2", extension: "mp4" },
  { mime: "video/webm;codecs=vp9,opus", extension: "webm" },
  { mime: "video/webm", extension: "webm" },
] as const;

function setStatus(text: string, recording: boolean) {
  setText("status", text);
  for (const dot of all("dot")) {
    dot.classList.toggle("bg-alarm", recording);
    dot.classList.toggle("animate-pulse", recording);
    dot.classList.toggle("bg-current", !recording);
    dot.classList.toggle("opacity-40", !recording);
  }
  setText("toggle-label", recording ? "Stop" : "Record");
  // Gold with navy words invites a press. Red with white words means it is running.
  for (const toggle of all("toggle")) {
    toggle.classList.toggle("bg-recording", recording);
    toggle.classList.toggle("text-white", recording);
    toggle.classList.toggle("bg-gold", !recording);
    toggle.classList.toggle("text-brand-deep", !recording);
  }
}

/** Loudness of one source, 0 to 1, for the two small meters. */
function level(analyser: AnalyserNode, buffer: Float32Array<ArrayBuffer>) {
  analyser.getFloatTimeDomainData(buffer);
  let sum = 0;
  for (const sample of buffer) sum += sample * sample;
  return Math.min(1, Math.sqrt(sum / buffer.length) * 4);
}

async function start() {
  // No recording until the user has promised to ask the others for permission.
  if (!(await api.pledgeAccepted())) {
    await api.openPledge();
    setNote("Read the promise in the new window, then press Record again.");
    return;
  }

  const before = await api.permissions();
  if (before.microphone !== "granted" && !(await api.askMicrophone())) {
    setNote("Allow the microphone in System Settings, then try again.");
    return;
  }

  // The computer's sound first: it needs no choice from the user.
  let sound: MediaStream | null = null;
  try {
    await api.captureMode("sound");
    sound = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    for (const track of sound.getVideoTracks()) {
      track.stop();
      sound.removeTrack(track);
    }
  } catch (error) {
    console.error("Sound capture failed:", error);
  }

  // The system picker opens here. The user chooses the Zoom window, or the browser
  // window that holds the Meet call. Only that window is recorded.
  const size = frameSize(await api.largestScreen());
  let display: MediaStream;
  try {
    await api.captureMode("window");
    display = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30, width: { max: size.width }, height: { max: size.height } },
      audio: false,
    });
  } catch (error) {
    console.error("Window capture failed:", error);
    for (const track of sound?.getTracks() ?? []) track.stop();
    setNote("No window was chosen. Press Record and pick the meeting window.");
    return;
  }
  const others = sound ?? new MediaStream();
  console.log("Tracks:", [...display.getTracks(), ...others.getTracks()].map((t) => `${t.kind}: ${t.label}`).join(", "));

  // A plain microphone, with no echo cancelling. On a Mac, echo cancelling switches the
  // whole computer into "voice" sound, and the user hears their call change the moment
  // recording starts. The cost: with loudspeakers on, the microphone also hears the others.
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });

  // Mix both sounds into one track, and tap each one for its meter.
  const audio = new AudioContext();
  const mixed = audio.createMediaStreamDestination();
  // Each sound is also kept apart, for the speech model: that is how the transcript knows
  // who spoke. If this part cannot start, the recording goes on without it.
  const listeners: (() => void)[] = [];
  const quiet = audio.createGain();
  quiet.gain.value = 0;
  quiet.connect(mixed);
  const canListen = await audio.audioWorklet.addModule("pcm-worklet.js").then(
    () => true,
    (error) => {
      console.error("No separate sounds for the transcript:", error);
      return false;
    },
  );
  const tap = (stream: MediaStream, name: "you" | "others") => {
    const analyser = audio.createAnalyser();
    if (stream.getAudioTracks().length > 0) {
      const source = audio.createMediaStreamSource(stream);
      source.connect(analyser);
      source.connect(mixed);
      if (canListen) {
        listeners.push(() => {
          const listener = new AudioWorkletNode(audio, "pcm");
          listener.port.onmessage = (event: MessageEvent<ArrayBuffer>) => api.writeSound(name, event.data);
          source.connect(listener);
          // It makes no sound itself. Joining the mix keeps it running.
          listener.connect(quiet);
        });
      }
    }
    return analyser;
  };
  const micTap = tap(mic, "you");
  const othersTap = tap(others, "others");

  const picture = fixedSize(display.getVideoTracks()[0], size.width, size.height);
  const format = FORMATS.find((f) => MediaRecorder.isTypeSupported(f.mime)) ?? FORMATS[2];
  const recorder = new MediaRecorder(
    new MediaStream([picture, ...mixed.stream.getAudioTracks()]),
    { mimeType: format.mime, videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 128_000 },
  );
  await api.startFile(format.extension);
  recorder.ondataavailable = async (event) => {
    if (event.data.size > 0) api.writeChunk(await event.data.arrayBuffer());
  };

  const startedAt = Date.now();
  const buffer = new Float32Array(micTap.fftSize);
  const timer = window.setInterval(() => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    setText("clock", `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`);
    setMeter("mic", level(micTap, buffer));
    setMeter("others", level(othersTap, buffer));
  }, 200);

  // If the user ends the capture from the macOS menu bar, finish cleanly.
  display.getVideoTracks()[0]?.addEventListener("ended", () => void stop());

  // The separate sounds start with the video, so their times match it.
  for (const listen of listeners) listen();
  recorder.start(1000);
  session = { recorder, streams: [display, others, mic, new MediaStream([picture])], audio, timer, startedAt };
  setNote(
    others.getAudioTracks().length > 0
      ? "Tell everyone you are recording, and get their OK."
      : "The computer's sound was not captured. The others will be missing.",
  );
  setStatus("Recording", true);
  // Get out of the way of the meeting: shrink to the small card.
  await setView("small");
  await setTip(true);
}

async function stop() {
  if (!session) return;
  const { recorder, streams, audio, timer, startedAt } = session;
  session = null;
  window.clearInterval(timer);

  // Wait for the last piece of the file before closing it.
  const stopped = new Promise((resolve) => recorder.addEventListener("stop", resolve, { once: true }));
  recorder.stop();
  await stopped;
  await new Promise((resolve) => setTimeout(resolve, 200));
  for (const stream of streams) for (const track of stream.getTracks()) track.stop();
  await audio.close();

  const bytes = await api.finishFile((Date.now() - startedAt) / 1000);
  setMeter("mic", 0);
  setMeter("others", 0);
  setNote(bytes > 0 ? "Saved. It is first in the list." : "Nothing was saved.");
  await loadHistory(true);
  setStatus("Ready", false);
  await setTip(false);
}

let busy = false;
// True when the app itself started this recording because it noticed a meeting.
let startedByMeeting = false;

/** Starts a recording, or stops the one that is running. */
async function toggleRecording() {
  if (busy) return;
  busy = true;
  all<HTMLButtonElement>("toggle").forEach((button) => (button.disabled = true));
  try {
    await (session ? stop() : start());
  } catch (error) {
    console.error("Recording failed:", error);
    setNote(error instanceof Error ? error.message : "Recording failed.");
    setStatus("Ready", false);
  } finally {
    busy = false;
    all<HTMLButtonElement>("toggle").forEach((button) => (button.disabled = false));
  }
}
all("toggle").forEach((button) =>
  button.addEventListener("click", () => {
    startedByMeeting = false;
    void toggleRecording();
  }),
);

// The main process raises these two events when it notices a meeting begin or end.
window.addEventListener("meeting-started", async (event) => {
  if (session || busy) return;
  setNote(`${(event as CustomEvent<string>).detail} meeting found. Choose its window to record it.`);
  await toggleRecording();
  startedByMeeting = session !== null;
});
window.addEventListener("meeting-ended", () => {
  if (session && startedByMeeting) void toggleRecording();
});
all("tip").forEach((button) => button.addEventListener("click", () => void setTip(!tipShowing)));
all("open").forEach((button) => button.addEventListener("click", () => void setView("full")));
all("shrink").forEach((button) => button.addEventListener("click", () => void setView("small")));
// Quitting in the middle of a recording saves it first, so nothing is lost.
async function quit() {
  if (session) await stop();
  api.quit();
}
all("quit").forEach((button) => button.addEventListener("click", () => void quit()));

for (const button of document.querySelectorAll<HTMLElement>("[data-screen]")) {
  button.addEventListener("click", () => setScreen((button.dataset.screen ?? "recordings") as Screen));
}
el("go-home").addEventListener("click", () => setScreen("recordings"));

const autoRecord = el<HTMLInputElement>("auto-record");
autoRecord.addEventListener("change", () => void api.setAutoRecord(autoRecord.checked));
void api.getAutoRecord().then((on) => (autoRecord.checked = on));

// The app opens in the full view, on the recordings.
setScreen("recordings");
void loadHistory();
