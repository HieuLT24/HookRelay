import { BadRequestException, Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resolver } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const blockedV4 = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blockedV4.addSubnet(address, prefix, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) blockedV6.addSubnet(address, prefix, 'ipv6');

export interface ValidatedDestination {
  url: string;
  addresses: { address: string; family: 4 | 6 }[];
}

@Injectable()
export class EndpointUrlValidationService implements OnModuleDestroy {
  private readonly resolver = new Resolver({ timeout: 1500, tries: 1 });

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  onModuleDestroy(): void { this.resolver.cancel(); }

  async validate(value: string): Promise<ValidatedDestination> {
    let url: URL;
    try { url = new URL(value); } catch { throw new BadRequestException('Invalid endpoint URL'); }
    const allowHttp = this.config.get<string>('ALLOW_INSECURE_HTTP_ENDPOINTS') === 'true'
      && ['development', 'test'].includes(this.config.get<string>('NODE_ENV') ?? '');
    if ((url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:'))
      || url.username || url.password || url.hash || !url.hostname
      || (url.port && url.port !== (url.protocol === 'https:' ? '443' : '80'))) {
      throw new BadRequestException('Endpoint requires an allowed HTTP(S) URL and standard port');
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const family = isIP(hostname);
    const addresses = family
      ? [{ address: hostname, family: family as 4 | 6 }]
      : await this.resolveAddresses(hostname);
    if (!addresses.length || addresses.length > 64 || addresses.some(({ address }) => !this.isPublicAddress(address))) {
      throw new BadRequestException('Endpoint must resolve exclusively to public IP addresses');
    }
    // Callers sending HTTP must pin the connection to these addresses, never resolve again.
    return { url: url.toString(), addresses };
  }

  async resolveAddresses(hostname: string): Promise<ValidatedDestination['addresses']> {
    const results = await Promise.allSettled([this.resolver.resolve4(hostname), this.resolver.resolve6(hostname)]);
    const addresses: ValidatedDestination['addresses'] = [];
    for (const [index, result] of results.entries()) {
      if (result.status === 'fulfilled') {
        for (const address of result.value) addresses.push({ address, family: index === 0 ? 4 : 6 });
      } else if (!['ENODATA', 'ENOTFOUND'].includes((result.reason as NodeJS.ErrnoException).code ?? '')) {
        throw new BadRequestException('Endpoint DNS resolution failed');
      }
    }
    return addresses;
  }

  isPublicAddress(address: string): boolean {
    if (isIP(address) === 4) return !blockedV4.check(address, 'ipv4');
    if (isIP(address) === 6) return globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
    return false;
  }
}
