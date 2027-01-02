// The local database and the media folders. Both live in the app's own data folder,
// which the user never needs to open.
//
// The database is one SQLite file (the SQLite built into Electron). Its column names
// follow the cloud `content` table, so syncing later is a plain copy.
//
// Each recording has one folder, `media/<recording id>/`, laid out as
// the README describes: fixed file names, and a meta.json that
// lists what is inside. Today that is the recording as it was made (`original.mp4`), a
// poster, a thumbnail and the transcript files. The streaming qualities are added later,
// as new files in the same folder.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { makeId } from "./ids";
import type { ImageSizes, Recording } from "./bridge";

type Row = {
  id: string;
  title: string;
  file_name: string;
  size_bytes: number;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  created_at: string;
  deleted_at: string | null;
  /** "screen-recording" for one made by this app, "file" for one the user added. */
  source: string;
};

/** The file kinds the user can add, each with its type. Anything else is refused. */
export const FILE_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};
const typeOf = (fileName: string) => FILE_TYPES[extname(fileName).toLowerCase()] ?? "video/mp4";
type MetaFile = { role: string; file: string; type: string; bytes?: number; width?: number; height?: number };

let db: DatabaseSync;
let mediaRoot: string;

export const folderOf = (id: string) => join(mediaRoot, id);

const TABLE = `
  CREATE TABLE recording (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    file_name TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER,
    width INTEGER,
    height INTEGER,
    created_at TEXT NOT NULL,
    synced_at TEXT,
    deleted_at TEXT,
    source TEXT NOT NULL DEFAULT 'screen-recording'
  );
  CREATE INDEX recording_created_idx ON recording (created_at);
`;

function move(from: string, to: string) {
  try {
    renameSync(from, to);
  } catch {
    // A different disk: copy, then remove.
    cpSync(from, to);
    rmSync(from);
  }
}

export function openDb(path: string, media: string) {
  mediaRoot = media;
  mkdirSync(mediaRoot, { recursive: true });
  db = new DatabaseSync(path);
  const { user_version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (user_version === 0) {
    // `synced_at` stays empty until cloud sync exists. `deleted_at` hides a row without
    // losing the fact that it existed, which sync will need.
    db.exec(`${TABLE} CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL); PRAGMA user_version = 3;`);
  } else if (user_version === 1) {
    // Version 1 kept each recording as a loose file in Movies/inmeeting and stored its
    // full path. Move every file into its own media folder.
    const old = db.prepare("SELECT * FROM recording").all() as unknown as (Row & { file_path: string })[];
    db.exec(`ALTER TABLE recording RENAME TO recording_v1; DROP INDEX recording_created_idx; ${TABLE}`);
    const insert = db.prepare(
      "INSERT INTO recording (id, title, file_name, size_bytes, duration_seconds, created_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    for (const row of old) {
      const fileName = `original${extname(row.file_path) || ".mp4"}`;
      if (!row.deleted_at && existsSync(row.file_path)) {
        mkdirSync(folderOf(row.id), { recursive: true });
        move(row.file_path, join(folderOf(row.id), fileName));
      }
      insert.run(row.id, row.title, fileName, row.size_bytes, row.duration_seconds, row.created_at, row.deleted_at);
      if (!row.deleted_at) writeMeta(row.id);
    }
    db.exec("DROP TABLE recording_v1; PRAGMA user_version = 3;");
  } else if (user_version === 2) {
    // Version 3 knows where a recording came from: made here, or added from a file.
    db.exec("ALTER TABLE recording ADD COLUMN source TEXT NOT NULL DEFAULT 'screen-recording'; PRAGMA user_version = 3;");
  }
}

const row = (id: string) => db.prepare("SELECT * FROM recording WHERE id = ?").get(id) as Row | undefined;

/** A new recording's ID. It carries the date, never a meeting title, as in the cloud app. */
export function newRecordingId(createdAt: Date) {
  return makeId("avd", `meeting ${createdAt.toLocaleString("en-US", { month: "short", day: "numeric" })}`);
}

/** Adds a finished recording, whose file is already in its media folder, to the history. */
export function addRecording(id: string, fileName: string, durationSeconds: number | null, createdAt: Date, added?: { title: string }) {
  const day = createdAt.toLocaleString("en-US", { month: "short", day: "numeric" });
  const time = createdAt.toLocaleString("en-US", { hour: "numeric", minute: "2-digit" });
  db.prepare(
    "INSERT INTO recording (id, title, file_name, size_bytes, duration_seconds, created_at, source) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(
    id,
    added?.title ?? `Meeting, ${day}, ${time}`,
    fileName,
    statSync(join(folderOf(id), fileName)).size,
    durationSeconds,
    createdAt.toISOString(),
    added ? "file" : "screen-recording",
  );
  writeMeta(id);
}

/** Takes in recordings left in the old Movies/inmeeting folder, then removes the folder. */
export function adoptFolder(folder: string) {
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) {
    if (!/\.(mp4|webm)$/i.test(name)) continue;
    const from = join(folder, name);
    const createdAt = statSync(from).birthtime;
    const id = newRecordingId(createdAt);
    const fileName = `original${extname(name).toLowerCase()}`;
    mkdirSync(folderOf(id), { recursive: true });
    move(from, join(folderOf(id), fileName));
    addRecording(id, fileName, null, createdAt);
  }
  try {
    rmdirSync(folder); // Only succeeds when nothing else is left in it.
  } catch {}
}

/**
 * Writes meta.json: what is in the folder, so no code has to guess file names.
 * It describes files only. Titles and people stay in the database.
 */
function writeMeta(id: string, poster?: { width: number; height: number }) {
  const r = row(id);
  if (!r) return;
  const folder = folderOf(id);
  const path = join(folder, "meta.json");
  // Keep the poster's size from the last write when this write does not bring one.
  if (!poster && existsSync(path)) {
    const before = (JSON.parse(readFileSync(path, "utf8")) as { files: MetaFile[] }).files.find((f) => f.role === "poster");
    if (before?.width && before.height) poster = { width: before.width, height: before.height };
  }
  const files: MetaFile[] = [
    {
      role: "original",
      file: r.file_name,
      type: typeOf(r.file_name),
      bytes: r.size_bytes,
      ...(r.width && r.height ? { width: r.width, height: r.height } : {}),
    },
  ];
  if (existsSync(join(folder, "poster.jpg"))) files.push({ role: "poster", file: "poster.jpg", type: "image/jpeg", ...poster });
  if (existsSync(join(folder, "thumb.jpg"))) files.push({ role: "thumb", file: "thumb.jpg", type: "image/jpeg", width: 640, height: 360 });
  for (const [file, type] of TRANSCRIPT_FILES) if (existsSync(join(folder, file))) files.push({ role: "transcript", file, type });
  const meta = {
    version: 1,
    id,
    kind: typeOf(r.file_name).startsWith("audio") ? "audio" : "video",
    source: r.source,
    name: id.split("_").slice(1, -1).join("_"),
    createdAt: r.created_at,
    durationSeconds: r.duration_seconds,
    files,
  };
  writeFileSync(path, `${JSON.stringify(meta, null, 2)}\n`);
}

const TRANSCRIPT_FILES = [
  ["transcript.json", "application/json"],
  ["transcript.paragraphs.json", "application/json"],
  ["transcript.txt", "text/plain"],
  ["transcript.srt", "application/x-subrip"],
  ["transcript.vtt", "text/vtt"],
] as const;

/** Lists a new transcript in meta.json. */
export function noteTranscript(id: string) {
  writeMeta(id);
}

/** The recording's video file, or null when the recording is not known. */
export function videoPath(id: string): string | null {
  const r = row(id);
  return r ? join(folderOf(id), r.file_name) : null;
}

/** Saves the poster and thumbnail the page made from a frame of the video. */
export function saveImages(id: string, poster: ArrayBuffer, thumb: ArrayBuffer, sizes: ImageSizes) {
  if (!row(id)) return;
  writeFileSync(join(folderOf(id), "poster.jpg"), Buffer.from(poster));
  writeFileSync(join(folderOf(id), "thumb.jpg"), Buffer.from(thumb));
  db.prepare("UPDATE recording SET width = ?, height = ? WHERE id = ?").run(sizes.width, sizes.height, id);
  writeMeta(id, { width: sizes.posterWidth, height: sizes.posterHeight });
}

export function listRecordings(): Omit<Recording, "transcript">[] {
  const rows = db.prepare("SELECT * FROM recording WHERE deleted_at IS NULL ORDER BY created_at DESC").all() as unknown as Row[];
  return rows.map((r) => {
    const folder = folderOf(r.id);
    const image = (name: string) => (existsSync(join(folder, name)) ? pathToFileURL(join(folder, name)).href : null);
    return {
      id: r.id,
      title: r.title,
      url: pathToFileURL(join(folder, r.file_name)).href,
      posterUrl: image("poster.jpg"),
      thumbUrl: image("thumb.jpg"),
      sizeBytes: r.size_bytes,
      createdAt: r.created_at,
      durationSeconds: r.duration_seconds,
      missing: !existsSync(join(folder, r.file_name)),
      kind: typeOf(r.file_name).startsWith("audio") ? ("audio" as const) : ("video" as const),
      added: r.source === "file",
    };
  });
}

/** Fills in the length of an imported recording, the first time it is opened. */
export function setDuration(id: string, seconds: number) {
  db.prepare("UPDATE recording SET duration_seconds = ? WHERE id = ? AND duration_seconds IS NULL").run(Math.round(seconds), id);
  writeMeta(id);
}

/**
 * Hides a recording from the history and returns its media folder. The row stays, with
 * `deleted_at` set, so cloud sync can later tell the server it was deleted.
 */
export function deleteRecording(id: string): string | null {
  if (!row(id)) return null;
  db.prepare("UPDATE recording SET deleted_at = ? WHERE id = ?").run(new Date().toISOString(), id);
  return folderOf(id);
}

export function getSetting(key: string): string | null {
  const found = db.prepare("SELECT value FROM setting WHERE key = ?").get(key) as { value: string } | undefined;
  return found?.value ?? null;
}

export function setSetting(key: string, value: string) {
  db.prepare("INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
}
