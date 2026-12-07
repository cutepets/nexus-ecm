import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import * as ort from "onnxruntime-node";
import sharp from "sharp";

const DET_MODEL_FILE = "det_500m.onnx";
const REC_MODEL_FILE = "w600k_mbf.onnx";

const EXPECTED_SHA256: Record<string, string> = {
  [DET_MODEL_FILE]:
    "5e4447f50245bbd7966bd6c0fa52938c61474a04ec7def48753668a9d8b4ea3a",
  [REC_MODEL_FILE]:
    "9cc6e4a75f0e2bf0b1aed94578f144d15175f357bdc05e815e5c4a02b319eb4f",
};

const DET_INPUT_SIZE = 640;
const REC_INPUT_SIZE = 112;
const STRIDES = [8, 16, 32] as const;
const SCORE_OUTPUTS = ["443", "468", "493"] as const;
const BBOX_OUTPUTS = ["446", "471", "496"] as const;
const KPS_OUTPUTS = ["449", "474", "499"] as const;

/** Standard InsightFace 112x112 5-point reference landmarks. */
const ARCFACE_REF_PTS: ReadonlyArray<readonly [number, number]> = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

export interface DetectedArcFace {
  box: [number, number, number, number]; // x1, y1, x2, y2 in original image coords
  score: number;
  keypoints: Array<[number, number]>; // 5 points in original image coords
}

export interface ExtractedArcFaceResult extends DetectedArcFace {
  embedding: number[]; // 512-d L2-normalized unit vector
}

function resolveModelsDir(): string {
  const candidates = [
    process.env.ARCFACE_MODELS_DIR,
    path.resolve(__dirname, "../../../../assets/models"),
    path.resolve(__dirname, "../../../assets/models"),
    path.resolve(process.cwd(), "apps/api/assets/models"),
    path.resolve(process.cwd(), "assets/models"),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (
      existsSync(path.join(dir, DET_MODEL_FILE)) &&
      existsSync(path.join(dir, REC_MODEL_FILE))
    ) {
      return dir;
    }
  }
  throw new Error(
    `ArcFace ONNX models not found. Checked: ${candidates.join(", ")}`,
  );
}

function verifyModelIntegrity(filePath: string, expectedSha256: string): Buffer {
  const bytes = readFileSync(filePath);
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expectedSha256) {
    throw new Error(
      `Model checksum mismatch for ${path.basename(filePath)}: expected ${expectedSha256}, got ${actual}`,
    );
  }
  return bytes;
}

function iou(
  a: [number, number, number, number],
  b: [number, number, number, number],
): number {
  const xx1 = Math.max(a[0], b[0]);
  const yy1 = Math.max(a[1], b[1]);
  const xx2 = Math.min(a[2], b[2]);
  const yy2 = Math.min(a[3], b[3]);
  const w = Math.max(0, xx2 - xx1);
  const h = Math.max(0, yy2 - yy1);
  const inter = w * h;
  if (inter <= 0) return 0;
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  return inter / Math.max(1e-6, areaA + areaB - inter);
}

function nms(faces: DetectedArcFace[], thresh = 0.4): DetectedArcFace[] {
  const sorted = [...faces].sort((a, b) => b.score - a.score);
  const keep: DetectedArcFace[] = [];
  for (const cand of sorted) {
    if (keep.every((kept) => iou(cand.box, kept.box) <= thresh)) {
      keep.push(cand);
    }
  }
  return keep;
}

/**
 * Closed-form 2D similarity transform (scale, rotation, translation) mapping
 * `dst` (ArcFace 112x112 reference points) -> `src` (original image keypoints)
 * for inverse bilinear sampling.
 */
function estimateInverseSimilarityTransform(
  srcPts: ReadonlyArray<readonly [number, number]>,
  dstPts: ReadonlyArray<readonly [number, number]>,
): [number, number, number, number, number, number] {
  const n = srcPts.length;
  let srcMeanX = 0;
  let srcMeanY = 0;
  let dstMeanX = 0;
  let dstMeanY = 0;
  for (let i = 0; i < n; i++) {
    srcMeanX += srcPts[i][0];
    srcMeanY += srcPts[i][1];
    dstMeanX += dstPts[i][0];
    dstMeanY += dstPts[i][1];
  }
  srcMeanX /= n;
  srcMeanY /= n;
  dstMeanX /= n;
  dstMeanY /= n;

  // Map dst -> src directly via least-squares 2D similarity:
  // x_src = a * x_dst - b * y_dst + tx
  // y_src = b * x_dst + a * y_dst + ty
  let numA = 0;
  let numB = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = dstPts[i][0] - dstMeanX;
    const dy = dstPts[i][1] - dstMeanY;
    const sx = srcPts[i][0] - srcMeanX;
    const sy = srcPts[i][1] - srcMeanY;
    numA += dx * sx + dy * sy;
    numB += dx * sy - dy * sx;
    den += dx * dx + dy * dy;
  }
  const invDen = den > 1e-8 ? 1 / den : 1;
  const a = numA * invDen;
  const b = numB * invDen;
  const tx = srcMeanX - (a * dstMeanX - b * dstMeanY);
  const ty = srcMeanY - (b * dstMeanX + a * dstMeanY);
  return [a, -b, tx, b, a, ty];
}

function warpAlignedFaceTensor(
  rgb: Uint8Array,
  imgW: number,
  imgH: number,
  keypoints: ReadonlyArray<readonly [number, number]>,
): Float32Array {
  const [m0, m1, m2, m3, m4, m5] = estimateInverseSimilarityTransform(
    keypoints,
    ARCFACE_REF_PTS,
  );
  const out = new Float32Array(3 * REC_INPUT_SIZE * REC_INPUT_SIZE);
  const plane = REC_INPUT_SIZE * REC_INPUT_SIZE;

  for (let y = 0; y < REC_INPUT_SIZE; y++) {
    for (let x = 0; x < REC_INPUT_SIZE; x++) {
      const sx = m0 * x + m1 * y + m2;
      const sy = m3 * x + m4 * y + m5;

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = x0 + 1;
      const y1 = y0 + 1;
      const wx = sx - x0;
      const wy = sy - y0;

      const cx0 = Math.max(0, Math.min(imgW - 1, x0));
      const cy0 = Math.max(0, Math.min(imgH - 1, y0));
      const cx1 = Math.max(0, Math.min(imgW - 1, x1));
      const cy1 = Math.max(0, Math.min(imgH - 1, y1));

      const i00 = (cy0 * imgW + cx0) * 3;
      const i10 = (cy0 * imgW + cx1) * 3;
      const i01 = (cy1 * imgW + cx0) * 3;
      const i11 = (cy1 * imgW + cx1) * 3;

      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;

      const dstIdx = y * REC_INPUT_SIZE + x;
      for (let c = 0; c < 3; c++) {
        const val =
          rgb[i00 + c] * w00 +
          rgb[i10 + c] * w10 +
          rgb[i01 + c] * w01 +
          rgb[i11 + c] * w11;
        out[c * plane + dstIdx] = (val - 127.5) / 127.5;
      }
    }
  }
  return out;
}

function l2Normalize(vec: Float32Array | number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm < 1e-8) {
    throw new BadRequestException(
      "Không trích xuất được đặc trưng khuôn mặt hợp lệ. Hãy thử chụp lại ở nơi đủ sáng.",
    );
  }
  const out = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

@Injectable()
export class ArcFaceService {
  private readonly logger = new Logger(ArcFaceService.name);
  private sessionsPromise: Promise<{
    det: ort.InferenceSession;
    rec: ort.InferenceSession;
  }> | null = null;

  private getSessions() {
    if (!this.sessionsPromise) {
      this.sessionsPromise = this.initSessions().catch((err) => {
        this.sessionsPromise = null;
        throw err;
      });
    }
    return this.sessionsPromise;
  }

  private async initSessions() {
    const dir = resolveModelsDir();
    const detBytes = verifyModelIntegrity(
      path.join(dir, DET_MODEL_FILE),
      EXPECTED_SHA256[DET_MODEL_FILE],
    );
    const recBytes = verifyModelIntegrity(
      path.join(dir, REC_MODEL_FILE),
      EXPECTED_SHA256[REC_MODEL_FILE],
    );
    const opts: ort.InferenceSession.SessionOptions = {
      intraOpNumThreads: 2,
      interOpNumThreads: 1,
      graphOptimizationLevel: "all",
    };
    const [det, rec] = await Promise.all([
      ort.InferenceSession.create(detBytes, opts),
      ort.InferenceSession.create(recBytes, opts),
    ]);
    this.logger.log("Loaded InsightFace SCRFD + ArcFace 512-d ONNX models");
    return { det, rec };
  }

  private decodeImageBuffer(imageInput: string | Buffer): Buffer {
    if (Buffer.isBuffer(imageInput)) return imageInput;
    const trimmed = imageInput.trim();
    const base64 = trimmed.includes(",") ? trimmed.split(",")[1] : trimmed;
    if (!base64) {
      throw new BadRequestException("Ảnh khuôn mặt không hợp lệ hoặc bị trống.");
    }
    return Buffer.from(base64, "base64");
  }

  /**
   * Detect faces using SCRFD-500M-KPS and extract the 512-d ArcFace embedding
   * for the primary foreground face.
   */
  async extractFromImage(
    imageInput: string | Buffer,
    options: { strictSingleForegroundFace?: boolean; minScore?: number } = {},
  ): Promise<ExtractedArcFaceResult> {
    const minScore = options.minScore ?? 0.5;
    const rawBuffer = this.decodeImageBuffer(imageInput);
    const { det, rec } = await this.getSessions();

    // Auto-orient EXIF and get raw RGB pixels
    const { data: origRgb, info } = await sharp(rawBuffer)
      .rotate()
      .removeAlpha()
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });

    const origW = info.width;
    const origH = info.height;
    if (!origW || !origH) {
      throw new BadRequestException("Không đọc được kích thước ảnh khuôn mặt.");
    }

    // Letterbox resize onto 640x640 top-left canvas (standard SCRFD preprocessing)
    const imRatio = origH / origW;
    let newW: number;
    let newH: number;
    if (imRatio > 1) {
      newH = DET_INPUT_SIZE;
      newW = Math.max(1, Math.round(newH / imRatio));
    } else {
      newW = DET_INPUT_SIZE;
      newH = Math.max(1, Math.round(newW * imRatio));
    }
    const detScale = newH / origH;

    const resizedRgb = await sharp(origRgb, {
      raw: { width: origW, height: origH, channels: 3 },
    })
      .resize(newW, newH, { fit: "fill" })
      .raw()
      .toBuffer();

    const detInput = new Float32Array(3 * DET_INPUT_SIZE * DET_INPUT_SIZE);
    // Zero-padded canvas: normalized 0 pixel = (0 - 127.5) / 128.0
    detInput.fill(-127.5 / 128.0);
    const detPlane = DET_INPUT_SIZE * DET_INPUT_SIZE;
    for (let y = 0; y < newH; y++) {
      for (let x = 0; x < newW; x++) {
        const srcIdx = (y * newW + x) * 3;
        const dstIdx = y * DET_INPUT_SIZE + x;
        detInput[dstIdx] = (resizedRgb[srcIdx] - 127.5) / 128.0;
        detInput[detPlane + dstIdx] = (resizedRgb[srcIdx + 1] - 127.5) / 128.0;
        detInput[2 * detPlane + dstIdx] =
          (resizedRgb[srcIdx + 2] - 127.5) / 128.0;
      }
    }

    const detTensor = new ort.Tensor("float32", detInput, [
      1,
      3,
      DET_INPUT_SIZE,
      DET_INPUT_SIZE,
    ]);
    const detOutputs = await det.run({ [det.inputNames[0]]: detTensor });

    const candidates: DetectedArcFace[] = [];
    for (let idx = 0; idx < STRIDES.length; idx++) {
      const stride = STRIDES[idx];
      const scores = detOutputs[SCORE_OUTPUTS[idx]].data as Float32Array;
      const bboxes = detOutputs[BBOX_OUTPUTS[idx]].data as Float32Array;
      const kps = detOutputs[KPS_OUTPUTS[idx]].data as Float32Array;
      const featCols = DET_INPUT_SIZE / stride;
      const featRows = DET_INPUT_SIZE / stride;
      let anchorIdx = 0;

      for (let r = 0; r < featRows; r++) {
        for (let c = 0; c < featCols; c++) {
          for (let a = 0; a < 2; a++) {
            const score = scores[anchorIdx];
            if (score >= minScore) {
              const cx = c * stride;
              const cy = r * stride;
              const bOff = anchorIdx * 4;
              const x1 = Math.max(0, (cx - bboxes[bOff] * stride) / detScale);
              const y1 = Math.max(
                0,
                (cy - bboxes[bOff + 1] * stride) / detScale,
              );
              const x2 = Math.min(
                origW,
                (cx + bboxes[bOff + 2] * stride) / detScale,
              );
              const y2 = Math.min(
                origH,
                (cy + bboxes[bOff + 3] * stride) / detScale,
              );

              const kOff = anchorIdx * 10;
              const pts: Array<[number, number]> = [];
              for (let p = 0; p < 5; p++) {
                pts.push([
                  (cx + kps[kOff + p * 2] * stride) / detScale,
                  (cy + kps[kOff + p * 2 + 1] * stride) / detScale,
                ]);
              }
              candidates.push({ box: [x1, y1, x2, y2], score, keypoints: pts });
            }
            anchorIdx++;
          }
        }
      }
    }

    const faces = nms(candidates, 0.4).filter((face) => {
      const w = face.box[2] - face.box[0];
      const h = face.box[3] - face.box[1];
      return Math.min(w, h) >= 48;
    });

    if (!faces.length) {
      throw new BadRequestException(
        "Không tìm thấy khuôn mặt rõ nét trong ảnh. Hãy nhìn thẳng vào giữa camera và đảm bảo đủ ánh sáng.",
      );
    }

    // Rank by foreground prominence (area weighted slightly by proximity to center)
    const centerScore = (f: DetectedArcFace) => {
      const w = f.box[2] - f.box[0];
      const h = f.box[3] - f.box[1];
      const area = w * h;
      const cx = (f.box[0] + f.box[2]) / 2 / origW - 0.5;
      const cy = (f.box[1] + f.box[3]) / 2 / origH - 0.5;
      const distPenalty = Math.max(0.55, 1 - Math.hypot(cx, cy) * 0.6);
      return area * distPenalty;
    };
    faces.sort((a, b) => centerScore(b) - centerScore(a));

    const primary = faces[0];
    const primaryArea =
      (primary.box[2] - primary.box[0]) * (primary.box[3] - primary.box[1]);

    if (options.strictSingleForegroundFace && faces.length > 1) {
      const second = faces[1];
      const secondArea =
        (second.box[2] - second.box[0]) * (second.box[3] - second.box[1]);
      if (secondArea >= primaryArea * 0.35 && second.score >= 0.6) {
        throw new BadRequestException(
          "Có nhiều khuôn mặt gần camera — chỉ để 1 người trong khung hình khi đăng ký.",
        );
      }
    }

    const alignedTensorData = warpAlignedFaceTensor(
      origRgb,
      origW,
      origH,
      primary.keypoints,
    );
    const recTensor = new ort.Tensor("float32", alignedTensorData, [
      1,
      3,
      REC_INPUT_SIZE,
      REC_INPUT_SIZE,
    ]);
    const recOutputs = await rec.run({ [rec.inputNames[0]]: recTensor });
    const rawEmbedding = recOutputs[rec.outputNames[0]].data as Float32Array;
    const embedding = l2Normalize(rawEmbedding);

    return {
      ...primary,
      embedding,
    };
  }
}
