/** Lỗi tải file JS/CSS của màn, do mạng, cache trình duyệt hoặc app còn mở bản cũ. */
export function isChunkLoadError(error: Error): boolean {
  return error.name === 'ChunkLoadError' || /Loading (CSS )?chunk \S+ failed/.test(error.message);
}

const RELOAD_KEY = 'nexus-chunk-reload';
/** Hết hạn để lần lỗi sau (cùng phiên) vẫn tự cứu được. */
const RELOAD_TTL_MS = 5 * 60_000;

/** `true` nếu được phép tự tải lại trang lần này; ghi cờ để không tải lại lặp vô hạn. */
export function claimAutoReload(now = Date.now()): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY));
    if (last && now - last < RELOAD_TTL_MS) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(now));
    return true;
  } catch {
    // Không ghi được cờ thì không tự tải lại, tránh lặp.
    return false;
  }
}
