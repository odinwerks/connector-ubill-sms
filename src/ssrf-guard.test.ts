import type { Options, PlainResponse } from 'got';

import { ConnectorError } from '@logto/connector-kit';
import { describe, expect, it } from 'vitest';

import {
  assertSafeApiUrl,
  isSpecialUseIP,
  stripApiKeyOnCrossOriginRedirect,
} from './ssrf-guard.js';

describe('isSpecialUseIP', () => {
  it.each([
    '0.0.0.1',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.0.0.1',
    '192.168.1.1',
    '198.18.0.1',
    '240.0.0.1',
  ])('flags IPv4 special-use address %s', (address) => {
    expect(isSpecialUseIP(address)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '91.223.106.42'])('allows public IPv4 %s', (address) => {
    expect(isSpecialUseIP(address)).toBe(false);
  });

  it.each([
    '::1',
    '::',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '64:ff9b::1',
    '100::1',
    '2001:db8::1',
    '2001::1',
    '2002::1',
    'fc00::1',
    'fd00::1',
    'fe80::1',
    '3fff::1',
  ])('flags IPv6 special-use address %s', (address) => {
    expect(isSpecialUseIP(address)).toBe(true);
  });

  it.each(['::ffff:8.8.8.8', '2606:4700:4700::1111', '2001:4860:4860::8888'])(
    'allows public IPv6 %s',
    (address) => {
      expect(isSpecialUseIP(address)).toBe(false);
    }
  );
});

describe('assertSafeApiUrl', () => {
  it('accepts a plain https URL', () => {
    expect(assertSafeApiUrl('https://api.ubill.dev/v1/sms/send').origin).toBe(
      'https://api.ubill.dev'
    );
  });

  it.each([
    'http://api.ubill.dev/v1/sms/send',
    'ftp://api.ubill.dev',
    'not-a-url',
    'https://user:secret@api.ubill.dev/v1/sms/send',
    'https://evil.example.com/v1/sms/send',
    'https://api.ubill.dev.evil.example/v1/sms/send',
    'https://api.ubill.dev@evil.example/v1/sms/send',
  ])('rejects %s', (apiUrl) => {
    expect(() => assertSafeApiUrl(apiUrl)).toThrow(ConnectorError);
  });
});

const makeRedirectArgs = (from: string, to: string) => {
  const options = {
    url: new URL(to),
    headers: { key: 'api-key', 'Content-Type': 'application/json' },
  };
  const response = {
    request: { options: { url: new URL(from) } },
  };

  return [options, response] as unknown as [Options, PlainResponse];
};

describe('stripApiKeyOnCrossOriginRedirect', () => {
  it('drops the key header when the redirect leaves the original origin', () => {
    const [options, response] = makeRedirectArgs(
      'https://api.ubill.dev/v1/sms/send',
      'https://evil.example.com/collect'
    );

    stripApiKeyOnCrossOriginRedirect(options, response);

    expect(options.headers.key).toBeUndefined();
    expect(options.headers['Content-Type']).toBe('application/json');
  });

  it('keeps the key header on a same-origin redirect', () => {
    const [options, response] = makeRedirectArgs(
      'https://api.ubill.dev/v1/sms/send',
      'https://api.ubill.dev/v2/sms/send'
    );

    stripApiKeyOnCrossOriginRedirect(options, response);

    expect(options.headers.key).toBe('api-key');
  });

  it('refuses a redirect that downgrades to http', () => {
    const [options, response] = makeRedirectArgs(
      'https://api.ubill.dev/v1/sms/send',
      'http://api.ubill.dev/v1/sms/send'
    );

    expect(() => {
      stripApiKeyOnCrossOriginRedirect(options, response);
    }).toThrow(ConnectorError);
  });
});
