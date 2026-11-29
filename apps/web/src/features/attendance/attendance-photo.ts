const PHOTO_MAX_WIDTH = 1280;
const JPEG_QUALITY = 0.92;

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

/** Captures a sharp frame first, then applies a subtle color correction to the still image. */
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

  // Freeze the camera frame before applying any enhancement. This keeps the
  // live preview untouched and avoids blending a blurred layer into the photo.
  context.drawImage(video, 0, 0, width, height);
  if (typeof context.filter !== "string") {
    return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  }

  const luminance = averageCenterLuminance(video);
  const brightness = Math.min(1.1, Math.max(0.92, 0.46 / Math.max(luminance, 0.01)));
  const enhanced = document.createElement("canvas");
  enhanced.width = width;
  enhanced.height = height;
  const enhancedContext = enhanced.getContext("2d");
  if (!enhancedContext) return canvas.toDataURL("image/jpeg", JPEG_QUALITY);

  enhancedContext.filter = `brightness(${brightness}) saturate(1.04) sepia(0.025)`;
  enhancedContext.drawImage(canvas, 0, 0);
  return enhanced.toDataURL("image/jpeg", JPEG_QUALITY);
}
