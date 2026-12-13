import { Injectable, Logger } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { AppVersionResponse, GetAppVersionQueryDto } from './dto/get-app-version.dto';

interface RawAppMetaFile {
  appId?: string;
  platform?: 'android' | 'ios';
  latestVersion?: string;
  version?: string;
  latestVersionCode?: number;
  versionCode?: number;
  minSupportedVersionCode?: number;
  forceUpdate?: boolean;
  releaseNotes?: unknown;
  downloadUrl?: string;
  sha256?: string;
  sizeBytes?: number;
  publishedAt?: string;
  builtAt?: string;
}

const APP_ID_ALIASES: Record<string, string> = {
  'nexus-ecm': 'nexus-ecm',
  'com.petshophanoi.hr': 'nexus-ecm',
  'cutepets-hr': 'nexus-ecm',
  'cutepets-sapo': 'cutepets-sapo',
  'com.petshophanoi.pos': 'cutepets-sapo',
  'cutepets-pos': 'cutepets-sapo',
};

const DEFAULT_META_BY_APP: Record<
  string,
  Omit<AppVersionResponse, 'platform' | 'forceUpdate' | 'updateAvailable'> & {
    forceUpdate: boolean;
  }
> = {
  'nexus-ecm': {
    appId: 'nexus-ecm',
    latestVersion: '1.0.0',
    latestVersionCode: 1,
    minSupportedVersionCode: 1,
    forceUpdate: false,
    releaseNotes: ['Phiên bản khởi đầu Cutepets HR Android'],
    downloadUrl: 'https://hr.petshophanoi.com/downloads/cutepets-hr-v1.0.0.apk',
    sha256: '',
    sizeBytes: 0,
    publishedAt: '2026-12-13T00:00:00.000Z',
  },
  'cutepets-sapo': {
    appId: 'cutepets-sapo',
    latestVersion: '1.0.0',
    latestVersionCode: 1,
    minSupportedVersionCode: 1,
    forceUpdate: false,
    releaseNotes: ['Phiên bản khởi đầu Cutepets POS Android'],
    downloadUrl: 'https://app.petshophanoi.com/downloads/cutepets-pos-v1.0.0.apk',
    sha256: '',
    sizeBytes: 0,
    publishedAt: '2026-12-13T00:00:00.000Z',
  },
};

function normalizeNonNegativeInt(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.floor(num);
}

function normalizeReleaseNotes(value: unknown, fallback: string[]): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter((item) => item.length > 0);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/\r?\n|\|/)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  return fallback;
}

@Injectable()
export class AppVersionService {
  private readonly logger = new Logger(AppVersionService.name);

  resolveCanonicalAppId(rawAppId?: string): string {
    const cleaned = (rawAppId ?? 'nexus-ecm').trim().toLowerCase();
    if (!cleaned) return 'nexus-ecm';
    return APP_ID_ALIASES[cleaned] ?? cleaned;
  }

  getVersionInfo(query: GetAppVersionQueryDto): AppVersionResponse {
    const appId = this.resolveCanonicalAppId(query.appId);
    const platform = query.platform ?? 'android';
    const currentVersionCode = query.currentVersionCode;

    const defaults = DEFAULT_META_BY_APP[appId] ?? {
      ...DEFAULT_META_BY_APP['nexus-ecm'],
      appId,
    };

    const fileMeta = this.readMetadataFile(appId);
    const envMeta = appId === 'nexus-ecm' && platform === 'android' ? this.readEnvOverrides() : {};

    const latestVersion =
      fileMeta?.latestVersion?.trim() ||
      fileMeta?.version?.trim() ||
      envMeta.latestVersion ||
      defaults.latestVersion;

    const latestVersionCode = normalizeNonNegativeInt(
      fileMeta?.latestVersionCode ?? fileMeta?.versionCode ?? envMeta.latestVersionCode,
      defaults.latestVersionCode,
    );

    const minSupportedVersionCode = normalizeNonNegativeInt(
      fileMeta?.minSupportedVersionCode ?? envMeta.minSupportedVersionCode,
      defaults.minSupportedVersionCode,
    );

    const configuredForceUpdate = Boolean(
      fileMeta?.forceUpdate ?? envMeta.forceUpdate ?? defaults.forceUpdate,
    );

    const belowMinSupported =
      typeof currentVersionCode === 'number' && currentVersionCode < minSupportedVersionCode;
    const updateAvailable =
      typeof currentVersionCode === 'number' ? currentVersionCode < latestVersionCode : false;
    const forceUpdate =
      belowMinSupported ||
      (configuredForceUpdate && (updateAvailable || currentVersionCode === undefined));

    const releaseNotes = normalizeReleaseNotes(
      fileMeta?.releaseNotes ?? envMeta.releaseNotes,
      defaults.releaseNotes,
    );

    const downloadUrl =
      fileMeta?.downloadUrl?.trim() || envMeta.downloadUrl || defaults.downloadUrl;

    const sha256 = (fileMeta?.sha256 ?? envMeta.sha256 ?? defaults.sha256).trim().toLowerCase();

    const sizeBytes = normalizeNonNegativeInt(
      fileMeta?.sizeBytes ?? envMeta.sizeBytes,
      defaults.sizeBytes,
    );

    const publishedAt =
      fileMeta?.publishedAt?.trim() ||
      fileMeta?.builtAt?.trim() ||
      envMeta.publishedAt ||
      defaults.publishedAt;

    return {
      appId,
      platform,
      latestVersion,
      latestVersionCode,
      minSupportedVersionCode,
      forceUpdate,
      updateAvailable,
      releaseNotes,
      downloadUrl,
      sha256,
      sizeBytes,
      publishedAt,
    };
  }

  private getMetadataCandidatePaths(canonicalAppId: string): string[] {
    if (!/^[a-z0-9._-]+$/.test(canonicalAppId) || canonicalAppId.includes('..')) {
      return [];
    }
    const fileName = `${canonicalAppId}-meta.json`;
    const candidates: string[] = [];

    const configuredDir = process.env.APP_VERSION_META_DIR?.trim();
    if (configuredDir) {
      candidates.push(path.join(configuredDir, fileName));
    }

    const cwd = process.cwd();
    candidates.push(
      path.join(cwd, 'apps', 'web', 'public', 'downloads', fileName),
      path.join(cwd, '..', 'web', 'public', 'downloads', fileName),
      path.join(cwd, 'downloads', fileName),
    );
    return candidates;
  }

  private readMetadataFile(canonicalAppId: string): RawAppMetaFile | null {
    for (const candidate of this.getMetadataCandidatePaths(canonicalAppId)) {
      if (!existsSync(candidate)) continue;
      try {
        const raw = readFileSync(candidate, 'utf8');
        const parsed = JSON.parse(raw) as RawAppMetaFile;
        if (parsed && typeof parsed === 'object') {
          return parsed;
        }
      } catch (error) {
        this.logger.warn(
          `Không đọc được tệp metadata phiên bản ứng dụng tại ${candidate}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return null;
  }

  private readEnvOverrides(): Partial<RawAppMetaFile> {
    const out: Partial<RawAppMetaFile> = {};
    if (process.env.APP_ANDROID_LATEST_VERSION?.trim()) {
      out.latestVersion = process.env.APP_ANDROID_LATEST_VERSION.trim();
    }
    if (process.env.APP_ANDROID_LATEST_VERSION_CODE?.trim()) {
      out.latestVersionCode = Number(process.env.APP_ANDROID_LATEST_VERSION_CODE);
    }
    if (process.env.APP_ANDROID_MIN_SUPPORTED_VERSION_CODE?.trim()) {
      out.minSupportedVersionCode = Number(process.env.APP_ANDROID_MIN_SUPPORTED_VERSION_CODE);
    }
    if (process.env.APP_ANDROID_FORCE_UPDATE?.trim()) {
      out.forceUpdate = process.env.APP_ANDROID_FORCE_UPDATE.trim().toLowerCase() === 'true';
    }
    if (process.env.APP_ANDROID_DOWNLOAD_URL?.trim()) {
      out.downloadUrl = process.env.APP_ANDROID_DOWNLOAD_URL.trim();
    }
    if (process.env.APP_ANDROID_SHA256?.trim()) {
      out.sha256 = process.env.APP_ANDROID_SHA256.trim();
    }
    if (process.env.APP_ANDROID_SIZE_BYTES?.trim()) {
      out.sizeBytes = Number(process.env.APP_ANDROID_SIZE_BYTES);
    }
    if (process.env.APP_ANDROID_RELEASE_NOTES?.trim()) {
      out.releaseNotes = process.env.APP_ANDROID_RELEASE_NOTES;
    }
    if (process.env.APP_ANDROID_PUBLISHED_AT?.trim()) {
      out.publishedAt = process.env.APP_ANDROID_PUBLISHED_AT.trim();
    }
    return out;
  }
}
