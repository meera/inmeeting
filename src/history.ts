// The recordings in the full view: Home lists them as rows, and a row opens one recording
// on its own screen, with our own player and the transcript under it.
import "./bridge";
import type { Recording, TranscriptState } from "./bridge";
import { makeImages } from "./images";
import { showTranscript } from "./transcript-view";

const api = window.inmeeting;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const home = el("home");
const detail = el("detail");
const list = el<HTMLUListElement>("list");
const empty = el("empty");
const title = el("title");
const meta = el("meta");
const video = el<HTMLVideoElement>("video");
const controls = el("controls");
const missing = el("missing");
const confirm = el<HTMLDialogElement>("confirm");

let recordings: Recording[] = [];
/** The recording that is open on its own screen. None while Home shows. */
let chosen: Recording | null = null;
let makingImages = false;

function length(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "";
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const day = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const icon = (inner: string, more = "", size = "size-[18px]") =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="${size} shrink-0 ${more}">${inner}</svg>`;
const CLOCK = icon('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>');
const SOUND = icon('<path d="M4 10v4"/><path d="M8 6v12"/><path d="M12 9v6"/><path d="M16 4v16"/><path d="M20 10v4"/>', "", "size-8");

// A state is never color alone: each one has an icon and a word.
const STATES: Record<TranscriptState["state"], { word: string; color: string; icon: string }> = {
  done: { word: "Transcript", color: "text-done", icon: icon('<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>') },
  working: { word: "Writing transcript", color: "text-jay-light", icon: icon('<path d="M21 12a9 9 0 1 1-6.2-8.6"/>', "animate-spin") },
  waiting: { word: "Transcript waiting", color: "text-mist", icon: CLOCK },
  failed: { word: "Transcript failed", color: "text-alarm", icon: icon('<circle cx="12" cy="12" r="10"/><path d="M12 8v5"/><path d="M12 16.5v.5"/>') },
  none: { word: "No transcript", color: "text-mist", icon: "" },
};

function span(className: string, html = "") {
  const node = document.createElement("span");
  node.className = className;
  node.innerHTML = html;
  return node;
}

/** A clock and the length. Empty when the length is not known yet. */
function lengthNode(recording: Recording, className: string) {
  const time = length(recording.durationSeconds);
  const node = span(`flex items-center gap-1.5 tabular-nums ${className}`, time ? CLOCK : "");
  if (time) {
    node.append(time);
    node.setAttribute("aria-label", `Length ${time}`);
  }
  return node;
}

function stateNode(recording: Recording, className: string) {
  const state = STATES[recording.transcript.state] ?? STATES.none;
  const node = span(`flex items-center gap-1.5 whitespace-nowrap ${state.color} ${className}`, state.icon);
  node.append(state.word);
  return node;
}

/** Opens one recording on its own screen. */
function choose(recording: Recording) {
  const changed = chosen?.id !== recording.id;
  chosen = recording;
  home.hidden = true;
  detail.hidden = false;
  title.textContent = recording.title;
  meta.replaceChildren(span("", ""), lengthNode(recording, ""), stateNode(recording, ""));
  meta.className = "mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-mist";
  (meta.firstChild as HTMLElement).textContent = day(recording.createdAt);
  // A sound file has no picture: only the player's bar shows.
  video.hidden = recording.missing || recording.kind === "audio";
  controls.hidden = recording.missing;
  missing.hidden = !recording.missing;
  if (recording.posterUrl) video.poster = recording.posterUrl;
  else video.removeAttribute("poster");
  if (!recording.missing && video.src !== recording.url) video.src = recording.url;
  if (changed) drawPlayer();
  showTranscript(recording);
}

/** Back to the list. */
export function showHome() {
  video.pause();
  chosen = null;
  detail.hidden = true;
  home.hidden = false;
  draw();
}

function draw() {
  empty.hidden = recordings.length > 0;
  list.replaceChildren(
    ...recordings.map((recording) => {
      const button = document.createElement("button");
      button.className = "flex w-full items-center gap-4 px-4 py-2.5 text-left hover:bg-brand-deep/40";
      let picture: HTMLElement;
      if (recording.thumbUrl) {
        const image = document.createElement("img");
        image.src = recording.thumbUrl;
        image.alt = "";
        picture = image;
        picture.className = "aspect-video w-24 shrink-0 rounded-lg border border-navy-line object-cover";
      } else {
        // A sound file, or a video whose picture is not made yet.
        picture = span("flex aspect-video w-24 shrink-0 items-center justify-center rounded-lg bg-navy-line text-jay-light", recording.kind === "audio" ? SOUND : "");
      }
      const text = span("min-w-0 flex-1");
      const name = span("block truncate text-[15px] font-semibold");
      name.textContent = recording.title;
      const when = span("block text-[13px] text-mist");
      when.textContent = day(recording.createdAt);
      text.append(name, when);
      button.append(picture, text, lengthNode(recording, "w-20 shrink-0 text-[13px] text-mist"), stateNode(recording, "w-44 shrink-0 text-[13px]"));
      button.addEventListener("click", () => choose(recording));
      const item = document.createElement("li");
      item.append(button);
      return item;
    }),
  );
}

// Our own player: a play button, the time, a line to move along, and the speed.
const play = el<HTMLButtonElement>("play");
const seek = el<HTMLInputElement>("seek");
const speed = el<HTMLButtonElement>("speed");
const SPEEDS = [1, 1.25, 1.5, 2];

function drawPlayer() {
  const total = Number.isFinite(video.duration) ? video.duration : (chosen?.durationSeconds ?? 0);
  seek.max = String(total || 1);
  seek.value = String(video.currentTime);
  el("now").textContent = length(video.currentTime) || "0:00";
  el("total").textContent = length(total) || "0:00";
  el("play-icon").toggleAttribute("hidden", !video.paused);
  el("pause-icon").toggleAttribute("hidden", video.paused);
  play.setAttribute("aria-label", video.paused ? "Play" : "Pause");
  speed.textContent = `${video.playbackRate}x`;
}
const togglePlay = () => void (video.paused ? video.play() : video.pause());
play.addEventListener("click", togglePlay);
video.addEventListener("click", togglePlay);
for (const name of ["play", "pause", "timeupdate", "durationchange", "ended", "ratechange", "emptied"]) {
  video.addEventListener(name, drawPlayer);
}
seek.addEventListener("input", () => (video.currentTime = Number(seek.value)));
speed.addEventListener("click", () => {
  const rate = SPEEDS[(SPEEDS.indexOf(video.playbackRate) + 1) % SPEEDS.length] ?? 1;
  // The rate is kept for the next recording too.
  video.defaultPlaybackRate = rate;
  video.playbackRate = rate;
});
el("back").addEventListener("click", showHome);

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

/** Reads the history again. With `toHome`, it goes back to the list, where a new recording is first. */
export async function loadHistory(toHome = false) {
  recordings = await api.listRecordings();
  const keep = toHome ? undefined : recordings.find((recording) => recording.id === chosen?.id);
  if (keep) choose(keep);
  else showHome();
  if (recordings.some(needsImages)) void fillImages();
}

/** Stops playback, for when the window shrinks to the small view. */
export function pausePlayer() {
  video.pause();
}

// Adding files the user already has: with the button, or by dropping them on Home.
const side = home;
const addNote = el("add-note");
const ADD_HINT = "Or drop a sound or video file anywhere here.";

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
  side.classList.add("bg-brand");
});
side.addEventListener("dragleave", () => side.classList.remove("bg-brand"));
side.addEventListener("drop", (event) => {
  event.preventDefault();
  side.classList.remove("bg-brand");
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
