// Keeps the picture one size for the whole recording. A captured window changes size
// when the user resizes it, and an MP4 that QuickTime can play allows only one size.
// The frame has the shape of the largest screen, because no window can outgrow it.
// Each video frame is scaled to fill as much of it as possible, with black bars only
// where the window's shape differs from the screen's.

// Chromium has these two; TypeScript's browser types do not list them yet.
declare class MediaStreamTrackProcessor {
  constructor(init: { track: MediaStreamTrack });
  readonly readable: ReadableStream<VideoFrame>;
}
declare class MediaStreamTrackGenerator extends MediaStreamTrack {
  constructor(init: { kind: "video" });
  readonly writable: WritableStream<VideoFrame>;
}

/** The largest screen, made smaller if needed to fit the limit. H.264 needs even sides. */
export function frameSize(screen: { width: number; height: number }, maxWidth = 2560, maxHeight = 1600) {
  const shrink = Math.min(1, maxWidth / screen.width, maxHeight / screen.height);
  return {
    width: Math.floor((screen.width * shrink) / 2) * 2,
    height: Math.floor((screen.height * shrink) / 2) * 2,
  };
}

export function fixedSize(track: MediaStreamTrack, width: number, height: number): MediaStreamTrack {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return track;

  const fit = new TransformStream<VideoFrame, VideoFrame>({
    transform(frame, controller) {
      const scale = Math.min(width / frame.displayWidth, height / frame.displayHeight);
      const w = Math.round(frame.displayWidth * scale);
      const h = Math.round(frame.displayHeight * scale);
      context.fillStyle = "black";
      context.fillRect(0, 0, width, height);
      context.drawImage(frame, Math.round((width - w) / 2), Math.round((height - h) / 2), w, h);
      const fitted = new VideoFrame(canvas, { timestamp: frame.timestamp });
      frame.close();
      controller.enqueue(fitted);
    },
  });

  const output = new MediaStreamTrackGenerator({ kind: "video" });
  // The pipe ends by itself when the captured track stops.
  void new MediaStreamTrackProcessor({ track }).readable.pipeThrough(fit).pipeTo(output.writable).catch(() => {});
  return output;
}
