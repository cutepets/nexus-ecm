import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_APP_DISPLAY_NAME = 'Cutepets HR';
export const DEFAULT_APP_META_FILENAME = 'nexus-ecm-meta.json';

const SAFE_DOWNLOAD_FILENAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(apk|json)$/i;
const SAFE_APK_FILENAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.apk$/i;

interface RawAppMetaFile {
  appId?: string;
  platform?: string;
  latestVersion?: string;
  version?: string;
  latestVersionCode?: number;
  versionCode?: number;
  releaseNotes?: unknown;
  downloadUrl?: string;
  sha256?: string;
  sizeBytes?: number;
  publishedAt?: string;
  builtAt?: string;
}

export interface ResolveDownloadOptions {
  envDir?: string;
  cwd?: string;
}

export interface ResolvedDownloadFile {
  ok: true;
  fileName: string;
  filePath: string;
  ext: '.apk' | '.json';
  sizeBytes: number;
  mtimeMs: number;
  etag: string;
}

export interface DownloadFileError {
  ok: false;
  status: 400 | 404;
  reason: string;
}

export interface AndroidDownloadInfo {
  appId: string;
  latestVersion: string;
  latestVersionCode: number;
  sizeBytes: number;
  sha256: string;
  publishedAt: string | null;
  releaseNotes: string[];
  apkFileName: string | null;
  apkDownloadPath: string | null;
  metaPath: string | null;
  available: boolean;
}

function isExistingDirectory(dirPath: string): boolean {
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function resolveAppDownloadDir(options?: ResolveDownloadOptions): string {
  const cwd = options?.cwd ?? process.cwd();
  const configured = (options?.envDir ?? process.env.APP_DOWNLOAD_DIR ?? '').trim();
  if (configured) {
    return path.resolve(cwd, configured);
  }

  const candidates = [
    path.resolve(cwd, 'apps', 'android', 'dist-apk'),
    path.resolve(cwd, '..', 'android', 'dist-apk'),
    path.resolve(cwd, '..', '..', 'apps', 'android', 'dist-apk'),
    path.resolve(cwd, 'public', 'downloads'),
    path.resolve(cwd, 'apps', 'web', 'public', 'downloads'),
  ];

  for (const candidate of candidates) {
    if (isExistingDirectory(candidate)) {
      return candidate;
    }
  }

  return path.basename(cwd).toLowerCase() === 'web'
    ? path.resolve(cwd, '..', 'android', 'dist-apk')
    : path.resolve(cwd, 'apps', 'android', 'dist-apk');
}

export function isSafeDownloadFileName(raw: string): boolean {
  if (!raw || raw.length > 132) return false;
  if (
    raw.includes('/') ||
    raw.includes('\\') ||
    raw.includes('..') ||
    raw.includes('\0') ||
    raw.includes('%')
  ) {
    return false;
  }
  return SAFE_DOWNLOAD_FILENAME_REGEX.test(raw);
}

export function resolveDownloadFile(
  rawFileName: string,
  options?: ResolveDownloadOptions,
): ResolvedDownloadFile | DownloadFileError {
  const fileName = rawFileName.trim();
  if (fileName !== rawFileName || !isSafeDownloadFileName(fileName)) {
    return { ok: false, status: 400, reason: 'Tên tệp tải xuống không hợp lệ.' };
  }

  const baseDir = resolveAppDownloadDir(options);
  if (!isExistingDirectory(baseDir)) {
    return { ok: false, status: 404, reason: 'Không tìm thấy tệp tải xuống.' };
  }

  let realBaseDir: string;
  try {
    realBaseDir = realpathSync(baseDir);
  } catch {
    return { ok: false, status: 404, reason: 'Không tìm thấy tệp tải xuống.' };
  }

  const candidatePath = path.resolve(realBaseDir, fileName);
  if (path.dirname(candidatePath) !== realBaseDir) {
    return { ok: false, status: 400, reason: 'Tên tệp tải xuống không hợp lệ.' };
  }

  if (!existsSync(candidatePath)) {
    return { ok: false, status: 404, reason: 'Không tìm thấy tệp tải xuống.' };
  }

  let realFilePath: string;
  try {
    realFilePath = realpathSync(candidatePath);
  } catch {
    return { ok: false, status: 404, reason: 'Không tìm thấy tệp tải xuống.' };
  }

  if (path.dirname(realFilePath) !== realBaseDir) {
    return { ok: false, status: 400, reason: 'Đường dẫn tệp không hợp lệ.' };
  }

  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(realFilePath);
  } catch {
    return { ok: false, status: 404, reason: 'Không tìm thấy tệp tải xuống.' };
  }

  if (!stat.isFile()) {
    return { ok: false, status: 404, reason: 'Không tìm thấy tệp tải xuống.' };
  }

  const ext = path.extname(fileName).toLowerCase() === '.apk' ? '.apk' : '.json';
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

  return {
    ok: true,
    fileName,
    filePath: realFilePath,
    ext,
    sizeBytes: stat.size,
    mtimeMs: stat.mtimeMs,
    etag,
  };
}

function extractSafeApkNameFromUrl(rawUrl?: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let baseName = '';
  try {
    const parsed = new URL(trimmed, 'https://example.invalid');
    baseName = path.posix.basename(parsed.pathname);
  } catch {
    baseName = path.basename(trimmed);
  }

  return SAFE_APK_FILENAME_REGEX.test(baseName) && isSafeDownloadFileName(baseName)
    ? baseName
    : null;
}

function normalizeReleaseNotes(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter((item) => item.length > 0);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(/\r?\n|\|/)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  return [];
}

function findNewestApkInDir(dirPath: string): { fileName: string; sizeBytes: number } | null {
  if (!isExistingDirectory(dirPath)) return null;
  try {
    const entries = readdirSync(dirPath)
      .filter((name) => SAFE_APK_FILENAME_REGEX.test(name) && isSafeDownloadFileName(name))
      .map((name) => {
        const fullPath = path.join(dirPath, name);
        const stat = statSync(fullPath);
        return {
          fileName: name,
          isFile: stat.isFile(),
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
          preferred: name.toLowerCase().startsWith('cutepets-hr-') ? 1 : 0,
        };
      })
      .filter((item) => item.isFile);

    if (entries.length === 0) return null;
    entries.sort((a, b) => b.preferred - a.preferred || b.mtimeMs - a.mtimeMs);
    return { fileName: entries[0].fileName, sizeBytes: entries[0].sizeBytes };
  } catch {
    return null;
  }
}

export function readAndroidDownloadInfo(options?: ResolveDownloadOptions): AndroidDownloadInfo {
  const baseDir = resolveAppDownloadDir(options);
  const metaResolved = resolveDownloadFile(DEFAULT_APP_META_FILENAME, options);

  let rawMeta: RawAppMetaFile | null = null;
  if (metaResolved.ok) {
    try {
      const parsed = JSON.parse(readFileSync(metaResolved.filePath, 'utf8')) as RawAppMetaFile;
      if (parsed && typeof parsed === 'object') {
        rawMeta = parsed;
      }
    } catch {
      rawMeta = null;
    }
  }

  const metaApkName = extractSafeApkNameFromUrl(rawMeta?.downloadUrl);
  let apkFileName: string | null = null;
  let actualSizeBytes = 0;

  if (metaApkName) {
    const metaApkResolved = resolveDownloadFile(metaApkName, options);
    if (metaApkResolved.ok) {
      apkFileName = metaApkResolved.fileName;
      actualSizeBytes = metaApkResolved.sizeBytes;
    }
  }

  if (!apkFileName) {
    const discovered = findNewestApkInDir(baseDir);
    if (discovered) {
      apkFileName = discovered.fileName;
      actualSizeBytes = discovered.sizeBytes;
    }
  }

  const latestVersion =
    rawMeta?.latestVersion?.trim() ||
    rawMeta?.version?.trim() ||
    (apkFileName?.match(/-v(\d+\.\d+\.\d+)/i)?.[1] ?? '1.0.0');

  const rawCode = Number(rawMeta?.latestVersionCode ?? rawMeta?.versionCode ?? 1);
  const latestVersionCode = Number.isFinite(rawCode) && rawCode > 0 ? Math.floor(rawCode) : 1;

  const metaSize = Number(rawMeta?.sizeBytes ?? 0);
  const sizeBytes =
    actualSizeBytes > 0
      ? actualSizeBytes
      : Number.isFinite(metaSize) && metaSize > 0
        ? Math.floor(metaSize)
        : 0;

  const sha256 = typeof rawMeta?.sha256 === 'string' ? rawMeta.sha256.trim().toLowerCase() : '';
  const publishedAt = rawMeta?.publishedAt?.trim() || rawMeta?.builtAt?.trim() || null;

  return {
    appId: rawMeta?.appId?.trim() || 'nexus-ecm',
    latestVersion,
    latestVersionCode,
    sizeBytes,
    sha256,
    publishedAt,
    releaseNotes: normalizeReleaseNotes(rawMeta?.releaseNotes),
    apkFileName,
    apkDownloadPath: apkFileName ? `/downloads/${encodeURIComponent(apkFileName)}` : null,
    metaPath: metaResolved.ok ? `/downloads/${DEFAULT_APP_META_FILENAME}` : null,
    available: Boolean(apkFileName),
  };
}
