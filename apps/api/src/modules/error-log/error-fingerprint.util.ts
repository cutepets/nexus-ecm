import { createHash } from 'node:crypto';

const ID_SEGMENT = /^(c[a-z0-9]{20,32}|[0-9a-f]{8}-[0-9a-f-]{27}|\d+|[\w-]*\d[\w-]{15,})$/i;

/** Mẫu đường dẫn: bỏ query, thay đoạn giống ID bằng `:id`. */
export function pathPattern(path: string): string {
  return path
    .split(/[?#]/, 1)[0]
    .split('/')
    .map((part) => (ID_SEGMENT.test(part) ? ':id' : part))
    .join('/');
}

export function normalizeMessage(message: string): string {
  return message
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '?')
    .replace(/\*\*\*[\w.@-]*|\[đã che\]/g, '?')
    .replace(/\b(c[a-z0-9]{20,32}|[0-9a-f]{8}-[0-9a-f-]{27,})\b/gi, '?')
    .replace(/\d+([.,:/T-]\d+)*Z?/g, '?')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

export function fingerprintOf(parts: {
  source: string;
  errorCode: string;
  location: string;
  message: string;
}): string {
  return createHash('sha256')
    .update(
      [parts.source, parts.errorCode, parts.location, normalizeMessage(parts.message)].join('\n'),
    )
    .digest('hex')
    .slice(0, 40);
}
