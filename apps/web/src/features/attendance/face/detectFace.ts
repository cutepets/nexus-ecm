'use client';

import type * as FaceApi from '@vladmandic/face-api';
import { getFaceApi } from './loadModels';

export type FaceDetection = FaceApi.WithFaceDescriptor<
  FaceApi.WithFaceLandmarks<
    { detection: FaceApi.FaceDetection },
    FaceApi.FaceLandmarks68
  >
> & { expressions?: { happy: number } };

/**
 * Detect a single face and compute its 128-d descriptor. Expression inference
 * is optional and should only be enabled for smile-based liveness policies.
 */
export async function detectSingleFace(
  input: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  { includeExpressions = false }: { includeExpressions?: boolean } = {},
): Promise<FaceDetection | null> {
  const faceapi = await getFaceApi();
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.35 });
  const detections = faceapi.detectAllFaces(input, options).withFaceLandmarks();
  const results = includeExpressions
    ? await detections.withFaceExpressions().withFaceDescriptors()
    : await detections.withFaceDescriptors();

  if (results.length !== 1) return null;
  return results[0] as unknown as FaceDetection;
}

export type FaceFrameInspection =
  | { status: 'none' }
  | { status: 'multiple'; count: number }
  | { status: 'single'; detection: FaceDetection };

/**
 * Inspect a frame for enrollment so the UI can distinguish between no face
 * and multiple faces in the background.
 */
export async function inspectFaceFrame(
  input: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
): Promise<FaceFrameInspection> {
  const faceapi = await getFaceApi();
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.35 });
  const results = await faceapi.detectAllFaces(input, options).withFaceLandmarks().withFaceDescriptors();
  if (results.length === 0) return { status: 'none' };
  if (results.length > 1) return { status: 'multiple', count: results.length };
  return { status: 'single', detection: results[0] as unknown as FaceDetection };
}

/** Convenience: descriptor (128-d) as a plain number[] ready to POST. */
export function descriptorToArray(detection: FaceDetection): number[] {
  return Array.from(detection.descriptor);
}
