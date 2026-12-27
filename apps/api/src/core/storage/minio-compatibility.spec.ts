import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { Client } from 'minio';
import { expect, it } from 'vitest';

it('decodes and encodes object names through the query-string copy loaded by MinIO', () => {
  const load = createRequire(__filename);
  const fromMinio = createRequire(load.resolve('minio'));
  const query: {
    parse(value: string): Record<string, string>;
    stringify(value: Record<string, string>): string;
  } = fromMinio('query-string');
  const encoded = 'prefix=H%C3%A0%20N%E1%BB%99i%2B';
  expect(query.parse(encoded)).toEqual({ prefix: 'Hà Nội+' });
  expect(query.stringify({ prefix: 'Hà Nội+' })).toBe(encoded);
});

it('delivers MinIO JSONL notifications in order across split UTF-8 chunks', async () => {
  const client = new Client({ endPoint: '127.0.0.1', region: 'us-east-1' });
  const records = [{ name: 'Hà Nội' }, { name: 'second' }];
  const data = Buffer.from(`{"Records":null}\n\n${JSON.stringify({ Records: records })}\n`);
  const split = data.indexOf('à') + 1;
  const response = Readable.from([data.subarray(0, split), data.subarray(split)]);
  Object.assign(client, { makeRequestAsync: async () => response });
  const poller = client.listenBucketNotification('demo-bucket', '', '', ['s3:ObjectCreated:*']);
  const received: unknown[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      poller.on('error', reject);
      poller.on('notification', (record) => {
        received.push(record);
        if (received.length === records.length) resolve();
      });
    });
    expect(received).toEqual(records);
  } finally {
    poller.stop();
    response.destroy();
  }
});
