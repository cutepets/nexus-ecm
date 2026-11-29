const PHOTO_MAX_WIDTH = 960;
const JPEG_QUALITY = 0.88;

function averageCenterLuminance(video: HTMLVideoElement) {
  const sample = document.createElement("canvas");
  sample.width = 48;
  sample.height = 36;
  const context = sample.getContext("2d", { willReadFrequently: true });
  if (!context) return 0.46;

  context.drawImage(video, 0, 0, sample.width, sample.height);
  const { data } = context.getImageData(8, 4, 32, 28);
  let total = 0;
  for (let index = 0; index < data.length; index += 4) {
    total += (0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2]) / 255;
  }
  return total / (data.length / 4);
}

/** Captures one attendance frame and applies a subtle, low-cost photo finish. */
export function captureAttendancePhoto(video: HTMLVideoElement): string | null {
  if (!video.videoWidth || !video.videoHeight) return null;

  const scale = Math.min(1, PHOTO_MAX_WIDTH / video.videoWidth);
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return null;

  const luminance = averageCenterLuminance(video);
  const brightness = Math.min(1.1, Math.max(0.92, 0.46 / Math.max(luminance, 0.01)));
  if (typeof context.filter !== "string") {
    context.drawImage(video, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  }

  context.filter = `brightness(${brightness}) saturate(1.04) sepia(0.025)`;
  context.drawImage(video, 0, 0, width, height);
  context.filter = "none";

  const softLayer = document.createElement("canvas");
  softLayer.width = width;
  softLayer.height = height;
  const softContext = softLayer.getContext("2d");
  if (softContext) {
    softContext.filter = "blur(1px)";
    softContext.drawImage(canvas, 0, 0);
    context.globalAlpha = 0.06;
    context.drawImage(softLayer, 0, 0);
    context.globalAlpha = 1;
  }

  return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
}
