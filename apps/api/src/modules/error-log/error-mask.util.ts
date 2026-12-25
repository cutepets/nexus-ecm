/** Che dữ liệu trước khi lưu log lỗi: chỉ giữ ID, mã, ngày, số nhỏ; còn lại che. */
const HIDDEN = '[đã che]';
const SECRET_KEY = /pass|pwd|pin$|token|cookie|secret|authorization|otp|apikey|api_key|privatekey/i;
const PHONE_KEY = /phone|mobile|sdt/i;
const EMAIL_KEY = /email/i;
const SENSITIVE_KEY =
  /name|address|note|reason|cccd|cmnd|citizen|identity|bank|account|salary|wage|pay|amount|bonus|price|total|insurance|tax|birth|dob|content|message|title|description|search|keyword|^q$/i;
const SURNAMES =
  'Nguyễn|Trần|Lê|Phạm|Hoàng|Huỳnh|Phan|Vũ|Võ|Đặng|Bùi|Đỗ|Hồ|Ngô|Dương|Lý|Đinh|Đoàn|Lâm|Trịnh|Mai|Đào|Cao|Lương|Trương|Tạ|Châu|Quách|Thái|Tô|Vương';
const PERSON_NAME = new RegExp(`(?<![\\p{L}])(?:${SURNAMES})(?:\\s+\\p{Lu}[\\p{Ll}]*)+`, 'gu');

export function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length < 3 ? HIDDEN : `***${digits.slice(-3)}`;
}

/** Che SĐT, email, số dài (CCCD, tài khoản, lương), tên người và chuỗi trong ngoặc kép. */
export function maskText(text: string, maxLength = 4000): string {
  return text
    .normalize('NFC')
    .replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+/g, (m) => `[file ${m.length} ký tự]`)
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, HIDDEN)
    .replace(/\bBearer\s+\S+/gi, `Bearer ${HIDDEN}`)
    .replace(/\b(password|token|secret|pin|otp)\b(\s*[=:]\s*)\S+/gi, `$1$2${HIDDEN}`)
    .replace(/(\w+:\/\/[^\s:/@]+):[^\s@]+@/g, `$1:${HIDDEN}@`)
    .replace(/[\w.+-]+@([\w-]+\.[\w.-]+)/g, '***@$1')
    .replace(/"[^"\n]*"|'[^'\n]*'/g, (m) => (/^.[\w.:/-]{0,40}.$/.test(m) ? m : `"${HIDDEN}"`))
    .replace(/(?<![\w-])(?:\+?84|0)(?:[ .]?\d){8,10}(?![\w-])/g, maskPhone)
    .replace(/(?<![\w-])\d{1,3}(?:[.,]\d{3})+(?![\w-])/g, HIDDEN)
    .replace(/(?<![\w-])\d{6,}(?![\w-])/g, HIDDEN)
    .replace(PERSON_NAME, HIDDEN)
    .slice(0, maxLength);
}

const SAFE_STRING = [
  /^c[a-z0-9]{20,32}$/,
  /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
  /^\d{4}-\d{2}(-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?)?$/,
  /^[A-Z][A-Z_]{0,40}$/,
  /^(true|false|null|asc|desc|\d{1,4})$/,
  /^\d{1,2}:\d{2}$/,
];

export function maskData(value: unknown, key = '', depth = 0): unknown {
  if (value === null || value === undefined || typeof value === 'boolean') return value;
  if (SECRET_KEY.test(key)) return undefined;
  if (typeof value === 'object') {
    if (Buffer.isBuffer(value)) return `[file ${value.length} byte]`;
    if (depth >= 4) return '[…]';
    if (Array.isArray(value)) {
      const items = value.slice(0, 10).map((item) => maskData(item, key, depth + 1));
      return value.length > 10 ? [...items, `[+${value.length - 10}]`] : items;
    }
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 40)
        .map(([k, v]) => [k, maskData(v, k, depth + 1)]),
    );
  }
  const text = String(value);
  if (PHONE_KEY.test(key)) return maskPhone(text);
  if (EMAIL_KEY.test(key)) return text.includes('@') ? `***@${text.split('@').pop()}` : HIDDEN;
  if (text.length > 500) return `[chuỗi ${text.length} ký tự]`;
  if (SENSITIVE_KEY.test(key)) return HIDDEN;
  if (typeof value === 'number') return Math.abs(value) < 10_000 ? value : HIDDEN;
  return SAFE_STRING.some((pattern) => pattern.test(text)) ? text : HIDDEN;
}

export function maskInput(parts: Record<string, unknown>): string | undefined {
  const present = Object.entries(parts).filter(
    ([, v]) => v && typeof v === 'object' && Object.keys(v).length > 0,
  );
  if (present.length === 0) return undefined;
  return JSON.stringify(maskData(Object.fromEntries(present))).slice(0, 4000);
}

/** Chỉ giữ các dòng "at …" để stack không mang theo dữ liệu trong thông báo. */
export function maskStack(stack: string | undefined): string | undefined {
  if (!stack) return undefined;
  const frames = stack.split('\n').filter((line) => /^\s*at\s|@.*:\d+:\d+|^\S*:\d+:\d+/.test(line));
  return frames.length ? frames.join('\n').slice(0, 4000) : undefined;
}
