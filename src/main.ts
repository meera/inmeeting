// Main process: owns the windows, the local database and the recording file.
// Recordings stay on this computer, inside the app's own data folder. Nothing is uploaded yet.
import { execFile } from "node:child_process";
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync, type WriteStream } from "node:fs";
import { copyFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, screen, session, shell, systemPreferences } from "electron";
import { initMain } from "electron-audio-loopback";
import { addRecording, adoptFolder, deleteRecording, FILE_TYPES, folderOf, getSetting, listRecordings, newRecordingId, openDb, saveImages, setDuration, setSetting, videoPath } from "./db";
import type { ImageSizes, TranscriptSettings } from "./bridge";
import { detectMeeting } from "./detect";
import { downloadModel, initModels, listModels } from "./models";
import { autoTranscript, chosenModel, enqueue, initTranscripts, next, readTranscript, SOUNDS, stopTranscript, transcriptState } from "./transcripts";

// Must run before the app is ready. It switches on the Chromium features that capture
// the computer's sound (the other people in the call). On macOS the Core Audio route
// needs only the audio permission, where the default route needs the whole screen.
initMain({ forceCoreAudioTap: true });

const isMac = process.platform === "darwin";
let file: { stream: WriteStream; id: string; fileName: string; createdAt: Date; sounds: Map<string, WriteStream> } | null = null;
let tip: BrowserWindow | null = null;
let main: BrowserWindow | null = null;
let fullBounds: Electron.Rectangle | null = null;
let pledge: BrowserWindow | null = null;

// Where the first test versions saved recordings. Anything left there is taken in at start.
const legacyFolder = () => join(app.getPath("videos"), "inmeeting");

/** An ordinary window for a full page. Asking again brings the open one to the front. */
function openPage(current: BrowserWindow | null, page: string, width: number, height: number) {
  if (current && !current.isDestroyed()) {
    current.focus();
    return current;
  }
  const win = new BrowserWindow({ width, height, webPreferences: { preload: join(__dirname, "preload.cjs") } });
  win.setMenuBarVisibility(false);
  void win.loadFile(join(__dirname, page));
  return win;
}

// The app is one window with two views. It is frameless and see-through, so the small
// view can be a floating card. The page paints its own background in the full view.
// Tall enough for the whole card: its buttons were cut off at 190.
const SMALL = { width: 400, height: 216 };
const FULL = { width: 1100, height: 720 };

function createMain() {
  main = new BrowserWindow({
    ...FULL,
    minWidth: 900,
    minHeight: 560,
    transparent: true,
    frame: false,
    fullscreenable: false,
    webPreferences: { preload: join(__dirname, "preload.cjs") },
  });
  void main.loadFile(join(__dirname, "index.html"));
}

ipcMain.handle("view-set", (_event, view: unknown) => {
  if (!main) return;
  if (view === "small") {
    fullBounds = main.getBounds();
    const { workArea } = screen.getDisplayMatching(fullBounds);
    main.setMinimumSize(SMALL.width, SMALL.height);
    main.setBounds({ x: workArea.x + workArea.width - SMALL.width - 24, y: workArea.y + 24, ...SMALL });
    main.setResizable(false);
    main.setHasShadow(false);
    // Stay above Zoom and Meet, including when they are full screen.
    main.setAlwaysOnTop(true, "screen-saver");
    main.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // Hides the card from screen sharing on Windows. Current macOS ignores this.
    main.setContentProtection(true);
    return;
  }
  main.setContentProtection(false);
  main.setAlwaysOnTop(false);
  main.setVisibleOnAllWorkspaces(false);
  main.setResizable(true);
  main.setHasShadow(true);
  if (fullBounds) main.setBounds(fullBounds);
  main.setMinimumSize(900, 560);
  main.focus();
});

ipcMain.handle("permissions", () => ({
  microphone: isMac ? systemPreferences.getMediaAccessStatus("microphone") : "granted",
}));

// The recording frame takes the shape of the largest screen, in real pixels. No window
// can be larger than that, so any resize still fits with the least black around it.
ipcMain.handle("largest-screen", () => {
  const sizes = screen.getAllDisplays().map((display) => ({
    width: Math.round(display.size.width * display.scaleFactor),
    height: Math.round(display.size.height * display.scaleFactor),
  }));
  return sizes.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
});

/**
 * The guidance overlay: a see-through window low on the main screen, above the meeting.
 * Clicks pass through it, so it never blocks Zoom or Meet. It is a separate window, so
 * a recording of the meeting window does not contain it.
 */
function createTip() {
  const { workArea } = screen.getPrimaryDisplay();
  const width = 820;
  const height = 170;
  const win = new BrowserWindow({
    width,
    height,
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: workArea.y + workArea.height - height - 90,
    show: false,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    focusable: false,
    fullscreenable: false,
    skipTaskbar: true,
    webPreferences: { preload: join(__dirname, "preload.cjs") },
  });
  // The page may finish loading after the first line was chosen, so send it again.
  win.webContents.on("did-finish-load", () => win.webContents.send("tip-text", currentTip));
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setContentProtection(true);
  void win.loadFile(join(__dirname, "tip.html"));
  return win;
}

// The user's own lines. Until live guidance exists, the overlay shows them one at a
// time, in order, and moves to the next every 20 seconds.
const SAMPLE_TIP = "10 minutes left. Budget not covered yet.";
const TIP_SECONDS = 20;
let currentTip = "";
let tipIndex = 0;
let tipTimer: NodeJS.Timeout | null = null;

function savedTips(): string[] {
  const saved = getSetting("tips");
  const tips = saved ? (JSON.parse(saved) as string[]) : [];
  return tips.length > 0 ? tips : [SAMPLE_TIP];
}

function nextTip() {
  const tips = savedTips();
  currentTip = tips[tipIndex % tips.length] ?? "";
  tipIndex += 1;
  tip?.webContents.send("tip-text", currentTip);
}

ipcMain.handle("tips-get", () => savedTips());
ipcMain.handle("tips-save", (_event, tips: unknown) => {
  // One line each, short enough to read at a glance during a call.
  const kept = (Array.isArray(tips) ? tips : [])
    .map((tip) => String(tip).trim().slice(0, 90))
    .filter(Boolean)
    .slice(0, 30);
  setSetting("tips", JSON.stringify(kept));
  return savedTips();
});

ipcMain.handle("tip-show", (_event, visible: unknown) => {
  tip ??= createTip();
  if (tipTimer) clearInterval(tipTimer);
  tipTimer = null;
  if (visible === true) {
    tipIndex = 0;
    nextTip();
    tip.showInactive();
    tipTimer = setInterval(nextTip, TIP_SECONDS * 1000);
  } else {
    tip.hide();
  }
  console.log("Guidance overlay:", tip.isVisible() ? "showing" : "hidden", JSON.stringify(tip.getBounds()));
});

ipcMain.handle("ask-microphone", () => (isMac ? systemPreferences.askForMediaAccess("microphone") : true));

// A recording goes straight into its own media folder, under a fixed file name.
ipcMain.handle("file-start", (_event, extension: unknown) => {
  const createdAt = new Date();
  const id = newRecordingId(createdAt);
  const fileName = `original.${extension === "mp4" ? "mp4" : "webm"}`;
  mkdirSync(folderOf(id), { recursive: true });
  file = { stream: createWriteStream(join(folderOf(id), fileName)), id, fileName, createdAt, sounds: new Map() };
});

// Next to the video, the two sounds are kept apart for the speech model: the user's
// microphone and the call. That is how the transcript knows who spoke.
ipcMain.on("sound-chunk", (_event, name: unknown, chunk: ArrayBuffer) => {
  if (!file || (name !== "you" && name !== "others")) return;
  let stream = file.sounds.get(name);
  if (!stream) {
    stream = createWriteStream(join(folderOf(file.id), `${name}.pcm`));
    file.sounds.set(name, stream);
  }
  stream.write(Buffer.from(chunk));
});

ipcMain.on("file-chunk", (_event, chunk: ArrayBuffer) => {
  file?.stream.write(Buffer.from(chunk));
});

ipcMain.handle("file-finish", async (_event, durationSeconds: unknown) => {
  if (!file) return 0;
  const { stream, id, fileName, createdAt, sounds } = file;
  file = null;
  await Promise.all([stream, ...sounds.values()].map((s) => new Promise<void>((resolve) => s.end(resolve))));
  addRecording(id, fileName, typeof durationSeconds === "number" ? Math.round(durationSeconds) : null, createdAt);
  // The transcript starts by itself. Anything that waited for the recording to end goes on too.
  if (autoTranscript()) enqueue(id);
  next();
  return statSync(join(folderOf(id), fileName)).size;
});

ipcMain.handle("recordings-list", () => listRecordings().map((recording) => ({ ...recording, transcript: transcriptState(recording.id) })));

// Transcripts. They are written on this computer, by a model the user picks in Settings.
const hasSound = (id: string) => SOUNDS.some((name) => existsSync(join(folderOf(id), name)));
/**
 * Makes the sound file the speech model needs from a recording's own file, with the
 * converter that comes with macOS. It reads the file piece by piece, so a long video is
 * no problem. False when it cannot read the file: the page then tries its own way.
 */
async function makeSound(id: string): Promise<boolean> {
  const path = videoPath(id);
  if (!isMac || !path) return false;
  const wav = join(folderOf(id), "mixed.wav");
  try {
    await promisify(execFile)("/usr/bin/afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", path, wav]);
    // The sound starts after the header, at the part named "data".
    const head = Buffer.alloc(65536);
    const fd = openSync(wav, "r");
    const got = readSync(fd, head, 0, head.length, 0);
    closeSync(fd);
    let at = 12;
    while (at + 8 <= got && head.toString("latin1", at, at + 4) !== "data") at += 8 + head.readUInt32LE(at + 4);
    if (at + 8 > got) return false;
    await pipeline(createReadStream(wav, { start: at + 8 }), createWriteStream(join(folderOf(id), "mixed.pcm")));
    return true;
  } catch (error) {
    console.error("No sound from", id, error);
    return false;
  } finally {
    rmSync(wav, { force: true });
  }
}

ipcMain.handle("transcript-start", async (_event, id: string) => {
  if (!hasSound(id) && !(await makeSound(id))) return false;
  enqueue(id);
  return true;
});

// Adding sound or video files the user already has. Each is copied into its own media
// folder, so the user's file is never touched, and its transcript starts by itself.
ipcMain.handle("recordings-add", async (_event, given: unknown) => {
  let paths = Array.isArray(given) ? given.map(String).filter(Boolean) : [];
  if (paths.length === 0) {
    if (!main) return { added: 0, refused: [] };
    const extensions = Object.keys(FILE_TYPES).map((extension) => extension.slice(1));
    const chosen = await dialog.showOpenDialog(main, { properties: ["openFile", "multiSelections"], filters: [{ name: "Sound and video", extensions }] });
    paths = chosen.filePaths;
  }
  const refused: string[] = [];
  let added = 0;
  for (const path of paths) {
    const extension = extname(path).toLowerCase();
    if (!FILE_TYPES[extension] || !statSync(path, { throwIfNoEntry: false })?.isFile()) {
      refused.push(basename(path));
      continue;
    }
    const createdAt = new Date();
    const id = newRecordingId(createdAt);
    mkdirSync(folderOf(id), { recursive: true });
    await copyFile(path, join(folderOf(id), `original${extension}`));
    addRecording(id, `original${extension}`, null, createdAt, { title: basename(path) });
    added += 1;
    if (autoTranscript()) void makeSound(id).then((ok) => ok && enqueue(id));
  }
  return { added, refused };
});
ipcMain.handle("recording-video", (_event, id: string) => {
  const path = videoPath(id);
  if (!path) throw new Error("This recording is not known.");
  const bytes = readFileSync(path);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
});
ipcMain.handle("transcript-mixed", (_event, id: string, pcm: ArrayBuffer) => {
  if (!videoPath(id)) return;
  writeFileSync(join(folderOf(id), "mixed.pcm"), Buffer.from(pcm));
  enqueue(id);
});
ipcMain.handle("transcript-stop", (_event, id: string) => stopTranscript(id));
ipcMain.handle("transcript-get", (_event, id: string) => readTranscript(id)?.segments ?? null);
ipcMain.handle("copy-text", (_event, text: string) => clipboard.writeText(String(text)));
// In a saved file the speaker tags become the names the screen shows.
const named = (text: string) => text.replaceAll("SPEAKER_00", "You").replaceAll("SPEAKER_01", "Others");
ipcMain.handle("transcript-save", async (_event, id: string) => {
  if (!main || !readTranscript(id)) return;
  const title = listRecordings().find((recording) => recording.id === id)?.title ?? "Transcript";
  const { filePath } = await dialog.showSaveDialog(main, {
    defaultPath: `${title.replaceAll(":", ".")}.txt`,
    filters: [
      { name: "Text", extensions: ["txt"] },
      { name: "Captions (SRT)", extensions: ["srt"] },
      { name: "Captions (VTT)", extensions: ["vtt"] },
    ],
  });
  if (!filePath) return;
  const kind = [".srt", ".vtt"].includes(extname(filePath).toLowerCase()) ? extname(filePath).toLowerCase() : ".txt";
  writeFileSync(filePath, named(readFileSync(join(folderOf(id), `transcript${kind}`), "utf8")));
});

ipcMain.handle("transcript-settings-get", (): TranscriptSettings => ({
  auto: autoTranscript(),
  model: chosenModel(),
  language: getSetting("transcript_language") ?? "",
}));
ipcMain.handle("transcript-settings-set", (_event, settings: Partial<TranscriptSettings>) => {
  if (typeof settings.auto === "boolean") setSetting("transcript_auto", settings.auto ? "on" : "off");
  if (typeof settings.model === "string") setSetting("transcript_model", settings.model);
  if (typeof settings.language === "string") setSetting("transcript_language", settings.language.slice(0, 5));
});
ipcMain.handle("models-list", () => listModels());
ipcMain.handle("model-download", (_event, id: string) =>
  downloadModel(id, () => main?.webContents.send("models-state", listModels())).catch((error) => console.error("Model download failed:", error)),
);
ipcMain.handle("recording-images", (_event, id: string, poster: ArrayBuffer, thumb: ArrayBuffer, sizes: ImageSizes) =>
  saveImages(id, poster, thumb, sizes),
);
// Deleting moves the whole media folder to the Trash, so a mistake can still be undone from there.
ipcMain.handle("recording-delete", async (_event, id: string) => {
  const folder = deleteRecording(id);
  if (folder) await shell.trashItem(folder).catch(() => {}); // Already gone is fine.
});
ipcMain.handle("recording-duration", (_event, id: string, seconds: number) => setDuration(id, seconds));

// Automatic start. While the setting is on, the app looks for a meeting every few
// seconds. A new meeting starts the recording flow in the page, as if the user had pressed
// Record: the system picker opens and the user chooses the window. Recording still needs
// that choice, because the app has no access to the screen by itself. When the meeting
// ends, the page stops a recording that was started this way.
const autoRecordOn = () => getSetting("auto_record") !== "off";
let meetingKey: string | null = null;
let looking = false;

/** Raises an event in the page. It counts as a user action, which screen capture requires. */
const tellPage = (event: string, detail: string) =>
  main?.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(event)}, { detail: ${JSON.stringify(detail)} }))`, true);

async function lookForMeeting() {
  if (looking || !main || !autoRecordOn()) return;
  looking = true;
  try {
    const meeting = await detectMeeting();
    const key = meeting?.key ?? null;
    if (key === meetingKey) return;
    meetingKey = key;
    console.log("Meeting:", meeting ? `${meeting.app} (${meeting.key})` : "ended");
    await tellPage(meeting ? "meeting-started" : "meeting-ended", meeting?.app ?? "");
  } finally {
    looking = false;
  }
}

ipcMain.handle("auto-record-get", () => autoRecordOn());
ipcMain.handle("auto-record-set", (_event, on: unknown) => {
  setSetting("auto_record", on === true ? "on" : "off");
  if (on !== true) meetingKey = null;
});

// The permission promise. Recording stays locked until the user has accepted it once.
ipcMain.handle("pledge-accepted", () => getSetting("pledge_accepted_at") !== null);
ipcMain.handle("pledge-open", () => {
  pledge = openPage(pledge, "pledge.html", 560, 470);
});
ipcMain.handle("pledge-accept", () => {
  setSetting("pledge_accepted_at", new Date().toISOString());
  pledge?.close();
});


ipcMain.on("quit", () => app.quit());

app.on("window-all-closed", () => app.quit());

/**
 * Least permission. A recording is two captures, and neither gives the app the screen:
 *  - "window": the user picks the one window to record in the system's own picker
 *    (macOS 15 and newer). It carries video only.
 *  - "sound": the computer's sound alone, under the macOS permission
 *    "System Audio Recording Only". Chromium insists on a video source, so it gets this
 *    app's own small window, and the page throws that video away.
 * Where there is no system picker, "window" falls back to the main screen.
 */
ipcMain.handle("capture-mode", (_event, mode: unknown) => {
  if (mode === "sound") {
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      callback(request.frame ? { video: request.frame, audio: "loopback" } : null);
    });
    return;
  }
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      const [source] = await desktopCapturer.getSources({ types: ["screen"] });
      callback(source ? { video: source } : null);
    },
    { useSystemPicker: true },
  );
});

void app.whenReady().then(() => {
  openDb(join(app.getPath("userData"), "inmeeting.db"), join(app.getPath("userData"), "media"));
  adoptFolder(legacyFolder());
  // Models that came with the installer sit next to the app. Downloaded ones sit in its data folder.
  // Running from source, the ones for the installer are in the models folder of this code.
  const inApp = app.isPackaged ? join(process.resourcesPath, "models") : join(__dirname, "..", "models");
  initModels({ inApp, downloaded: join(app.getPath("userData"), "models") });
  initTranscripts({
    worker: join(__dirname, "transcribe-worker.cjs"),
    vad: join(__dirname, "silero_vad.onnx"),
    recording: () => file !== null,
    changed: (state) => main?.webContents.send("transcript-state", state),
  });
  // A transcript that was cut short when the app closed starts again.
  if (autoTranscript()) for (const recording of listRecordings()) if (hasSound(recording.id) && !readTranscript(recording.id)) enqueue(recording.id);
  // The packaged app gets its icon from the installer. This covers running it from source.
  app.dock?.setIcon(join(__dirname, "icon.png"));
  createMain();
  setInterval(() => void lookForMeeting(), 4000);
});
