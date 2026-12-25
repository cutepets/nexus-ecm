import { type ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { pathPattern } from './error-fingerprint.util';
import { maskInput } from './error-mask.util';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { type ErrorRecord, ErrorLogService } from './error-log.service';
import type { ErrorRequest } from './request-context';

// 400 (người dùng nhập sai) là phản hồi bình thường, không ghi.
const WARN_STATUSES = new Set([403, 409, 422]);
const IGNORED_CODES = new Set(['ROLE_PREVIEW_WRITE_FORBIDDEN']);

export function describeHttpError(
  exception: unknown,
  req: ErrorRequest,
): Omit<ErrorRecord, 'webRelease' | 'screen' | 'action' | 'steps'> | null {
  const error = exception as { statusCode?: unknown; code?: unknown; name?: string };
  const status =
    exception instanceof HttpException
      ? exception.getStatus()
      : typeof error?.statusCode === 'number'
        ? error.statusCode
        : 500;
  if (status < 500 && !WARN_STATUSES.has(status)) return null;
  // Lỗi trước đăng nhập và trang công khai chưa ghi ở đợt này.
  if (!req.user) return null;

  const url = req.originalUrl ?? '';
  const path = req.route?.path ? `${req.baseUrl ?? ''}${req.route.path}` : pathPattern(url);
  if (path.includes('/error-logs')) return null;

  const body = exception instanceof HttpException ? exception.getResponse() : undefined;
  const detail = typeof body === 'object' ? (body as Record<string, unknown>) : undefined;
  const code = detail?.errorCode ?? detail?.code;
  const errorCode =
    typeof code === 'string'
      ? code
      : typeof error?.code === 'string' && /^P\d{4}$/.test(error.code)
        ? `ERR_DB_${error.code}`
        : `HTTP_${status}`;
  if (IGNORED_CODES.has(errorCode)) return null;

  const rawMessage = detail?.message ?? (exception as Error)?.message ?? String(exception);
  const method = req.method ?? 'GET';
  return {
    source: 'api',
    level: status >= 500 ? 'error' : 'warn',
    errorCode,
    message: Array.isArray(rawMessage) ? rawMessage.join('; ') : String(rawMessage),
    location: `${method} ${path}`,
    errorName: error?.name,
    stack: status >= 500 ? (exception as Error)?.stack : undefined,
    method,
    path,
    httpStatus: status,
    durationMs: req.startedAt ? Date.now() - req.startedAt : undefined,
    input: maskInput({ params: req.params, query: req.query, body: req.body }),
  };
}

/** Ghi lỗi rồi trả lời client đúng như mặc định của NestJS. */
@Catch()
export class ErrorLogFilter extends BaseExceptionFilter {
  constructor(private readonly errorLog: ErrorLogService) {
    super();
  }

  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() === 'http') {
      try {
        const req = host.switchToHttp().getRequest<ErrorRequest>();
        const record = describeHttpError(exception, req);
        if (record) {
          void this.errorLog.record({ ...record, ...this.errorLog.clientContext(req) }, req);
        }
      } catch {
        // Ghi log không được làm hỏng phản hồi.
      }
    }
    super.catch(exception, host);
  }
}
