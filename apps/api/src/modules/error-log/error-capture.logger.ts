import { ConsoleLogger } from '@nestjs/common';
import type { ErrorLogService, ErrorRecord } from './error-log.service';
import { requestContext } from './request-context';

/** Lớp gọi dịch vụ ngoài (FCM, Web Push, Drive, webhook, mail). */
const EXTERNAL = /fcm|push|drive|storage|integration|webhook|mail|smtp|google/i;
/** Job nền; cảnh báo của chúng cũng được ghi. */
const JOB = /automation|worker|cleanup|reminder|recalc|scheduler|job/i;
const SKIP = /^(ExceptionsHandler|ErrorLog)/;

export function describeLog(
  level: 'error' | 'warn',
  message: unknown,
  params: unknown[],
  fallbackContext?: string,
): ErrorRecord | null {
  const strings = params.filter((p): p is string => typeof p === 'string');
  const last = strings.at(-1);
  const hasContext = last !== undefined && !last.includes('\n');
  const context = hasContext ? last : (fallbackContext ?? 'App');
  if (SKIP.test(context)) return null;
  const external = EXTERNAL.test(context);
  if (level === 'warn' && !external && !JOB.test(context)) return null;

  const errorObject = [message, ...params].find((p): p is Error => p instanceof Error);
  const text =
    message instanceof Error
      ? message.message
      : typeof message === 'string'
        ? message
        : JSON.stringify(message);
  return {
    source: external ? 'external' : 'worker',
    level,
    errorCode: external ? 'ERR_EXTERNAL' : 'ERR_JOB',
    message: errorObject && errorObject !== message ? `${text}: ${errorObject.message}` : text,
    location: context,
    jobName: context,
    errorName: errorObject?.name,
    stack: errorObject?.stack ?? strings.find((s) => s.includes('\n    at ')),
  };
}

/** Mọi job và dịch vụ đã dùng Logger của Nest, nên bắt ở đây thay vì sửa từng chỗ. */
export class ErrorCaptureLogger extends ConsoleLogger {
  constructor(private readonly errorLog: ErrorLogService) {
    super();
  }

  error(message: unknown, ...params: unknown[]) {
    super.error(message as string, ...(params as string[]));
    this.capture('error', message, params);
  }

  warn(message: unknown, ...params: unknown[]) {
    super.warn(message as string, ...(params as string[]));
    this.capture('warn', message, params);
  }

  private capture(level: 'error' | 'warn', message: unknown, params: unknown[]) {
    try {
      const record = describeLog(level, message, params, this.context);
      if (record) void this.errorLog.record(record, requestContext.getStore());
    } catch {
      // Không để việc ghi log làm hỏng nghiệp vụ.
    }
  }
}
