// Makes the poster and the thumbnail for a recording from one frame of its video, as
// docs/architecture/media-storage.md asks: the poster keeps the video's shape, the
// thumbnail is always 640x360 so lists line up.
import type { Recording } from "./bridge";

const once = (target: EventTarget, event: string) =>
  new Promise<void>((resolve, reject) => {
    target.addEventListener(event, () => resolve(), { once: true });
    target.addEventListener("error", () => reject(new Error("The video could not be read.")), { once: true });
    setTimeout(() => reject(new Error(`Timed out waiting for ${event}.`)), 15_000);
  });

const jpeg = async (canvas: OffscreenCanvas) => (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 })).arrayBuffer();

export async function makeImages(recording: Recording) {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.src = recording.url;
  try {
    await once(video, "loadedmetadata");
    // A frame from after the first tenth. Early frames are often black or a waiting screen.
    video.currentTime = Number.isFinite(video.duration) ? video.duration * 0.1 : 0;
    await once(video, "seeked");
    const { videoWidth: width, videoHeight: height } = video;

    // Poster: the video's own shape, at most 1280 on the longer side, never enlarged.
    const shrink = Math.min(1, 1280 / Math.max(width, height));
    const poster = new OffscreenCanvas(Math.round(width * shrink), Math.round(height * shrink));
    poster.getContext("2d")?.drawImage(video, 0, 0, poster.width, poster.height);

    // Thumbnail: the whole picture over a blurred copy of itself. Never cropped.
    const thumb = new OffscreenCanvas(640, 360);
    const context = thumb.getContext("2d");
    if (context) {
      const cover = Math.max(640 / width, 360 / height);
      context.filter = "blur(24px)";
      context.drawImage(video, (640 - width * cover) / 2, (360 - height * cover) / 2, width * cover, height * cover);
      context.filter = "none";
      const fit = Math.min(640 / width, 360 / height);
      context.drawImage(video, (640 - width * fit) / 2, (360 - height * fit) / 2, width * fit, height * fit);
    }

    await window.inmeeting.saveImages(recording.id, await jpeg(poster), await jpeg(thumb), {
      width,
      height,
      posterWidth: poster.width,
      posterHeight: poster.height,
    });
  } finally {
    // Let go of the file.
    video.removeAttribute("src");
    video.load();
  }
}
