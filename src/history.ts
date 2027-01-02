// The recording history in the full view: the list on the left, the chosen recording on the right.
import "./bridge";
import type { Recording } from "./bridge";
import { makeImages } from "./images";
import { showTranscript, transcriptWord } from "./transcript-view";

const api = window.inmeeting;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const list = el<HTMLUListElement>("list");
const empty = el("empty");
const player = el("player");
const title = el("title");
const meta = el("meta");
const video = el<HTMLVideoElement>("video");
const missing = el("missing");
const confirm = el<HTMLDialogElement>("confirm");

let recordings: Recording[] = [];
let chosen: Recording | null = null;
let makingImages = false;

function length(seconds: number | null) {
  if (seconds === null) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const CLOCK =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" class="size-4 shrink-0"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>';

/** How long the recording is, marked with a clock, then the word about its transcript. */
function showDetails(node: HTMLElement, recording: Recording) {
  node.classList.add("flex", "flex-wrap", "items-center", "gap-x-1.5");
  node.replaceChildren();
  const time = length(recording.durationSeconds);
  if (time) {
    node.insertAdjacentHTML("beforeend", CLOCK);
    const span = document.createElement("span");
    span.className = "tabular-nums";
    span.textContent = time;
    span.setAttribute("aria-label", `Length ${time}`);
    node.append(span);
  }
  const word = transcriptWord(recording.transcript);
  if (word) node.append(time ? ` · ${word}` : word);
}

function choose(recording: Recording) {
  chosen = recording;
  title.textContent = recording.title;
  showDetails(meta, recording);
  video.hidden = recording.missing;
  // A sound file has no picture: the player shrinks to its controls.
  const sound = recording.kind === "audio";
  video.classList.toggle("flex-[3]", !sound);
  video.classList.toggle("h-14", sound);
  video.classList.toggle("shrink-0", sound);
  missing.hidden = !recording.missing;
  if (recording.posterUrl) video.poster = recording.posterUrl;
  else video.removeAttribute("poster");
  if (!recording.missing && video.src !== recording.url) video.src = recording.url;
  showTranscript(recording);
  draw();
}

function draw() {
  empty.hidden = recordings.length > 0;
  player.hidden = recordings.length === 0;
  list.replaceChildren(
    ...recordings.map((recording) => {
      const button = document.createElement("button");
      const on = recording.id === chosen?.id;
      button.className = `flex min-h-11 w-full items-center gap-3 rounded-lg p-2 text-left ${on ? "bg-brand-light" : "hover:bg-brand-light/60"}`;
      const picture = document.createElement(recording.thumbUrl ? "img" : "span");
      picture.className = "aspect-video w-24 shrink-0 rounded-md bg-line object-cover";
      if (picture instanceof HTMLImageElement && recording.thumbUrl) {
        picture.src = recording.thumbUrl;
        picture.alt = "";
      }
      const text = document.createElement("span");
      text.className = "min-w-0";
      const name = document.createElement("span");
      name.className = "block text-base font-semibold";
      name.textContent = recording.title;
      const sub = document.createElement("span");
      sub.className = "text-sm text-ink-soft";
      showDetails(sub, recording);
      text.append(name, sub);
      button.append(picture, text);
      button.addEventListener("click", () => choose(recording));
      const item = document.createElement("li");
      item.append(button);
      return item;
    }),
  );
}

const needsImages = (r: Recording) => !r.thumbUrl && !r.missing && r.kind === "video";

/** Makes the poster and thumbnail for recordings that have none yet, one at a time. */
async function fillImages() {
  if (makingImages) return;
  makingImages = true;
  try {
    for (const recording of recordings.filter(needsImages)) {
      await makeImages(recording).catch((error) => console.error("No images for", recording.id, error));
    }
  } finally {
    makingImages = false;
  }
  recordings = await api.listRecordings();
  const again = recordings.find((recording) => recording.id === chosen?.id);
  if (again) choose(again);
  else draw();
}

/** Reads the history again. A new recording becomes the chosen one. */
export async function loadHistory(pickNewest = false) {
  recordings = await api.listRecordings();
  const keep = (pickNewest ? undefined : recordings.find((recording) => recording.id === chosen?.id)) ?? recordings[0];
  if (keep) choose(keep);
  else draw();
  if (recordings.some(needsImages)) void fillImages();
}

/** Stops playback, for when the window shrinks to the small view. */
export function pausePlayer() {
  video.pause();
}

// Adding files the user already has: with the button, or by dropping them on the list.
const side = el("recordings-side");
const addNote = el("add-note");
const ADD_HINT = "Or drop a sound or video file here.";

async function addFiles(files?: File[]) {
  addNote.textContent = "Adding.";
  try {
    const { added, refused } = await api.addFiles(files);
    addNote.textContent =
      refused.length > 0
        ? `"${refused.join('", "')}" is not a sound or video file. InMeeting can add MP4, MOV, WebM, M4A, MP3 and WAV files.`
        : ADD_HINT;
    if (added > 0) await loadHistory(true);
  } catch (error) {
    console.error("Adding a file failed:", error);
    addNote.textContent = "The file could not be added.";
  }
}
el("add-file").addEventListener("click", () => void addFiles());
side.addEventListener("dragover", (event) => {
  event.preventDefault();
  side.classList.add("bg-brand-light");
});
side.addEventListener("dragleave", () => side.classList.remove("bg-brand-light"));
side.addEventListener("drop", (event) => {
  event.preventDefault();
  side.classList.remove("bg-brand-light");
  const files = [...(event.dataTransfer?.files ?? [])];
  if (files.length > 0) void addFiles(files);
});
// A file dropped anywhere else must not replace the app with the file.
window.addEventListener("dragover", (event) => event.preventDefault());
window.addEventListener("drop", (event) => event.preventDefault());

// A transcript moved on: waiting, being written, done or failed.
api.onTranscript((state) => {
  const recording = recordings.find((r) => r.id === state.id);
  if (!recording) return;
  recording.transcript = state;
  if (chosen?.id === state.id) choose(recording);
  else draw();
});

// An imported recording has no length until it has been opened once.
video.addEventListener("loadedmetadata", async () => {
  if (chosen && chosen.durationSeconds === null && Number.isFinite(video.duration)) {
    await api.setDuration(chosen.id, video.duration);
    await loadHistory();
  }
});
el("delete").addEventListener("click", () => {
  if (!chosen) return;
  el("confirm-title").textContent = `Delete "${chosen.title}"?`;
  confirm.showModal();
});
el("confirm-cancel").addEventListener("click", () => confirm.close());
el("confirm-delete").addEventListener("click", async () => {
  confirm.close();
  if (!chosen) return;
  // Let go of the file first, or it cannot be moved while the player holds it.
  video.removeAttribute("src");
  video.load();
  await api.deleteRecording(chosen.id);
  await loadHistory(true);
});
