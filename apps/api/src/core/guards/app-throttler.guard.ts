import {
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import {
  extractHttpClientIp,
  tryNormalizeIpAddress,
} from '../../modules/security/ip-cidr';
import { IpSecurityService } from '../../modules/security/ip-security.service';

export type HttpRequestLike = {
  ip?: string | null;
  method?: string;
  path?: string;
  originalUrl?: string;
  body?: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string | null };
};

type HttpResponseLike = {
  header: (name: string, value: string) => void;
  getHeader?: (name: string) => number | string | string[] | undefined;
};

export function resolveNormalizedClientIp(req: Record<string, unknown>): string {
  const request = req as HttpRequestLike;
  const rawIp = typeof request.ip === 'string' ? request.ip : undefined;
  return (
    extractHttpClientIp(request) ?? tryNormalizeIpAddress(rawIp) ?? rawIp ?? 'unknown'
  );
}

export function isLoginPostRequest(
  reqOrContext: ExecutionContext | HttpRequestLike,
): boolean {
  const request =
    typeof (reqOrContext as ExecutionContext).switchToHttp === 'function'
      ? (reqOrContext as ExecutionContext).switchToHttp().getRequest<HttpRequestLike>()
      : (reqOrContext as HttpRequestLike);
  const cleanPath = (request?.path ?? request?.originalUrl ?? '').split('?', 1)[0];
  return request?.method === 'POST' && cleanPath.endsWith('/auth/login');
}

/**
 * Resolves rate-limit trackers from the normalized client IP, exempts
 * allowlisted store/office IPs, keys login attempts by (IP + identifier) so
 * coworkers on shared NAT are not throttled together, and exposes Retry-After.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    @Optional() @Inject(IpSecurityService) private readonly ipSecurity?: IpSecurityService,
  ) {
    super(options, storageService, reflector);
  }

  protected async shouldSkip(context: ExecutionContext): Promise<boolean> {
    if (!this.ipSecurity) return false;
    const req = context.switchToHttp().getRequest<Record<string, unknown>>();
    const clientIp = resolveNormalizedClientIp(req ?? {});
    if (!clientIp || clientIp === 'unknown') return false;
    return this.ipSecurity.isIpAllowlisted(clientIp);
  }

  protected async getTracker(req: Record<string, unknown>): Promise<string> {
    const request = req as HttpRequestLike;
    const clientIp = resolveNormalizedClientIp(req);

    if (isLoginPostRequest(request)) {
      const rawIdentifier =
        typeof request.body?.identifier === 'string'
          ? request.body.identifier
          : typeof request.body?.email === 'string'
            ? request.body.email
            : '';
      const accountKey = rawIdentifier.trim().toLowerCase();
      const epoch =
        accountKey && this.ipSecurity?.getLoginThrottleEpoch
          ? this.ipSecurity.getLoginThrottleEpoch(accountKey)
          : 0;
      return epoch > 0
        ? `${clientIp}:login:${accountKey || 'anonymous'}:e${epoch}`
        : `${clientIp}:login:${accountKey || 'anonymous'}`;
    }

    return clientIp;
  }

  protected async throwThrottlingException(
    context: ExecutionContext,
    throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    const { res } = this.getRequestResponse(context) as unknown as {
      res: HttpResponseLike;
    };
    const fallbackSeconds = Math.ceil((throttlerLimitDetail.ttl || 60_000) / 1000);
    const rawRemaining =
      throttlerLimitDetail.timeToBlockExpire > 0
        ? throttlerLimitDetail.timeToBlockExpire
        : throttlerLimitDetail.timeToExpire > 0
          ? throttlerLimitDetail.timeToExpire
          : fallbackSeconds;
    const retryAfterSeconds = Math.max(1, Math.ceil(rawRemaining));

    res.header('Retry-After', String(retryAfterSeconds));
    const existingExposeRaw = res.getHeader?.('Access-Control-Expose-Headers');
    const existingExpose = Array.isArray(existingExposeRaw)
      ? existingExposeRaw.join(', ')
      : String(existingExposeRaw ?? '').trim();
    if (!existingExpose.toLowerCase().includes('retry-after')) {
      res.header(
        'Access-Control-Expose-Headers',
        existingExpose ? `${existingExpose}, Retry-After` : 'Retry-After',
      );
    }

    const message = await this.getErrorMessage(context, throttlerLimitDetail);
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message,
        retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
