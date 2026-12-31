// What the overlay page may ask the main process to do. Shared by preload and renderer.
export type Permissions = {
  /** macOS status for the microphone. */
  microphone: string;
};

/** One row of the recording history. */
export type Recording = {
  id: string;
  title: string;
  /** The video as an address the player can open. */
  url: string;
  /** Empty until the app has made the images from a frame of the video. */
  posterUrl: string | null;
  thumbUrl: string | null;
  sizeBytes: number;
  /** Unknown for a recording that was imported and never played. */
  durationSeconds: number | null;
  /** True when the file is no longer where the app saved it. */
  missing: boolean;
};

/** Pixel sizes of the video and of the poster made from it. */
export type ImageSizes = { width: number; height: number; posterWidth: number; posterHeight: number };

export type Bridge = {
  permissions: () => Promise<Permissions>;
  askMicrophone: () => Promise<boolean>;
  /** Pixel size of the largest screen attached to the computer. */
  largestScreen: () => Promise<{ width: number; height: number }>;
  /** Chooses what the next getDisplayMedia call returns. */
  captureMode: (mode: "window" | "sound") => Promise<void>;
  /** Opens a new media folder and file for the recording. */
  startFile: (extension: "mp4" | "webm") => Promise<void>;
  writeChunk: (chunk: ArrayBuffer) => void;
  /** Closes the file, adds it to the history and returns its size in bytes. */
  finishFile: (durationSeconds: number) => Promise<number>;
  listRecordings: () => Promise<Recording[]>;
  setDuration: (id: string, seconds: number) => Promise<void>;
  saveImages: (id: string, poster: ArrayBuffer, thumb: ArrayBuffer, sizes: ImageSizes) => Promise<void>;
  /** Removes a recording from the history and moves its media folder to the Trash. */
  deleteRecording: (id: string) => Promise<void>;
  /** Resizes the window for the small card or the full view. */
  setView: (view: "small" | "full") => Promise<void>;
  /** Has the user promised to ask for permission before recording? */
  pledgeAccepted: () => Promise<boolean>;
  openPledge: () => Promise<void>;
  acceptPledge: () => Promise<void>;
  /** Start recording by itself when a Zoom or Google Meet call begins? */
  getAutoRecord: () => Promise<boolean>;
  setAutoRecord: (on: boolean) => Promise<void>;
  /** The user's own lines for the guidance overlay. */
  getTips: () => Promise<string[]>;
  /** Saves the lines and returns them as kept: trimmed, empty ones dropped. */
  saveTips: (tips: string[]) => Promise<string[]>;
  /** For the overlay page: called with each line as it comes up. */
  onTip: (listener: (text: string) => void) => void;
  /** Shows or hides the guidance overlay. */
  showTip: (visible: boolean) => Promise<void>;
  quit: () => void;
};

declare global {
  interface Window {
    inmeeting: Bridge;
  }
}
