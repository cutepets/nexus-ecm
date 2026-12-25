import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RequestUser } from '../../common/decorators/current-user.decorator';

export interface ErrorRequest {
  method?: string;
  originalUrl?: string;
  baseUrl?: string;
  route?: { path?: string };
  headers: Record<string, string | string[] | undefined>;
  params?: unknown;
  query?: unknown;
  body?: unknown;
  user?: RequestUser;
  requestId?: string;
  startedAt?: number;
}

export const requestContext = new AsyncLocalStorage<ErrorRequest>();

export function header(req: ErrorRequest, name: string): string | undefined {
  const raw = req.headers[name];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return value ? value.slice(0, 1000) : undefined;
}

/** Header do web mã hóa bằng encodeURIComponent (header không chứa được chữ Việt). */
export function decodedHeader(req: ErrorRequest, name: string): string | undefined {
  const value = header(req, name);
  if (!value) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

/** Nhận hoặc sinh X-Request-Id để nối log web với API. */
export function requestIdMiddleware(
  req: ErrorRequest,
  res: { setHeader(name: string, value: string): void },
  next: () => void,
) {
  const incoming = header(req, 'x-request-id');
  req.requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  req.startedAt = Date.now();
  res.setHeader('X-Request-Id', req.requestId);
  requestContext.run(req, next);
}

function packageVersion(): string {
  try {
    return JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8')).version;
  } catch {
    return '?';
  }
}

export const API_RELEASE = `${packageVersion()}+${process.env.GIT_SHA?.trim() || 'dev'}`;
