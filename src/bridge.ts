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
  /** When it was recorded or added, as an ISO date. */
  createdAt: string;
  /** Unknown for a recording that was imported and never played. */
  durationSeconds: number | null;
  /** True when the file is no longer where the app saved it. */
  missing: boolean;
  /** A sound file has no picture: it gets a sound player and no poster. */
  kind: "video" | "audio";
  /** True when the user added it from a file. */
  added: boolean;
  transcript: TranscriptState;
};

/** Where one recording's transcript stands. */
export type TranscriptState = {
  id: string;
  state: "none" | "waiting" | "working" | "done" | "failed";
  /** While working: how much of the sound is done, in seconds. */
  doneSeconds?: number;
  totalSeconds?: number;
  /** When failed: why, in words for the user. */
  error?: string;
};

/** One paragraph of a transcript. The speaker is a tag such as SPEAKER_00, or empty. */
export type TranscriptSegment = { start: number; end: number; speaker: string; text: string };

/** One speech model in Settings. */
export type ModelInfo = {
  id: string;
  name: string;
  about: string;
  megabytes: number;
  state: "ready" | "missing" | "downloading";
  /** While downloading, 0 to 99. */
  percent: number;
  /** True when it came with the installer. */
  inApp: boolean;
};

export type TranscriptSettings = { auto: boolean; model: string; language: string };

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
  /**
   * Adds sound or video files to the history. With no files, it asks the user to choose.
   * Returns how many were added, and the names of those that are not sound or video.
   */
  addFiles: (files?: File[]) => Promise<{ added: number; refused: string[] }>;
  /** One of the two sounds of the recording in progress, for the speech model. */
  writeSound: (name: "you" | "others", chunk: ArrayBuffer) => void;
  /** Puts a recording in line for a transcript. False when its sound must be made first. */
  startTranscript: (id: string) => Promise<boolean>;
  /** The whole video file, for a recording whose sound must be made from it. */
  readVideo: (id: string) => Promise<ArrayBuffer>;
  /** Saves the sound made from an older recording's video, and puts it in line. */
  saveMixedSound: (id: string, pcm: ArrayBuffer) => Promise<void>;
  stopTranscript: (id: string) => Promise<void>;
  getTranscript: (id: string) => Promise<TranscriptSegment[] | null>;
  onTranscript: (listener: (state: TranscriptState) => void) => void;
  copyText: (text: string) => Promise<void>;
  /** Asks where to save the transcript as text or captions, and saves it. */
  saveTranscript: (id: string) => Promise<void>;
  getTranscriptSettings: () => Promise<TranscriptSettings>;
  setTranscriptSettings: (settings: Partial<TranscriptSettings>) => Promise<void>;
  listModels: () => Promise<ModelInfo[]>;
  downloadModel: (id: string) => Promise<void>;
  onModels: (listener: (models: ModelInfo[]) => void) => void;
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
