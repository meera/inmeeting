// Writes one transcript. It runs in its own process, so the window never freezes while
// the model works. The main process sends one job and gets progress and a result back.
//
// Each sound file is 16 kHz, 16-bit, one channel, with no header. A recording made by
// this app has two of them, the user's microphone and the call's sound, so who spoke is
// known without a second model. An older recording has one mixed file and no speakers.
//
// Silence is cut out first (the model invents words in long silence), each stretch of
// speech is given to the model, and the words go through the one shared writer.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sherpa from "sherpa-onnx-node";
import { transcriptFiles, type Word } from "./transcript-format";

export type ModelFiles =
  | { kind: "transducer"; encoder: string; decoder: string; joiner: string; tokens: string }
  | { kind: "whisper"; encoder: string; decoder: string; tokens: string };

export type Job = {
  /** The recording's media folder. The transcript files are written here. */
  folder: string;
  /** Sound files in that folder, each with its speaker number, or null when unknown. */
  sources: { file: string; speaker: number | null }[];
  model: ModelFiles;
  /** The silence detector's model file. */
  vad: string;
  /** Two-letter language, or empty to let the model find it. Whisper only. */
  language: string;
};

export type Report =
  | { type: "progress"; doneSeconds: number; totalSeconds: number }
  | { type: "done"; words: number }
  | { type: "error"; message: string };

const RATE = 16000;
const WINDOW = 512;

type Result = { text: string; tokens: string[]; timestamps: number[]; durations: number[]; lang: string };
type Utterance = { start: number; words: Word[] };

/**
 * The model's pieces, joined into words with a time each. A piece that begins with a
 * space starts a new word. A model that gives no times gets them spread evenly.
 */
function wordsOf(result: Result, offset: number, seconds: number, speaker: number | null): Word[] {
  const { tokens, timestamps, durations } = result;
  if (tokens.length > 0 && timestamps.length === tokens.length) {
    const words: Word[] = [];
    tokens.forEach((token, i) => {
      const start = offset + (timestamps[i] ?? 0);
      const end = start + (durations[i] || 0.08);
      const last = words.at(-1);
      if (last && !/^[\s\u2581]/.test(token)) {
        last.text += token;
        last.end = Math.max(last.end, end);
      } else {
        words.push({ text: token.replace(/^[\s\u2581]+/, ""), start, end, speaker });
      }
    });
    return words.filter((word) => word.text.trim());
  }
  const parts = result.text.trim().split(/\s+/).filter(Boolean);
  const each = seconds / Math.max(1, parts.length);
  return parts.map((text, i) => ({ text, start: offset + i * each, end: offset + (i + 1) * each, speaker }));
}

const newVad = (job: Job) =>
  // Whisper takes 30 seconds at most, so no stretch of speech is longer than 25.
  new sherpa.Vad(
    { sileroVad: { model: job.vad, threshold: 0.5, minSpeechDuration: 0.25, minSilenceDuration: 0.5, maxSpeechDuration: 25, windowSize: WINDOW }, sampleRate: RATE, numThreads: 1, debug: 0 },
    60,
  );

function newRecognizer(model: ModelFiles, language: string) {
  const common = { tokens: model.tokens, numThreads: 4, provider: "cpu", debug: 0 };
  return new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig:
      model.kind === "transducer"
        ? { ...common, modelType: "nemo_transducer", transducer: { encoder: model.encoder, decoder: model.decoder, joiner: model.joiner } }
        : { ...common, whisper: { encoder: model.encoder, decoder: model.decoder, language, task: "transcribe", tailPaddings: -1 } },
  });
}

function recognize(recognizer: any, samples: Float32Array): Result {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples, sampleRate: RATE });
  recognizer.decode(stream);
  return recognizer.getResult(stream) as Result;
}

/**
 * Whisper guesses the language again for every stretch of speech, and on a short one it
 * guesses wildly. So the language is found once, from the longest stretch in the first
 * five minutes, and kept for the whole recording.
 */
function findLanguage(job: Job, recognizer: any, sounds: { samples: Int16Array }[]): string {
  let longest: Float32Array | null = null;
  for (const sound of sounds) {
    const vad = newVad(job);
    const window = new Float32Array(WINDOW);
    const take = () => {
      while (!vad.isEmpty()) {
        const speech = vad.front(false) as { samples: Float32Array };
        vad.pop();
        if (!longest || speech.samples.length > longest.length) longest = speech.samples;
      }
    };
    const until = Math.min(sound.samples.length, 300 * RATE);
    for (let at = 0; at + WINDOW <= until; at += WINDOW) {
      for (let i = 0; i < WINDOW; i++) window[i] = (sound.samples[at + i] ?? 0) / 32768;
      vad.acceptWaveform(window);
      take();
    }
    vad.flush();
    take();
  }
  return longest ? (recognize(recognizer, longest).lang || "").replace(/[<|>]/g, "") : "";
}

function run(job: Job, report: (message: Report) => void) {
  const sounds = job.sources.map((source) => {
    const bytes = readFileSync(join(job.folder, source.file));
    return { speaker: source.speaker, samples: new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2)) };
  });
  let recognizer = newRecognizer(job.model, job.language);
  let spoken = job.language;
  if (job.model.kind === "whisper" && !spoken) {
    spoken = findLanguage(job, recognizer, sounds);
    if (spoken) recognizer = newRecognizer(job.model, spoken);
  }
  const totalSeconds = sounds.reduce((sum, sound) => sum + sound.samples.length / RATE, 0);
  let doneSeconds = 0;
  const utterances: Utterance[] = [];

  for (const sound of sounds) {
    const vad = newVad(job);
    const drain = () => {
      while (!vad.isEmpty()) {
        const speech = vad.front(false) as { start: number; samples: Float32Array };
        vad.pop();
        const result = recognize(recognizer, speech.samples);
        const words = wordsOf(result, speech.start / RATE, speech.samples.length / RATE, sound.speaker);
        if (words.length > 0) utterances.push({ start: speech.start / RATE, words });
      }
    };
    const window = new Float32Array(WINDOW);
    let sinceReport = 0;
    for (let at = 0; at + WINDOW <= sound.samples.length; at += WINDOW) {
      for (let i = 0; i < WINDOW; i++) window[i] = (sound.samples[at + i] ?? 0) / 32768;
      vad.acceptWaveform(window);
      drain();
      doneSeconds += WINDOW / RATE;
      sinceReport += WINDOW / RATE;
      if (sinceReport >= 5) {
        sinceReport = 0;
        report({ type: "progress", doneSeconds, totalSeconds });
      }
    }
    vad.flush();
    drain();
  }

  // Put the two sides in order by when each stretch of speech began.
  utterances.sort((a, b) => a.start - b.start);
  const words = utterances.flatMap((utterance) => utterance.words);
  const files = transcriptFiles({
    language: spoken || null,
    duration: Math.max(0, ...sounds.map((sound) => sound.samples.length / RATE)),
    text: words.map((word) => word.text).join(" "),
    words,
  });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(job.folder, name), text);
  report({ type: "done", words: words.length });
}

type ParentPort = { on: (event: "message", listener: (event: { data: Job }) => void) => void; postMessage: (message: Report) => void };
const parent = (process as unknown as { parentPort?: ParentPort }).parentPort;

if (parent) {
  parent.on("message", (event) => {
    // The main process closes this one once it has the answer, so no message is lost.
    try {
      run(event.data, (message) => parent.postMessage(message));
    } catch (error) {
      parent.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  });
} else {
  // For trying it from a terminal: the job as JSON in the first argument.
  run(JSON.parse(process.argv[2] ?? "{}") as Job, (message) => console.log(JSON.stringify(message)));
}
