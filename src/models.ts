// The speech models the app can use, and where each one is found. All are open source.
//
// A model is a folder of files. The app looks for it in two places: inside the app
// itself (the ones that come with the installer), then in the app's data folder (the
// ones downloaded from Settings). A downloaded model survives every update of the app.
//
// Credits: Parakeet TDT 0.6B v3 by NVIDIA (CC BY 4.0). Whisper by OpenAI (MIT). The
// silence detector is Silero VAD (MIT). All run on the sherpa-onnx engine (Apache 2.0).
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ModelInfo } from "./bridge";
import type { ModelFiles } from "./transcribe-worker";

type Model = {
  id: string;
  name: string;
  about: string;
  /** Size of the download, for the button. */
  megabytes: number;
  /** Fingerprint of the download. A file that does not match is thrown away. */
  sha256: string;
  files: (folder: string) => ModelFiles;
};

/** Our own copies of the models, so a link cannot break under the app. */
const DOWNLOADS = "https://github.com/meera/inmeeting/releases/download/models-v1";

const whisper = (size: string) => (folder: string): ModelFiles => ({
  kind: "whisper",
  encoder: join(folder, `${size}-encoder.int8.onnx`),
  decoder: join(folder, `${size}-decoder.int8.onnx`),
  tokens: join(folder, `${size}-tokens.txt`),
});

export const MODELS: Model[] = [
  {
    id: "parakeet",
    name: "Parakeet",
    about: "Fast and accurate. English and 24 European languages.",
    megabytes: 488,
    sha256: "2ea2779e2b48dd0fbfb5365c9ae101a21d52650a45d69345089cf872e1cfd5f1",
    files: (folder) => ({
      kind: "transducer",
      encoder: join(folder, "encoder.int8.onnx"),
      decoder: join(folder, "decoder.int8.onnx"),
      joiner: join(folder, "joiner.int8.onnx"),
      tokens: join(folder, "tokens.txt"),
    }),
  },
  {
    id: "whisper-small",
    name: "Whisper small",
    about: "About 100 languages. Slower, and a little less exact.",
    megabytes: 209,
    sha256: "a536f2c61eb73d6a67fc770a457a465982080e1bd818e11fdb5b5a9de8e3ab47",
    files: whisper("small"),
  },
  {
    id: "whisper-turbo",
    name: "Whisper turbo",
    about: "About 100 languages, more exact.",
    megabytes: 563,
    sha256: "4a18ceb82282aec2d71ab6a327993e4cab7e090e93ec20a804d58a34dc07d20b",
    files: whisper("turbo"),
  },
];

export const DEFAULT_MODEL = "parakeet";

let inApp = "";
let downloaded = "";
const progress = new Map<string, number>();

/** `inApp`: the models that came with the installer. `downloaded`: the app's data folder. */
export function initModels(folders: { inApp: string; downloaded: string }) {
  inApp = folders.inApp;
  downloaded = folders.downloaded;
}

const model = (id: string) => MODELS.find((m) => m.id === id);

/** The model's files if every one of them is on this computer, or null. */
export function modelFiles(id: string): ModelFiles | null {
  const found = model(id);
  if (!found) return null;
  for (const root of [downloaded, inApp]) {
    const files = found.files(join(root, id));
    if (Object.values(files).every((path) => path === files.kind || existsSync(path))) return files;
  }
  return null;
}

export function listModels(): ModelInfo[] {
  return MODELS.map((m) => ({
    id: m.id,
    name: m.name,
    about: m.about,
    megabytes: m.megabytes,
    state: progress.has(m.id) ? "downloading" : modelFiles(m.id) ? "ready" : "missing",
    percent: progress.get(m.id) ?? 0,
    inApp: existsSync(join(inApp, m.id)),
  }));
}

/**
 * Downloads one model into the app's data folder. The download is checked against its
 * fingerprint before it is unpacked, so a broken or changed file is never used.
 */
export async function downloadModel(id: string, changed: () => void) {
  const found = model(id);
  if (!found || progress.has(id) || modelFiles(id)) return;
  mkdirSync(downloaded, { recursive: true });
  const archive = join(downloaded, `${id}.tar.bz2`);
  progress.set(id, 0);
  changed();
  try {
    const response = await fetch(`${DOWNLOADS}/${id}.tar.bz2`);
    if (!response.ok || !response.body) throw new Error(`The download answered ${response.status}.`);
    const total = Number(response.headers.get("content-length")) || found.megabytes * 1_000_000;
    const hash = createHash("sha256");
    const out = createWriteStream(archive);
    let got = 0;
    let shown = 0;
    for await (const piece of response.body) {
      hash.update(piece);
      if (!out.write(piece)) await new Promise((resolve) => out.once("drain", resolve));
      got += piece.length;
      const percent = Math.min(99, Math.floor((got / total) * 100));
      if (percent !== shown) {
        shown = percent;
        progress.set(id, percent);
        changed();
      }
    }
    await new Promise<void>((resolve) => out.end(resolve));
    if (hash.digest("hex") !== found.sha256) throw new Error("The download did not match its fingerprint.");
    // The archive holds one folder, named after the model. It is unpacked to the side
    // and moved in whole, so a half-unpacked model is never taken for a ready one.
    const side = join(downloaded, `.unpacking-${id}`);
    rmSync(side, { recursive: true, force: true });
    mkdirSync(side);
    await promisify(execFile)("tar", ["xjf", archive, "-C", side]);
    rmSync(join(downloaded, id), { recursive: true, force: true });
    renameSync(join(side, id), join(downloaded, id));
    rmSync(side, { recursive: true, force: true });
  } finally {
    rmSync(archive, { force: true });
    progress.delete(id);
    changed();
  }
}
