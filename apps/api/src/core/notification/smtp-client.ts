import { randomBytes } from 'node:crypto';
import * as net from 'node:net';
import * as tls from 'node:tls';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string | null;
  password?: string | null;
  timeoutMs?: number;
  rejectUnauthorized?: boolean;
}

export interface SmtpMessage {
  fromEmail: string;
  fromName?: string | null;
  toEmail: string;
  replyToEmail?: string | null;
  subject: string;
  text: string;
}

export interface SmtpSendResult {
  responseCode: number;
  responseText: string;
}

interface SmtpResponse {
  code: number;
  lines: string[];
  raw: string;
}

const DEFAULT_SMTP_TIMEOUT_MS = 8000;

function assertNoControlChars(value: string, label: string): string {
  const cleaned = value.trim();
  if (!cleaned || /[\r\n\0]/.test(cleaned)) {
    throw new Error(`${label} chứa ký tự không hợp lệ`);
  }
  return cleaned;
}

function encodeMimeWord(value: string): string {
  const safe = value.replace(/[\r\n\0]+/g, ' ').trim();
  if (!safe) return '';
  if (/^[\x20-\x7E]+$/.test(safe) && !/[",;<>@:\\]/.test(safe)) {
    return safe;
  }
  return `=?UTF-8?B?${Buffer.from(safe, 'utf8').toString('base64')}?=`;
}

function wrapBase64(input: string, lineLength = 76): string {
  const lines: string[] = [];
  for (let i = 0; i < input.length; i += lineLength) {
    lines.push(input.slice(i, i + lineLength));
  }
  return lines.join('\r\n');
}

function formatFromHeader(fromName: string | null | undefined, fromEmail: string): string {
  const encodedName = fromName ? encodeMimeWord(fromName) : '';
  return encodedName ? `${encodedName} <${fromEmail}>` : `<${fromEmail}>`;
}

function buildMimePayload(message: SmtpMessage, ehloDomain: string): string {
  const fromEmail = assertNoControlChars(message.fromEmail, 'Email gửi đi');
  const toEmail = assertNoControlChars(message.toEmail, 'Email người nhận');
  const replyToEmail = message.replyToEmail?.trim()
    ? assertNoControlChars(message.replyToEmail, 'Email phản hồi')
    : null;
  const cleanSubject = message.subject.replace(/[\r\n\0]+/g, ' ').trim() || '(Không có tiêu đề)';

  const headers: string[] = [
    `From: ${formatFromHeader(message.fromName, fromEmail)}`,
    `To: <${toEmail}>`,
  ];
  if (replyToEmail) {
    headers.push(`Reply-To: <${replyToEmail}>`);
  }
  headers.push(
    `Subject: =?UTF-8?B?${Buffer.from(cleanSubject, 'utf8').toString('base64')}?=`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomBytes(12).toString('hex')}@${ehloDomain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  );

  const bodyBase64 = wrapBase64(Buffer.from(message.text ?? '', 'utf8').toString('base64'));
  const rawBody = `${headers.join('\r\n')}\r\n\r\n${bodyBase64}`;
  // RFC 5321 dot-stuffing
  const stuffed = rawBody
    .split('\r\n')
    .map((line) => (line.startsWith('.') ? `.${line}` : line))
    .join('\r\n');
  return `${stuffed}\r\n.\r\n`;
}

class SmtpLineSession {
  private buffer = '';
  private completedResponses: SmtpResponse[] = [];
  private currentLines: string[] = [];
  private waiter: {
    resolve: (res: SmtpResponse) => void;
    reject: (err: Error) => void;
  } | null = null;
  private fatalError: Error | null = null;
  private closed = false;
  private readonly onDataBound: (chunk: Buffer) => void;
  private readonly onErrorBound: (err: Error) => void;
  private readonly onCloseBound: () => void;

  constructor(private socket: net.Socket | tls.TLSSocket) {
    this.onDataBound = (chunk) => this.handleData(chunk);
    this.onErrorBound = (err) => this.fail(err);
    this.onCloseBound = () => {
      this.closed = true;
      if (this.waiter) {
        this.fail(new Error('Kết nối SMTP bị đóng đột ngột'));
      }
    };
    this.attach(socket);
  }

  private attach(socket: net.Socket | tls.TLSSocket) {
    socket.on('data', this.onDataBound);
    socket.on('error', this.onErrorBound);
    socket.on('close', this.onCloseBound);
  }

  private detach(socket: net.Socket | tls.TLSSocket) {
    socket.off('data', this.onDataBound);
    socket.off('error', this.onErrorBound);
    socket.off('close', this.onCloseBound);
  }

  upgradeSocket(tlsSocket: tls.TLSSocket) {
    this.detach(this.socket);
    this.socket = tlsSocket;
    this.buffer = '';
    this.currentLines = [];
    this.completedResponses = [];
    this.closed = false;
    this.attach(tlsSocket);
  }

  getSocket(): net.Socket | tls.TLSSocket {
    return this.socket;
  }

  private handleData(chunk: Buffer) {
    this.buffer += chunk.toString('utf8');
    let idx = this.buffer.indexOf('\n');
    while (idx !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(idx + 1);
      this.processLine(line);
      idx = this.buffer.indexOf('\n');
    }
  }

  private processLine(line: string) {
    if (!line) return;
    this.currentLines.push(line);
    const match = /^(\d{3})([ -])/.exec(line);
    if (!match) {
      return;
    }
    const code = Number(match[1]);
    const separator = match[2];
    if (separator === ' ') {
      const response: SmtpResponse = {
        code,
        lines: [...this.currentLines],
        raw: this.currentLines.join('\n'),
      };
      this.currentLines = [];
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        w.resolve(response);
      } else {
        this.completedResponses.push(response);
      }
    }
  }

  fail(err: Error) {
    if (!this.fatalError) {
      this.fatalError = err;
    }
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(this.fatalError);
    }
  }

  readResponse(): Promise<SmtpResponse> {
    if (this.completedResponses.length > 0) {
      return Promise.resolve(this.completedResponses.shift()!);
    }
    if (this.fatalError) {
      return Promise.reject(this.fatalError);
    }
    if (this.closed) {
      return Promise.reject(new Error('Kết nối SMTP đã đóng'));
    }
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
    });
  }

  async writeRaw(payload: string): Promise<void> {
    if (this.fatalError) {
      throw this.fatalError;
    }
    if (this.closed || this.socket.destroyed) {
      throw new Error('Kết nối SMTP đã đóng');
    }
    await new Promise<void>((resolve, reject) => {
      this.socket.write(payload, 'utf8', (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async command(cmd: string, expectedCodes: number[]): Promise<SmtpResponse> {
    await this.writeRaw(`${cmd}\r\n`);
    const res = await this.readResponse();
    if (!expectedCodes.includes(res.code)) {
      throw new Error(
        `SMTP phản hồi lỗi (${res.code}): ${res.lines[res.lines.length - 1] ?? res.raw}`,
      );
    }
    return res;
  }

  destroy() {
    try {
      this.detach(this.socket);
      if (!this.socket.destroyed) {
        this.socket.destroy();
      }
    } catch {
      // ignore cleanup errors
    }
  }
}

function parseCapabilities(ehloResponse: SmtpResponse): {
  supportsStartTls: boolean;
  authMethods: Set<string>;
} {
  let supportsStartTls = false;
  const authMethods = new Set<string>();
  for (const line of ehloResponse.lines) {
    const body = line.slice(4).trim().toUpperCase();
    if (body === 'STARTTLS') {
      supportsStartTls = true;
    }
    if (body.startsWith('AUTH ') || body.startsWith('AUTH=')) {
      const tokens = body
        .slice(5)
        .split(/[\s=]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      for (const token of tokens) {
        authMethods.add(token);
      }
    }
  }
  return { supportsStartTls, authMethods };
}

function resolveEhloDomain(fromEmail: string): string {
  const domainPart = fromEmail.split('@')[1]?.trim().toLowerCase() ?? '';
  if (/^[a-z0-9.-]+$/.test(domainPart) && domainPart.includes('.')) {
    return domainPart;
  }
  return 'nexus-ecm.local';
}

/**
 * Lightweight zero-dependency SMTP client over Node built-in `net`/`tls`.
 * Supports SMTPS (port 465), STARTTLS upgrade (port 587), AUTH PLAIN & AUTH LOGIN,
 * UTF-8 MIME headers/body, and enforces a strict connection/session timeout (default 8000ms).
 */
export async function sendSmtpEmail(
  config: SmtpConfig,
  message: SmtpMessage,
): Promise<SmtpSendResult> {
  const host = assertNoControlChars(config.host, 'Máy chủ SMTP');
  if (/\s/.test(host)) {
    throw new Error('Máy chủ SMTP không được chứa khoảng trắng');
  }
  const port = Math.trunc(config.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Cổng SMTP không hợp lệ (1..65535)');
  }
  const fromEmail = assertNoControlChars(message.fromEmail, 'Email gửi đi');
  const toEmail = assertNoControlChars(message.toEmail, 'Email người nhận');
  const timeoutMs = config.timeoutMs ?? DEFAULT_SMTP_TIMEOUT_MS;
  const rejectUnauthorized = config.rejectUnauthorized ?? true;
  const ehloDomain = resolveEhloDomain(fromEmail);

  let activeSession: SmtpLineSession | null = null;
  let deadlineTimer: NodeJS.Timeout | null = null;
  const setActiveSession = (next: SmtpLineSession) => {
    activeSession = next;
  };
  const getActiveSession = (): SmtpLineSession | null => activeSession;

  const connectRawSocket = (): Promise<net.Socket | tls.TLSSocket> =>
    new Promise((resolve, reject) => {
      let settled = false;
      const onError = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(new Error(`Không thể kết nối máy chủ SMTP (${host}:${port}): ${err.message}`));
      };
      const socket = config.secure
        ? tls.connect({
            host,
            port,
            servername: net.isIP(host) ? undefined : host,
            rejectUnauthorized,
          })
        : net.createConnection({ host, port });

      socket.once('error', onError);
      const readyEvent = config.secure ? 'secureConnect' : 'connect';
      socket.once(readyEvent, () => {
        if (settled) return;
        settled = true;
        socket.off('error', onError);
        resolve(socket);
      });
    });

  const runSession = async (): Promise<SmtpSendResult> => {
    const initialSocket = await connectRawSocket();
    const session = new SmtpLineSession(initialSocket);
    setActiveSession(session);

    const greeting = await session.readResponse();
    if (greeting.code !== 220) {
      throw new Error(`Máy chủ SMTP từ chối kết nối (${greeting.code}): ${greeting.raw}`);
    }

    let ehloRes = await session.command(`EHLO ${ehloDomain}`, [250]);
    let caps = parseCapabilities(ehloRes);

    if (!config.secure && caps.supportsStartTls) {
      await session.command('STARTTLS', [220]);
      const baseSocket = session.getSocket();
      const upgraded = await new Promise<tls.TLSSocket>((resolve, reject) => {
        let settled = false;
        const tlsSocket = tls.connect({
          socket: baseSocket,
          servername: net.isIP(host) ? undefined : host,
          rejectUnauthorized,
        });
        const onErr = (err: Error) => {
          if (settled) return;
          settled = true;
          reject(new Error(`Lỗi nâng cấp STARTTLS: ${err.message}`));
        };
        tlsSocket.once('error', onErr);
        tlsSocket.once('secureConnect', () => {
          if (settled) return;
          settled = true;
          tlsSocket.off('error', onErr);
          resolve(tlsSocket);
        });
      });
      session.upgradeSocket(upgraded);
      ehloRes = await session.command(`EHLO ${ehloDomain}`, [250]);
      caps = parseCapabilities(ehloRes);
    }

    const smtpUser = config.user?.trim() || null;
    const smtpPassword = config.password ?? null;
    if (smtpUser && smtpPassword !== null && smtpPassword !== '') {
      if (caps.authMethods.has('PLAIN') && !caps.authMethods.has('LOGIN')) {
        const token = Buffer.from(`\u0000${smtpUser}\u0000${smtpPassword}`, 'utf8').toString(
          'base64',
        );
        await session.command(`AUTH PLAIN ${token}`, [235]);
      } else if (caps.authMethods.has('LOGIN')) {
        await session.command('AUTH LOGIN', [334]);
        await session.command(Buffer.from(smtpUser, 'utf8').toString('base64'), [334]);
        await session.command(Buffer.from(smtpPassword, 'utf8').toString('base64'), [235]);
      } else if (caps.authMethods.has('PLAIN')) {
        const token = Buffer.from(`\u0000${smtpUser}\u0000${smtpPassword}`, 'utf8').toString(
          'base64',
        );
        await session.command(`AUTH PLAIN ${token}`, [235]);
      } else {
        // Fallback to AUTH LOGIN when server omits explicit AUTH capabilities
        await session.command('AUTH LOGIN', [334]);
        await session.command(Buffer.from(smtpUser, 'utf8').toString('base64'), [334]);
        await session.command(Buffer.from(smtpPassword, 'utf8').toString('base64'), [235]);
      }
    }

    await session.command(`MAIL FROM:<${fromEmail}>`, [250]);
    await session.command(`RCPT TO:<${toEmail}>`, [250, 251]);
    await session.command('DATA', [354]);
    const mimePayload = buildMimePayload(message, ehloDomain);
    await session.writeRaw(mimePayload);
    const dataRes = await session.readResponse();
    if (dataRes.code !== 250) {
      throw new Error(`SMTP không chấp nhận nội dung email (${dataRes.code}): ${dataRes.raw}`);
    }

    try {
      await session.command('QUIT', [221, 250]);
    } catch {
      // Ignore QUIT close errors once DATA was accepted (250)
    }

    return {
      responseCode: dataRes.code,
      responseText: dataRes.lines[dataRes.lines.length - 1] ?? 'OK',
    };
  };

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      deadlineTimer = setTimeout(() => {
        const timeoutErr = new Error(`Hết thời gian chờ kết nối SMTP (${timeoutMs}ms)`);
        const current = getActiveSession();
        current?.fail(timeoutErr);
        current?.destroy();
        reject(timeoutErr);
      }, timeoutMs);
      deadlineTimer.unref?.();
    });

    return await Promise.race([runSession(), timeoutPromise]);
  } finally {
    if (deadlineTimer) {
      clearTimeout(deadlineTimer);
    }
    getActiveSession()?.destroy();
  }
}
