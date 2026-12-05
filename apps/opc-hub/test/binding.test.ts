import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { PublicError } from '../src/errors.js';
import { BindingService, isLoopbackCallback, parseAuthorizeParams } from '../src/services/binding.js';
import { Store } from '../src/store/database.js';
import { pkceChallenge, sha256Hex } from '../src/util/ids.js';
import { makeConfig, newDeviceId } from './helpers/app.js';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setup(): { service: BindingService; store: Store } {
  const config = makeConfig();
  const store = new Store(config.dbPath);
  const service = new BindingService(store, config);
  cleanups.push(() => {
    store.close();
    rmSync(config.dataDir, { recursive: true, force: true });
  });
  return { service, store };
}

function base64url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function params(verifier: string): {
  clientId: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  redirectUri: string;
  state: string;
} {
  return {
    clientId: 'agent-bridge',
    codeChallenge: pkceChallenge(verifier),
    codeChallengeMethod: 'S256',
    redirectUri: 'http://127.0.0.1:49152/callback',
    state: 'state-123',
  };
}

function meta(deviceId: string): Record<string, string> {
  return {
    clientId: 'agent-bridge',
    deviceId,
    hostname: 'unit-host',
    platform: 'linux',
    cliVersion: '1.0.0',
  };
}

describe('authorize params', () => {
  it('accepts loopback callbacks', () => {
    expect(isLoopbackCallback('http://127.0.0.1:49152/callback')).toBe(true);
    expect(isLoopbackCallback('http://localhost:8000/callback')).toBe(true);
    expect(isLoopbackCallback('http://[::1]:9000/callback')).toBe(true);
  });

  it('rejects non-loopback or wrong path', () => {
    expect(isLoopbackCallback('https://evil.example/callback')).toBe(false);
    expect(isLoopbackCallback('http://192.168.1.10:49152/callback')).toBe(false);
    expect(isLoopbackCallback('http://127.0.0.1:49152/other')).toBe(false);
  });

  it('parses a valid request and rejects S256 downgrade', () => {
    const verifier = base64url(randomBytes(32));
    const url = new URL('http://127.0.0.1/bridge/authorize');
    const p = params(verifier);
    url.searchParams.set('client_id', p.clientId);
    url.searchParams.set('code_challenge', p.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('redirect_uri', p.redirectUri);
    url.searchParams.set('state', p.state);
    expect(parseAuthorizeParams(url).codeChallenge).toBe(p.codeChallenge);
    url.searchParams.set('code_challenge_method', 'plain');
    expect(() => parseAuthorizeParams(url)).toThrow(PublicError);
  });
});

describe('PKCE token exchange', () => {
  it('exchanges a code once and stores only hashes', () => {
    const { service, store } = setup();
    const deviceId = newDeviceId('a');
    const verifier = base64url(randomBytes(32));
    const code = service.createAuthorizationCode(params(verifier));
    const tokens = service.exchangeToken({
      ...meta(deviceId),
      code,
      codeVerifier: verifier,
      redirectUri: 'http://127.0.0.1:49152/callback',
    });
    expect(tokens.device_id).toBe(deviceId);
    expect(tokens.device_token.startsWith('abt_')).toBe(true);
    expect(tokens.refresh_token.startsWith('abr_')).toBe(true);
    expect(store.findActiveToken(sha256Hex(tokens.device_token), 'device')?.deviceId).toBe(deviceId);
    // 原始令牌不是数据库键：只能用哈希命中。
    expect(store.findActiveToken(tokens.device_token, 'device')).toBeNull();

    expect(() =>
      service.exchangeToken({
        ...meta(deviceId),
        code,
        codeVerifier: verifier,
        redirectUri: 'http://127.0.0.1:49152/callback',
      }),
    ).toThrow(/授权码无效或已使用/);
  });

  it('rejects a wrong verifier without consuming the code', () => {
    const { service } = setup();
    const deviceId = newDeviceId('b');
    const verifier = base64url(randomBytes(32));
    const code = service.createAuthorizationCode(params(verifier));
    expect(() =>
      service.exchangeToken({
        ...meta(deviceId),
        code,
        codeVerifier: base64url(randomBytes(32)),
        redirectUri: 'http://127.0.0.1:49152/callback',
      }),
    ).toThrow(/PKCE/);
    const tokens = service.exchangeToken({
      ...meta(deviceId),
      code,
      codeVerifier: verifier,
      redirectUri: 'http://127.0.0.1:49152/callback',
    });
    expect(tokens.device_id).toBe(deviceId);
  });

  it('rejects an invalid device id', () => {
    const { service } = setup();
    const verifier = base64url(randomBytes(32));
    const code = service.createAuthorizationCode(params(verifier));
    expect(() =>
      service.exchangeToken({
        ...meta('not-a-device'),
        code,
        codeVerifier: verifier,
        redirectUri: 'http://127.0.0.1:49152/callback',
      }),
    ).toThrow(/deviceId 格式非法/);
  });

  it('rotates refresh tokens', () => {
    const { service, store } = setup();
    const deviceId = newDeviceId('c');
    const verifier = base64url(randomBytes(32));
    const code = service.createAuthorizationCode(params(verifier));
    const first = service.exchangeToken({
      ...meta(deviceId),
      code,
      codeVerifier: verifier,
      redirectUri: 'http://127.0.0.1:49152/callback',
    });
    const second = service.refresh({
      grant_type: 'refresh_token',
      refresh_token: first.refresh_token,
      ...meta(deviceId),
    });
    expect(second.device_id).toBe(deviceId);
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(store.findActiveToken(sha256Hex(first.refresh_token), 'refresh')).toBeNull();
    expect(store.findActiveToken(sha256Hex(second.refresh_token), 'refresh')).not.toBeNull();
  });
});

describe('device code flow', () => {
  it('polls pending, confirms, then issues a token', () => {
    const { service } = setup();
    const deviceId = newDeviceId('d');
    const start = service.createDeviceCode({ clientId: 'agent-bridge' });
    expect(start.user_code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(start.verification_uri.endsWith('/bridge/device')).toBe(true);

    expect(() =>
      service.pollDeviceToken({
        device_code: start.device_code,
        ...meta(deviceId),
      }),
    ).toThrow(/等待用户/);

    service.confirmUserCode(start.user_code);
    const tokens = service.pollDeviceToken({
      device_code: start.device_code,
      ...meta(deviceId),
    });
    expect(tokens.device_id).toBe(deviceId);
    expect(tokens.device_token.startsWith('abt_')).toBe(true);

    expect(() =>
      service.pollDeviceToken({
        device_code: start.device_code,
        ...meta(deviceId),
      }),
    ).toThrow(/已被使用/);
  });
});

describe('token hashing', () => {
  it('does not store plaintext tokens anywhere', () => {
    const { service, store } = setup();
    const deviceId = newDeviceId('e');
    const verifier = base64url(randomBytes(32));
    const code = service.createAuthorizationCode(params(verifier));
    const tokens = service.exchangeToken({
      ...meta(deviceId),
      code,
      codeVerifier: verifier,
      redirectUri: 'http://127.0.0.1:49152/callback',
    });
    const digest = createHash('sha256').update(tokens.device_token).digest('hex');
    expect(digest).not.toBe(tokens.device_token);
    expect(store.findActiveToken(digest, 'device')).not.toBeNull();
  });
});
