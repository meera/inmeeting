// The recording history in the full view: the list on the left, the chosen recording on the right.
import "./bridge";
import type { Recording } from "./bridge";
import { makeImages } from "./images";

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

function details(recording: Recording) {
  const size = `${(recording.sizeBytes / 1_000_000).toFixed(1)} MB`;
  return [length(recording.durationSeconds), size].filter(Boolean).join(" · ");
}

function choose(recording: Recording) {
  chosen = recording;
  title.textContent = recording.title;
  meta.textContent = details(recording);
  video.hidden = recording.missing;
  missing.hidden = !recording.missing;
  if (recording.posterUrl) video.poster = recording.posterUrl;
  else video.removeAttribute("poster");
  if (!recording.missing && video.src !== recording.url) video.src = recording.url;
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
      sub.className = "block text-sm text-ink-soft";
      sub.textContent = details(recording);
      text.append(name, sub);
      button.append(picture, text);
      button.addEventListener("click", () => choose(recording));
      const item = document.createElement("li");
      item.append(button);
      return item;
    }),
  );
}

/** Makes the poster and thumbnail for recordings that have none yet, one at a time. */
async function fillImages() {
  if (makingImages) return;
  makingImages = true;
  try {
    for (const recording of recordings.filter((r) => !r.thumbUrl && !r.missing)) {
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
  if (recordings.some((r) => !r.thumbUrl && !r.missing)) void fillImages();
}

/** Stops playback, for when the window shrinks to the small view. */
export function pausePlayer() {
  video.pause();
}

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
