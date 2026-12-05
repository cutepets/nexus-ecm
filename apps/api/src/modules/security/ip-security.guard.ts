import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { GeoIpCountryService } from './geoip-country.service';
import { extractHttpClientIp } from './ip-cidr';
import { IpSecurityService } from './ip-security.service';

@Injectable()
export class IpSecurityGuard implements CanActivate {
  constructor(
    private readonly geoIp: GeoIpCountryService,
    private readonly ipSecurity: IpSecurityService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<{ ip?: string; path?: string }>();
    const ip = extractHttpClientIp(request);
    await this.ipSecurity.assertAccessAllowed({
      ip,
      path: request.path,
      isProduction: process.env.NODE_ENV === 'production',
      geoIpEnabled: this.geoIp.isCountryFilteringEnabled(),
      countryCodeForIp: (addr) => this.geoIp.countryCode(addr),
    });
    return true;
  }
}
