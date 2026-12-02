const PHOTO_MAX_WIDTH = 1280;
const JPEG_QUALITY = 0.92;

export interface AttendancePhotoStamp {
  employeeName: string;
  branchName: string;
  kind: "check-in" | "check-out";
  capturedAt: Date;
}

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
export function captureAttendancePhoto(
  video: HTMLVideoElement | HTMLCanvasElement,
  stamp?: AttendancePhotoStamp,
): string | null {
  const sourceWidth = video instanceof HTMLVideoElement ? video.videoWidth : video.width;
  const sourceHeight = video instanceof HTMLVideoElement ? video.videoHeight : video.height;
  if (!sourceWidth || !sourceHeight) return null;

  const scale = Math.min(1, PHOTO_MAX_WIDTH / sourceWidth);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return null;

  // Freeze the camera frame before applying any enhancement. This keeps the
  // live preview untouched and avoids blending a blurred layer into the photo.
  context.drawImage(video, 0, 0, width, height);
  const enhanced = document.createElement("canvas");
  enhanced.width = width;
  enhanced.height = height;
  const enhancedContext = enhanced.getContext("2d");
  if (!enhancedContext) return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  if (typeof enhancedContext.filter === "string") {
    const luminance = video instanceof HTMLVideoElement ? averageCenterLuminance(video) : 0.46;
    const brightness = Math.min(1.1, Math.max(0.92, 0.46 / Math.max(luminance, 0.01)));
    enhancedContext.filter = `brightness(${brightness}) saturate(1.04) sepia(0.025)`;
  }
  enhancedContext.drawImage(canvas, 0, 0);
  if (stamp) drawAttendanceStamp(enhanced, stamp);
  return enhanced.toDataURL("image/jpeg", JPEG_QUALITY);
}

/** Creates a stamped black evidence image when the browser denies camera access. */
export function createCameraUnavailableAttendancePhoto(stamp: AttendancePhotoStamp): string {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 720;
  const context = canvas.getContext("2d");
  if (!context) return "";
  context.fillStyle = "#000";
  context.fillRect(0, 0, canvas.width, canvas.height);
  drawAttendanceStamp(canvas, stamp);
  return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
}

function drawAttendanceStamp(canvas: HTMLCanvasElement, stamp: AttendancePhotoStamp) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const scale = canvas.width / 960;
  const padding = Math.round(16 * scale);
  const lineHeight = Math.round(25 * scale);
  const fontSize = Math.round(18 * scale);
  const date = stamp.capturedAt;
  const shortDate = `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getFullYear()).slice(-2)}`;
  const lines = [
    `${stamp.employeeName} - ${stamp.branchName}`,
    `${stamp.kind === "check-in" ? "Checkin" : "Checkout"}: ${date.toLocaleTimeString("vi-VN", { hour12: false })} ${shortDate}`,
  ];
  const panelHeight = padding * 2 + lineHeight * lines.length;
  const top = canvas.height - panelHeight;
  context.fillStyle = "rgba(0, 0, 0, 0.68)";
  context.fillRect(0, top, canvas.width, panelHeight);
  context.font = `600 ${fontSize}px system-ui, sans-serif`;
  context.textBaseline = "top";
  context.fillStyle = "#fff";
  lines.forEach((line, index) => {
    context.fillText(line || "—", padding, top + padding + index * lineHeight, canvas.width - padding * 2);
  });
}
