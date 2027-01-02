// The transcript under the video: its lines when it exists, a progress line while it is
// being written, and one button to write it for a recording that has none.
import "./bridge";
import type { Recording, TranscriptSegment, TranscriptState } from "./bridge";

const api = window.inmeeting;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const video = el<HTMLVideoElement>("video");
const box = el("transcript");
const lines = el<HTMLOListElement>("transcript-lines");
const note = el("transcript-note");
const bar = el<HTMLProgressElement>("transcript-progress");
const search = el<HTMLInputElement>("transcript-search");
const copy = el<HTMLButtonElement>("transcript-copy");
const save = el<HTMLButtonElement>("transcript-save");
const write = el<HTMLButtonElement>("transcript-write");
const stop = el<HTMLButtonElement>("transcript-stop");

let shown: Recording | null = null;
let segments: TranscriptSegment[] = [];
/** The recording whose lines are loaded, so they are read from disk once. */
let loadedFor = "";
let current = -1;

// The microphone is always the first tag and the call's sound the second.
const NAMES: Record<string, string> = { SPEAKER_00: "You", SPEAKER_01: "Others" };
export const speakerName = (tag: string) => (tag ? (NAMES[tag] ?? `Speaker ${Number(tag.replace(/\D/g, ""))}`) : "");

function clock(seconds: number) {
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${String(m).padStart(2, "0")}:${s}`;
}

/** The short word shown next to a recording's length in the list. */
export function transcriptWord(state: TranscriptState) {
  if (state.state === "done") return "Transcript";
  if (state.state === "working") return "Writing transcript";
  if (state.state === "waiting") return "Transcript waiting";
  return "";
}

function drawLines() {
  const wanted = search.value.trim().toLowerCase();
  current = -1;
  lines.replaceChildren(
    ...segments.flatMap((segment, index) => {
      if (wanted && !segment.text.toLowerCase().includes(wanted)) return [];
      const button = document.createElement("button");
      button.className = "flex w-full gap-3 rounded-lg p-2 text-left text-base hover:bg-brand-light/60";
      button.dataset.index = String(index);
      // The time is only a marker: small, and close to the words it marks.
      const time = document.createElement("span");
      time.className = "w-11 shrink-0 pt-1 text-xs tabular-nums text-ink-soft";
      time.textContent = clock(segment.start);
      const text = document.createElement("span");
      text.className = "min-w-0 flex-1";
      if (segment.speaker) {
        const who = document.createElement("span");
        who.className = `block text-sm font-bold ${segment.speaker === "SPEAKER_00" ? "text-jay" : "text-brass-deep"}`;
        who.textContent = speakerName(segment.speaker);
        text.append(who);
      }
      text.append(segment.text);
      button.append(time, text);
      button.addEventListener("click", () => {
        video.currentTime = segment.start;
        void video.play();
      });
      const item = document.createElement("li");
      item.append(button);
      return [item];
    }),
  );
  if (wanted && lines.children.length === 0) note.textContent = "No line has these words.";
  else if (shown?.transcript.state === "done") note.textContent = "Made on this Mac. Nothing was sent anywhere.";
}

/** Lights up the line being spoken, and keeps it in view. */
function follow() {
  const at = video.currentTime;
  const index = segments.findIndex((segment, i) => at >= segment.start && at < (segments[i + 1]?.start ?? Infinity));
  if (index === current) return;
  current = index;
  for (const button of lines.querySelectorAll<HTMLElement>("button")) {
    const on = Number(button.dataset.index) === index;
    button.classList.toggle("bg-brand-light", on);
    if (on && !video.paused) button.scrollIntoView({ block: "nearest" });
  }
}

async function draw() {
  if (!shown) return;
  const { state, doneSeconds = 0, totalSeconds = 0, error } = shown.transcript;
  const done = state === "done";
  const busy = state === "working" || state === "waiting";
  search.hidden = copy.hidden = save.hidden = !done;
  write.hidden = done || busy || shown.missing;
  stop.hidden = !busy;
  bar.hidden = state !== "working";
  box.classList.toggle("flex-[2]", done);
  bar.value = totalSeconds > 0 ? doneSeconds / totalSeconds : 0;

  if (!done) {
    segments = [];
    loadedFor = "";
    lines.replaceChildren();
    if (state === "working") {
      const minutes = (seconds: number) => Math.max(1, Math.round(seconds / 60));
      note.textContent = totalSeconds > 0 ? `Writing the transcript on this Mac: ${minutes(doneSeconds)} of ${minutes(totalSeconds)} minutes done.` : "Writing the transcript on this Mac.";
    } else if (state === "waiting") note.textContent = "Waiting for its turn. Transcripts are written one at a time, and not while you record.";
    else note.textContent = state === "failed" ? (error ?? "The transcript could not be written.") : "";
    return;
  }
  if (loadedFor !== shown.id) {
    const id = shown.id;
    const loaded = (await api.getTranscript(id)) ?? [];
    if (shown?.id !== id) return;
    segments = loaded;
    loadedFor = id;
    search.value = "";
  }
  drawLines();
  follow();
}

/** Shows the transcript part for the chosen recording. */
export function showTranscript(recording: Recording) {
  shown = recording;
  void draw();
}

/** Makes the sound file for an older recording from its video, then puts it in line. */
async function makeSound(recording: Recording) {
  note.textContent = "Getting the sound ready.";
  const bytes = await api.readVideo(recording.id);
  // Decoding inside a 16 kHz context gives the sound at the rate the model wants.
  const sound = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes);
  const pcm = new Int16Array(sound.length);
  const channels = Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i));
  for (let i = 0; i < sound.length; i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i] ?? 0;
    pcm[i] = Math.round(Math.max(-1, Math.min(1, sample / channels.length)) * 32767);
  }
  await api.saveMixedSound(recording.id, pcm.buffer);
}

write.addEventListener("click", async () => {
  if (!shown) return;
  const recording = shown;
  write.disabled = true;
  try {
    if (!(await api.startTranscript(recording.id))) await makeSound(recording);
  } catch (error) {
    console.error("No sound for the transcript:", error);
    note.textContent = "The sound of this recording could not be read.";
  } finally {
    write.disabled = false;
  }
});
stop.addEventListener("click", () => shown && void api.stopTranscript(shown.id));
search.addEventListener("input", drawLines);
copy.addEventListener("click", async () => {
  await api.copyText(segments.map((segment) => (segment.speaker ? `${speakerName(segment.speaker)}: ${segment.text}` : segment.text)).join("\n\n"));
  const label = copy.querySelector("span");
  if (!label) return;
  label.textContent = "Copied";
  setTimeout(() => (label.textContent = "Copy"), 1500);
});
save.addEventListener("click", () => shown && void api.saveTranscript(shown.id));
video.addEventListener("timeupdate", follow);
