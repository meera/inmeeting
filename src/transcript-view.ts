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

function drawLines() {
  const wanted = search.value.trim().toLowerCase();
  current = -1;
  lines.replaceChildren(
    ...segments.flatMap((segment, index) => {
      if (wanted && !segment.text.toLowerCase().includes(wanted)) return [];
      const button = document.createElement("button");
      button.className = "block w-full rounded-[10px] border border-transparent px-3 py-2.5 text-left text-base leading-relaxed hover:bg-brand/60";
      button.dataset.index = String(index);
      // The speaker and a small time on one line, then the words at full width.
      const head = document.createElement("span");
      head.className = "mb-0.5 flex items-baseline gap-2 text-[13px] font-bold";
      if (segment.speaker) {
        const who = document.createElement("span");
        who.className = segment.speaker === "SPEAKER_00" ? "text-jay-light" : "text-gold";
        who.textContent = speakerName(segment.speaker);
        head.append(who);
      }
      const time = document.createElement("span");
      time.className = "text-xs font-normal tabular-nums text-mist";
      time.textContent = clock(segment.start);
      head.append(time);
      button.append(head, segment.text);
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
    // The line being spoken: a lighter box all around, never a stripe on one side.
    button.classList.toggle("bg-brand", on);
    button.classList.toggle("border-navy-line", on);
    button.classList.toggle("border-transparent", !on);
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
  box.classList.toggle("flex-[3]", done);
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
