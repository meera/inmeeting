// The one transcript format. Every model gives its words in a different shape, so each
// model is turned into a plain list of words first, and this file writes the files from
// that list. The shapes are shared with our cloud side: do not change them here alone.
//
//   transcript.json             every word, with its times and speaker
//   transcript.paragraphs.json  the words grouped into paragraphs, for the screen
//   transcript.txt .srt .vtt    captions, for copying and saving

/** One word. Times are seconds from the start of the recording. */
export type Word = { text: string; start: number; end: number; speaker: number | string | null };
export type Normalized = { language: string | null; duration: number | null; text: string; words: Word[] };
export type Segment = { start: number; end: number; speaker: string; text: string };

/** A speaker is a tag, never a name: 0 becomes "SPEAKER_00". Unknown is an empty text. */
export function mapSpeaker(speaker: Word["speaker"]): string {
  if (speaker === null || speaker === undefined || speaker === "") return "";
  const n = Number(speaker);
  return Number.isFinite(n) ? `SPEAKER_${String(n).padStart(2, "0")}` : String(speaker);
}

const endsSentence = (word: string) => [".", "!", "?"].some((mark) => word.endsWith(mark));

/**
 * Paragraphs: a new one whenever the speaker changes, and otherwise at the end of a
 * sentence once it has `minWords`, or at `maxWords` at the latest.
 */
export function createParagraphs(words: Word[], minWords = 100, maxWords = 160): Segment[] {
  const paragraphs: Segment[] = [];
  let current: string[] = [];
  let start = 0;
  let end = 0;
  let speaker: string | null = null;
  const flush = () => {
    if (current.length > 0) paragraphs.push({ start, end, speaker: speaker ?? "", text: current.join(" ") });
    current = [];
  };

  for (const word of words) {
    const text = word.text.trim();
    if (!text) continue;
    const tag = mapSpeaker(word.speaker);
    if (speaker !== null && speaker !== tag) flush();
    speaker = tag;
    if (current.length === 0) start = word.start;
    current.push(text);
    end = word.end;
    if ((current.length >= minWords && endsSentence(text)) || current.length > maxWords) flush();
  }
  flush();
  return paragraphs;
}

/** Captions: same speaker, cut at the end of a sentence after 5 seconds, or at 8 seconds or 120 letters. */
export function wordsToCues(words: Word[]): Segment[] {
  const cues: Segment[] = [];
  let tokens: string[] = [];
  let start = 0;
  let end = 0;
  let speaker = "";
  const flush = () => {
    if (tokens.length > 0) cues.push({ start, end, speaker, text: tokens.join(" ") });
    tokens = [];
  };

  for (const word of words) {
    const text = word.text.trim();
    if (!text) continue;
    const tag = mapSpeaker(word.speaker);
    if (tokens.length > 0 && tag !== speaker) flush();
    if (tokens.length === 0) {
      start = word.start;
      speaker = tag;
    }
    tokens.push(text);
    end = word.end;
    const seconds = end - start;
    if ((seconds >= 5 && endsSentence(text)) || seconds >= 8 || tokens.join(" ").length >= 120) flush();
  }
  flush();
  return cues;
}

export const buildParagraphsJson = (words: Word[]) => ({ segments: createParagraphs(words) });

export function buildWordLevelJson(normalized: Normalized) {
  return {
    language: normalized.language,
    duration: normalized.duration,
    text: normalized.text.trim(),
    words: normalized.words
      .map((word) => ({ word: word.text.trim(), start: word.start, end: word.end, speaker: mapSpeaker(word.speaker) }))
      .filter((word) => word.word),
  };
}

function stamp(seconds: number, separator: "," | ".") {
  // From whole milliseconds, so rounding can never give 1000 of them.
  let total = Math.max(0, Math.round(seconds * 1000));
  const ms = total % 1000;
  total = Math.floor(total / 1000);
  const s = total % 60;
  total = Math.floor(total / 60);
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}:${pad(s)}${separator}${pad(ms, 3)}`;
}

const line = (cue: Segment) => (cue.speaker.trim() ? `${cue.speaker}: ${cue.text}` : cue.text);

export const buildSrt = (cues: Segment[]) =>
  `${cues.map((cue, i) => `${i + 1}\n${stamp(cue.start, ",")} --> ${stamp(cue.end, ",")}\n${line(cue)}\n`).join("\n")}\n`;
export const buildVtt = (cues: Segment[]) =>
  `WEBVTT\n\n${cues.map((cue) => `${stamp(cue.start, ".")} --> ${stamp(cue.end, ".")}\n${line(cue)}\n`).join("\n")}`;
export const buildTxt = (cues: Segment[]) => `${cues.map(line).join("\n")}\n`;

/** Every file of one transcript, by file name. */
export function transcriptFiles(normalized: Normalized): Record<string, string> {
  const cues = wordsToCues(normalized.words);
  return {
    "transcript.json": JSON.stringify(buildWordLevelJson(normalized)),
    "transcript.paragraphs.json": JSON.stringify(buildParagraphsJson(normalized.words)),
    "transcript.txt": buildTxt(cues),
    "transcript.srt": buildSrt(cues),
    "transcript.vtt": buildVtt(cues),
  };
}
