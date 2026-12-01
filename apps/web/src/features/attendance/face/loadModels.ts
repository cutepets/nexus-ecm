'use client';

import type * as FaceApi from '@vladmandic/face-api';

/** Versioned assets can use immutable browser caching safely. */
const MODEL_URL = '/models/v1';

let faceapiPromise: Promise<typeof FaceApi> | null = null;
let baseModelsPromise: Promise<void> | null = null;
let expressionModelPromise: Promise<void> | null = null;
let baseModelsLoaded = false;
let expressionModelLoaded = false;

/** Release face-api model weights when no scanner is using them. */
export async function disposeModels(): Promise<void> {
  const faceapi = await faceapiPromise?.catch(() => null);
  if (!faceapi) return;
  await Promise.allSettled([baseModelsPromise, expressionModelPromise].filter(Boolean));
  for (const net of [
    faceapi.nets.tinyFaceDetector,
    faceapi.nets.faceLandmark68Net,
    faceapi.nets.faceRecognitionNet,
    faceapi.nets.faceExpressionNet,
  ]) {
    if (net.isLoaded) net.dispose(false);
  }
  baseModelsLoaded = false;
  expressionModelLoaded = false;
  baseModelsPromise = null;
  expressionModelPromise = null;
}

/** Lazily import face-api only in the browser (it touches WebGL/DOM globals). */
export async function getFaceApi(): Promise<typeof FaceApi> {
  if (!faceapiPromise) {
    faceapiPromise = import('@vladmandic/face-api').catch((error: unknown) => {
      faceapiPromise = null;
      throw error;
    });
  }
  return faceapiPromise;
}

/** Load only the face models required by the active verification policy. */
export async function loadModels({ includeExpressions = false } = {}): Promise<void> {
  const faceapi = await getFaceApi();
  if (!baseModelsLoaded) {
    baseModelsPromise ??= Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
      faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
    ])
      .then(() => {
        baseModelsLoaded = true;
      })
      .catch((error: unknown) => {
        baseModelsPromise = null;
        throw error;
      });
    await baseModelsPromise;
  }

  if (includeExpressions && !expressionModelLoaded) {
    expressionModelPromise ??= faceapi.nets.faceExpressionNet
      .loadFromUri(MODEL_URL)
      .then(() => {
        expressionModelLoaded = true;
      })
      .catch((error: unknown) => {
        expressionModelPromise = null;
        throw error;
      });
    await expressionModelPromise;
  }
}
