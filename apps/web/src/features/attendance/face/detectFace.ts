'use client';

import type * as FaceApi from '@vladmandic/face-api';
import { getFaceApi } from './loadModels';

export type FaceDetection = FaceApi.WithFaceLandmarks<
  { detection: FaceApi.FaceDetection },
  FaceApi.FaceLandmarks68
> & { expressions?: { happy: number } };

/**
 * Detect a single face and its 68 landmarks for framing, quality, and liveness.
 * 512-d ArcFace embedding extraction runs server-side on the captured photo.
 */
export async function detectSingleFace(
  input: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  { includeExpressions = false }: { includeExpressions?: boolean } = {},
): Promise<FaceDetection | null> {
  const faceapi = await getFaceApi();
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.35 });
  const detections = faceapi.detectAllFaces(input, options).withFaceLandmarks();
  const results = includeExpressions
    ? await detections.withFaceExpressions()
    : await detections;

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
  const results = await faceapi.detectAllFaces(input, options).withFaceLandmarks();
  if (results.length === 0) return { status: 'none' };
  if (results.length > 1) return { status: 'multiple', count: results.length };
  return { status: 'single', detection: results[0] as unknown as FaceDetection };
}
