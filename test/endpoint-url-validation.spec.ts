import { ConfigService } from '@nestjs/config';
import { EndpointUrlValidationService } from '../src/modules/endpoints/endpoint-url-validation.service';

describe('endpoint URL safety', () => {
  const validator = new EndpointUrlValidationService(new ConfigService({ NODE_ENV: 'test', ALLOW_INSECURE_HTTP_ENDPOINTS: 'false' }));

  it.each([
    '127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '192.0.2.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '[::1]', '[::]', '[fe80::1]', '[fc00::1]', '[::ffff:127.0.0.1]', '[2001:db8::1]', '[2002:7f00:1::]',
    '2130706433', '0x7f000001', '0177.0.0.1',
  ])('rejects private/reserved or alternate-form IP %s', async (host) => {
    await expect(validator.validate(`https://${host}/hook`)).rejects.toThrow();
  });

  it.each(['not a URL', 'ftp://8.8.8.8', 'http://8.8.8.8', 'https://user:pass@8.8.8.8', 'https://8.8.8.8:8080', 'https://8.8.8.8/#fragment'])('rejects unsafe URL %s', async (url) => {
    await expect(validator.validate(url)).rejects.toThrow();
  });

  it('accepts public IPs and returns the validated connection addresses', async () => {
    await expect(validator.validate('https://8.8.8.8/hook')).resolves.toMatchObject({ addresses: [{ address: '8.8.8.8', family: 4 }] });
    await expect(validator.validate('https://[2606:4700:4700::1111]/')).resolves.toBeDefined();
  });

  it('enables HTTP explicitly without bypassing private IP checks', async () => {
    const local = new EndpointUrlValidationService(new ConfigService({ NODE_ENV: 'test', ALLOW_INSECURE_HTTP_ENDPOINTS: 'true' }));
    await expect(local.validate('http://8.8.8.8')).resolves.toBeDefined();
    await expect(local.validate('http://127.0.0.1')).rejects.toThrow();
  });

  it('rejects mixed DNS answers and rechecks DNS for every validation', async () => {
    const resolve = jest.spyOn(validator, 'resolveAddresses');
    resolve.mockResolvedValueOnce([{ address: '8.8.8.8', family: 4 }]);
    await expect(validator.validate('https://receiver.example.com')).resolves.toBeDefined();
    resolve.mockResolvedValueOnce([{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]);
    await expect(validator.validate('https://receiver.example.com')).rejects.toThrow();
    resolve.mockResolvedValueOnce([]);
    await expect(validator.validate('https://receiver.example.com')).rejects.toThrow();
    resolve.mockRestore();
  });
});
