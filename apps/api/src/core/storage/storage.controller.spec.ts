import { vi } from 'vitest';
import { Readable } from 'node:stream';
import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { StorageController } from './storage.controller';
import type { StorageService } from './storage.service';

function createResponseMock() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  const response = {
    setHeader: vi.fn((name: string, value: string) => {
      headers.set(name.toLowerCase(), value);
    }),
    status: vi.fn((code: number) => {
      statusCode = code;
      return response;
    }),
    req: { headers: {} as Record<string, string | undefined> },
  };
  return {
    response: response as unknown as Response,
    headers,
    getStatus: () => statusCode,
    mocks: response,
  };
}

describe('StorageController caching, ETag & 304 Not Modified', () => {
  function createController() {
    const storage = {
      verifySignedRequest: vi.fn(),
      putObjectStream: vi.fn(),
      getObjectForDownload: vi.fn(async () => ({
        stream: Readable.from(Buffer.from('image-bytes')),
        size: 11,
        contentType: 'image/jpeg',
      })),
    };
    const controller = new StorageController(storage as unknown as StorageService);
    return { controller, storage };
  }

  it('sets private max-age=3600 and quoted ETag for attendance check-in/out/manual images', async () => {
    const { controller, storage } = createController();
    for (const key of [
      'attendance/emp-1/in/uuid-1.jpg',
      'attendance/emp-1/out/uuid-2.jpg',
      'attendance/emp-1/manual/uuid-3.jpg',
    ]) {
      const res = createResponseMock();
      const result = await controller.download(key, '9999999999', 'sig', res.response);
      expect(result).toBeInstanceOf(StreamableFile);
      expect(res.headers.get('cache-control')).toBe('private, max-age=3600');
      expect(res.headers.get('etag')).toMatch(/^"[a-f0-9]{32}"$/);
      expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    }
    expect(storage.getObjectForDownload).toHaveBeenCalledTimes(3);
  });

  it('sets private max-age=86400 immutable and quoted ETag for avatars and company brand assets', async () => {
    const { controller } = createController();
    for (const key of ['avatars/u1/pic.jpg', 'company/brand/logo.png']) {
      const res = createResponseMock();
      await controller.download(key, '9999999999', 'sig', res.response);
      expect(res.headers.get('cache-control')).toBe('private, max-age=86400, immutable');
      expect(res.headers.get('etag')).toMatch(/^"[a-f0-9]{32}"$/);
    }
  });

  it('serves image/webp and 304 Not Modified for cached brand and avatar assets', async () => {
    const { controller, storage } = createController();
    storage.getObjectForDownload.mockResolvedValue({
      stream: Readable.from(Buffer.from('webp-bytes')),
      size: 10,
      contentType: 'image/webp',
    });

    const key = 'company/brand/logo-webp.jpg';
    const firstRes = createResponseMock();
    const firstResult = await controller.download(key, '9999999999', 'sig', firstRes.response);
    expect(firstResult).toBeInstanceOf(StreamableFile);
    expect((firstResult as StreamableFile).getHeaders().type).toBe('image/webp');
    expect(firstRes.headers.get('cache-control')).toBe('private, max-age=86400, immutable');
    const etag = firstRes.headers.get('etag')!;
    expect(etag).toMatch(/^"[a-f0-9]{32}"$/);

    const secondRes = createResponseMock();
    const secondResult = await controller.download(
      key,
      '9999999999',
      'sig',
      secondRes.response,
      etag,
    );
    expect(secondResult).toBeUndefined();
    expect(secondRes.getStatus()).toBe(304);
    expect(secondRes.headers.get('cache-control')).toBe('private, max-age=86400, immutable');
    expect(storage.getObjectForDownload).toHaveBeenCalledTimes(1);
  });

  it('returns 304 Not Modified without opening object stream when If-None-Match matches ETag', async () => {
    const { controller, storage } = createController();
    const key = 'attendance/emp-1/in/uuid-immutable.jpg';

    const firstRes = createResponseMock();
    await controller.download(key, '9999999999', 'sig', firstRes.response);
    const etag = firstRes.headers.get('etag')!;
    expect(etag).toMatch(/^"[a-f0-9]{32}"$/);
    expect(storage.getObjectForDownload).toHaveBeenCalledTimes(1);

    // Exact ETag match -> 304 without stream
    const secondRes = createResponseMock();
    const secondResult = await controller.download(
      key,
      '9999999999',
      'sig',
      secondRes.response,
      etag,
    );
    expect(secondResult).toBeUndefined();
    expect(secondRes.getStatus()).toBe(304);
    expect(secondRes.headers.get('etag')).toBe(etag);
    expect(secondRes.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(storage.getObjectForDownload).toHaveBeenCalledTimes(1);

    // Weak ETag / comma-separated list match -> 304 without stream
    const thirdRes = createResponseMock();
    const thirdResult = await controller.download(
      key,
      '9999999999',
      'sig',
      thirdRes.response,
      `"other", W/${etag}`,
    );
    expect(thirdResult).toBeUndefined();
    expect(thirdRes.getStatus()).toBe(304);
    expect(storage.getObjectForDownload).toHaveBeenCalledTimes(1);

    // Mismatched ETag -> serves stream normally
    const fourthRes = createResponseMock();
    const fourthResult = await controller.download(
      key,
      '9999999999',
      'sig',
      fourthRes.response,
      '"stale-etag"',
    );
    expect(fourthResult).toBeInstanceOf(StreamableFile);
    expect(fourthRes.getStatus()).toBe(200);
    expect(storage.getObjectForDownload).toHaveBeenCalledTimes(2);
  });

  it('keeps private no-store and skips 304 for sensitive non-image documents', async () => {
    const { controller, storage } = createController();
    const res = createResponseMock();
    const result = await controller.download(
      'documents/contract-1.pdf',
      '9999999999',
      'sig',
      res.response,
      '*',
    );
    expect(result).toBeInstanceOf(StreamableFile);
    expect(res.getStatus()).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('etag')).toBeUndefined();
    expect(storage.getObjectForDownload).toHaveBeenCalledTimes(1);
  });
});
