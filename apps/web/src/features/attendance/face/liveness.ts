"use client";

import type { FaceDetection } from "./detectFace";

export type LivenessChallenge = "turnLeft" | "turnRight" | "smile" | "nod";
export type LivenessStage = "baseline" | "challenge" | "passed";

/** Tracks a continuous stillness window using real elapsed time, not frame count. */
export class FaceStabilityTracker {
  private reference: FaceMetrics | null = null;
  private stableSince: number | null = null;

  constructor(private readonly sensitivity = 2) {}

  update(detection: FaceDetection, now: number): number {
    const current = metricsOf(detection);
    if (!this.reference || !isStableMetrics(current, this.reference, this.toleranceMultiplier())) {
      this.reference = current;
      this.stableSince = now;
      return 0;
    }
    this.stableSince ??= now;
    return now - this.stableSince;
  }

  reset() {
    this.reference = null;
    this.stableSince = null;
  }

  private toleranceMultiplier() {
    return [1.8, 1.4, 1, 0.75, 0.55][Math.max(1, Math.min(5, this.sensitivity)) - 1];
  }
}

export const CHALLENGE_LABEL: Record<LivenessChallenge, string> = {
  turnLeft: "Quay đầu sang bên trái và giữ tư thế một chút",
  turnRight: "Quay đầu sang bên phải và giữ tư thế một chút",
  smile: "Mỉm cười và giữ một chút",
  nod: "Gật đầu xuống và giữ một chút",
};

type FaceMetrics = {
  eyeRatio: number;
  noseOffset: number;
  verticalNoseOffset: number;
  happiness: number;
  centerX: number;
  centerY: number;
  boxWidth: number;
  boxHeight: number;
};
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);
const meanX = (points: { x: number }[]) =>
  points.reduce((sum, point) => sum + point.x, 0) / points.length;
const meanY = (points: { y: number }[]) =>
  points.reduce((sum, point) => sum + point.y, 0) / points.length;

function eyeRatio(points: { x: number; y: number }[]) {
  if (points.length < 6) return 0;
  const width = distance(points[0], points[3]);
  return width
    ? (distance(points[1], points[5]) + distance(points[2], points[4])) /
        (2 * width)
    : 0;
}

function metricsOf(detection: FaceDetection): FaceMetrics {
  const landmarks = detection.landmarks;
  const leftEye = landmarks.getLeftEye();
  const rightEye = landmarks.getRightEye();
  const eyeCentre = (meanX(leftEye) + meanX(rightEye)) / 2;
  const verticalEyeCentre = (meanY(leftEye) + meanY(rightEye)) / 2;
  const eyeDistance = Math.max(Math.abs(meanX(rightEye) - meanX(leftEye)), 1);
  const box = detection.detection.box;
  return {
    eyeRatio: (eyeRatio(leftEye) + eyeRatio(rightEye)) / 2,
    noseOffset: (meanX(landmarks.getNose()) - eyeCentre) / eyeDistance,
    verticalNoseOffset:
      (meanY(landmarks.getNose()) - verticalEyeCentre) / eyeDistance,
    happiness: detection.expressions?.happy ?? 0,
    centerX: box.x + box.width / 2,
    centerY: box.y + box.height / 2,
    boxWidth: box.width,
    boxHeight: box.height,
  };
}

function isStableMetrics(current: FaceMetrics, reference: FaceMetrics, tolerance: number) {
  return (
    Math.abs(current.eyeRatio - reference.eyeRatio) <= 0.08 * tolerance &&
    Math.abs(current.noseOffset - reference.noseOffset) <= 0.08 * tolerance &&
    Math.abs(current.verticalNoseOffset - reference.verticalNoseOffset) <= 0.08 * tolerance &&
    Math.abs(current.happiness - reference.happiness) <= 0.15 * tolerance &&
    Math.abs(current.centerX - reference.centerX) <= reference.boxWidth * 0.1 * tolerance &&
    Math.abs(current.centerY - reference.centerY) <= reference.boxHeight * 0.1 * tolerance &&
    Math.abs(current.boxWidth - reference.boxWidth) <= reference.boxWidth * 0.1 * tolerance &&
    Math.abs(current.boxHeight - reference.boxHeight) <= reference.boxHeight * 0.1 * tolerance
  );
}

/** Requires a stable, neutral portrait before a live gesture can pass. */
export class LivenessTracker {
  private stage: LivenessStage = "baseline";
  private stableFrames = 0;
  private challengeFrames = 0;
  private stableReference: FaceMetrics | null = null;
  private baseline: FaceMetrics | null = null;
  private actionStartedAt: number | null = null;
  private completedAt: number | null = null;

  constructor(public readonly challenge: LivenessChallenge) {}

  update(detection: FaceDetection): LivenessStage {
    const current = metricsOf(detection);
    if (this.stage === "baseline") {
      if (!this.isNeutral(current, null)) {
        this.stableFrames = 0;
        this.stableReference = null;
        return this.stage;
      }
      if (
        !this.stableReference ||
        !this.isStable(current, this.stableReference)
      ) {
        this.stableReference = current;
        this.stableFrames = 1;
        return this.stage;
      }
      this.stableFrames += 1;
      if (this.stableFrames >= 7) {
        this.baseline = current;
        this.challengeFrames = 0;
        this.stage = "challenge";
      }
      return this.stage;
    }
    if (this.stage === "challenge") {
      if (this.matchesChallenge(current)) {
        this.actionStartedAt ??= Date.now();
        this.challengeFrames += 1;
        if (this.challengeFrames >= 3) {
          this.completedAt = Date.now();
          this.stage = "passed";
        }
      } else {
        this.actionStartedAt = null;
        this.challengeFrames = 0;
      }
    }
    return this.stage;
  }

  audit() {
    return {
      challenge: this.challenge,
      stableFramesRequired: 7,
      challengeFramesRequired: 3,
      actionDurationMs:
        this.actionStartedAt && this.completedAt
          ? this.completedAt - this.actionStartedAt
          : undefined,
    };
  }

  private isNeutral(current: FaceMetrics, baseline: FaceMetrics | null) {
    const referenceEye = baseline?.eyeRatio ?? current.eyeRatio;
    return (
      current.eyeRatio >= Math.max(0.18, referenceEye * 0.8) &&
      Math.abs(current.noseOffset) <= 0.11 &&
      Math.abs(
        current.verticalNoseOffset -
          (baseline?.verticalNoseOffset ?? current.verticalNoseOffset),
      ) <= 0.11 &&
      current.happiness <= 0.35
    );
  }

  private isStable(current: FaceMetrics, reference: FaceMetrics) {
    return (
      Math.abs(current.eyeRatio - reference.eyeRatio) <= 0.08 &&
      Math.abs(current.noseOffset - reference.noseOffset) <= 0.08 &&
      Math.abs(current.verticalNoseOffset - reference.verticalNoseOffset) <=
        0.08 &&
      Math.abs(current.happiness - reference.happiness) <= 0.15 &&
      Math.abs(current.centerX - reference.centerX) <= reference.boxWidth * 0.1 &&
      Math.abs(current.centerY - reference.centerY) <= reference.boxHeight * 0.1 &&
      Math.abs(current.boxWidth - reference.boxWidth) <= reference.boxWidth * 0.1 &&
      Math.abs(current.boxHeight - reference.boxHeight) <= reference.boxHeight * 0.1
    );
  }

  private matchesChallenge(current: FaceMetrics) {
    const baseline = this.baseline;
    if (!baseline) return false;
    if (this.challenge === "nod")
      return current.verticalNoseOffset >= baseline.verticalNoseOffset + 0.12;
    if (this.challenge === "smile")
      return current.happiness >= Math.max(0.55, baseline.happiness + 0.15);
    // The preview is mirrored for the user while face-api reads the original
    // video pixels. Therefore the raw horizontal landmark movement is the
    // inverse of the user's perceived left/right direction.
    if (this.challenge === "turnLeft")
      return current.noseOffset >= baseline.noseOffset + 0.18;
    return current.noseOffset <= baseline.noseOffset - 0.18;
  }
}
