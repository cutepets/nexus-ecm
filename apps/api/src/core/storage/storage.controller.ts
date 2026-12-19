import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpStatus,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { StorageService } from './storage.service';

interface CachePolicy {
  cacheControl: string;
  cacheable: boolean;
}

function resolveDownloadCachePolicy(key: string): CachePolicy {
  if (key.startsWith('avatars/') || key.startsWith('company/brand/')) {
    return { cacheControl: 'private, max-age=86400, immutable', cacheable: true };
  }
  if (
    /^attendance\/[^/]+\/(in|out|manual|approval-evidence|correction|approval)\//.test(key) ||
    /^employees\/[^/]+\/(photo|face)\//.test(key) ||
    /^leave\/[^/]+\/evidence\//.test(key)
  ) {
    return { cacheControl: 'private, max-age=3600', cacheable: true };
  }
  return { cacheControl: 'private, no-store', cacheable: false };
}

function computeImmutableKeyEtag(key: string): string {
  const digest = createHash('sha256').update(key).digest('hex').slice(0, 32);
  return `"${digest}"`;
}

function isIfNoneMatchHit(headerValue: string | string[] | undefined, etag: string): boolean {
  if (!headerValue) return false;
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed === '*') return true;
  return trimmed
    .split(',')
    .map((token) => token.trim().replace(/^W\//i, ''))
    .some((candidate) => candidate === etag);
}

@ApiTags('storage')
@Public()
@Throttle({ default: { limit: 600, ttl: 60_000 } })
@Controller('storage')
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  @Put('upload')
  @ApiOperation({ summary: 'Receive a short-lived signed object upload' })
  async upload(
    @Query('key') key: string,
    @Query('expires') expires: string,
    @Query('signature') signature: string,
    @Req() request: Request,
  ) {
    this.storage.verifySignedRequest('PUT', key, expires, signature);
    const contentLength = request.headers['content-length'];
    const size = contentLength === undefined ? undefined : Number(contentLength);
    if (size !== undefined && (!Number.isSafeInteger(size) || size < 0)) {
      throw new BadRequestException('Invalid upload content length');
    }
    const contentType = request.headers['content-type'] ?? 'application/octet-stream';
    await this.storage.putObjectStream(key, request, size, contentType);
  }

  @Get('download')
  @ApiOperation({ summary: 'Serve an object through a short-lived signed URL' })
  async download(
    @Query('key') key: string,
    @Query('expires') expires: string,
    @Query('signature') signature: string,
    @Res({ passthrough: true }) response: Response,
    @Headers('if-none-match') ifNoneMatch?: string,
  ) {
    this.storage.verifySignedRequest('GET', key, expires, signature);
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    const policy = resolveDownloadCachePolicy(key);
    response.setHeader('Cache-Control', policy.cacheControl);
    if (policy.cacheable) {
      const etag = computeImmutableKeyEtag(key);
      response.setHeader('ETag', etag);
      const clientEtag = ifNoneMatch ?? response.req?.headers?.['if-none-match'];
      if (isIfNoneMatchHit(clientEtag, etag)) {
        response.status(HttpStatus.NOT_MODIFIED);
        return;
      }
    }
    const object = await this.storage.getObjectForDownload(key);
    return new StreamableFile(object.stream, {
      type: object.contentType,
      disposition: 'inline',
      length: object.size,
    });
  }
}
