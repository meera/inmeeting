// Main process: owns the windows, the local database and the recording file.
// Recordings stay on this computer, inside the app's own data folder. Nothing is uploaded yet.
import { createWriteStream, mkdirSync, statSync, type WriteStream } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow, desktopCapturer, ipcMain, screen, session, shell, systemPreferences } from "electron";
import { initMain } from "electron-audio-loopback";
import { addRecording, adoptFolder, deleteRecording, folderOf, getSetting, listRecordings, newRecordingId, openDb, saveImages, setDuration, setSetting } from "./db";
import type { ImageSizes } from "./bridge";
import { detectMeeting } from "./detect";

// Must run before the app is ready. It switches on the Chromium features that capture
// the computer's sound (the other people in the call). On macOS the Core Audio route
// needs only the audio permission, where the default route needs the whole screen.
initMain({ forceCoreAudioTap: true });

const isMac = process.platform === "darwin";
let file: { stream: WriteStream; id: string; fileName: string; createdAt: Date } | null = null;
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
const SMALL = { width: 400, height: 190 };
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
  file = { stream: createWriteStream(join(folderOf(id), fileName)), id, fileName, createdAt };
});

ipcMain.on("file-chunk", (_event, chunk: ArrayBuffer) => {
  file?.stream.write(Buffer.from(chunk));
});

ipcMain.handle("file-finish", async (_event, durationSeconds: unknown) => {
  if (!file) return 0;
  const { stream, id, fileName, createdAt } = file;
  file = null;
  await new Promise<void>((resolve) => stream.end(resolve));
  addRecording(id, fileName, typeof durationSeconds === "number" ? Math.round(durationSeconds) : null, createdAt);
  return statSync(join(folderOf(id), fileName)).size;
});

ipcMain.handle("recordings-list", () => listRecordings());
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
  // The packaged app gets its icon from the installer. This covers running it from source.
  app.dock?.setIcon(join(__dirname, "icon.png"));
  createMain();
  setInterval(() => void lookForMeeting(), 4000);
});
