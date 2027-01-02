// The transcript queue, in the main process. One recording at a time is handed to a
// separate process that runs the model (transcribe-worker.ts). Work waits while the user
// is recording, so a call is never slowed down.
//
// A recording is ready for a transcript when its folder holds sound files for the model:
// `you.pcm` and `others.pcm` from a recording made by this app, or `mixed.pcm`, which
// the page makes from the video of an older recording. They are removed once the
// transcript is written.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { utilityProcess } from "electron";
import type { TranscriptState } from "./bridge";
import { folderOf, getSetting, noteTranscript } from "./db";
import { DEFAULT_MODEL, modelFiles } from "./models";
import type { Job, Report } from "./transcribe-worker";

export const SOUNDS = ["you.pcm", "others.pcm", "mixed.pcm"] as const;
const DONE = "transcript.paragraphs.json";

const waiting: string[] = [];
let working: { id: string; doneSeconds: number; totalSeconds: number } | null = null;
const failed = new Map<string, string>();

let workerPath = "";
let vadPath = "";
let busy: () => boolean = () => false;
let tell: (state: TranscriptState) => void = () => {};

export function initTranscripts(options: { worker: string; vad: string; recording: () => boolean; changed: (state: TranscriptState) => void }) {
  workerPath = options.worker;
  vadPath = options.vad;
  busy = options.recording;
  tell = options.changed;
}

export const chosenModel = () => getSetting("transcript_model") ?? DEFAULT_MODEL;
export const autoTranscript = () => getSetting("transcript_auto") !== "off";

function sources(id: string): Job["sources"] {
  const has = (name: string) => existsSync(join(folderOf(id), name));
  const two = [
    { file: "you.pcm", speaker: 0 },
    { file: "others.pcm", speaker: 1 },
  ].filter((source) => has(source.file));
  if (two.length > 0) return two;
  return has("mixed.pcm") ? [{ file: "mixed.pcm", speaker: null }] : [];
}

export function transcriptState(id: string): TranscriptState {
  if (working?.id === id) return { id, state: "working", doneSeconds: working.doneSeconds, totalSeconds: working.totalSeconds };
  if (waiting.includes(id)) return { id, state: "waiting" };
  if (existsSync(join(folderOf(id), DONE))) return { id, state: "done" };
  const error = failed.get(id);
  return error ? { id, state: "failed", error } : { id, state: "none" };
}

/** The paragraphs of a finished transcript, or null. */
export function readTranscript(id: string) {
  const path = join(folderOf(id), DONE);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { segments: unknown[] }) : null;
}

/** Puts a recording in line. Nothing happens if it has no sound files or is in line already. */
export function enqueue(id: string) {
  if (working?.id === id || waiting.includes(id) || sources(id).length === 0) return;
  failed.delete(id);
  waiting.push(id);
  tell(transcriptState(id));
  next();
}

/** Stops the transcript being written, or takes a waiting one out of the line. */
export function stopTranscript(id: string) {
  const at = waiting.indexOf(id);
  if (at >= 0) waiting.splice(at, 1);
  if (working?.id === id) stopWorker?.();
  tell(transcriptState(id));
}

let stopWorker: (() => void) | null = null;

/** Starts the next recording in line, unless one is running or the user is recording. */
export function next() {
  if (working || busy()) return;
  const id = waiting.shift();
  if (!id) return;
  const model = modelFiles(chosenModel()) ?? modelFiles(DEFAULT_MODEL);
  if (!model) {
    failed.set(id, "The model is not on this computer. Download it in Settings.");
    tell(transcriptState(id));
    return next();
  }

  working = { id, doneSeconds: 0, totalSeconds: 0 };
  tell(transcriptState(id));
  const job: Job = { folder: folderOf(id), sources: sources(id), model, vad: vadPath, language: getSetting("transcript_language") ?? "" };
  const child = utilityProcess.fork(workerPath, [], { serviceName: "InMeeting transcript" });
  let finished = false;

  const end = (error?: string) => {
    if (finished) return;
    finished = true;
    stopWorker = null;
    working = null;
    if (error) failed.set(id, error);
    else {
      // The sound files were only for the model.
      for (const name of SOUNDS) rmSync(join(folderOf(id), name), { force: true });
      noteTranscript(id);
    }
    tell(transcriptState(id));
    next();
  };

  stopWorker = () => {
    child.kill();
    end("Stopped.");
  };
  child.on("message", (report: Report) => {
    if (report.type === "progress" && working?.id === id) {
      working = { id, doneSeconds: report.doneSeconds, totalSeconds: report.totalSeconds };
      tell(transcriptState(id));
    } else if (report.type === "done") {
      end();
      child.kill();
    } else if (report.type === "error") {
      end(report.message);
      child.kill();
    }
  });
  // Leaving without an answer means it broke. After an answer this does nothing.
  child.on("exit", () => end("The transcript could not be written."));
  child.postMessage(job);
}
