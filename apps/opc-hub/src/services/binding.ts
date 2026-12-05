import { randomInt } from 'node:crypto';
import type { Config } from '../config.js';
import { PUBLIC_CODES, PublicError } from '../errors.js';
import { isDeviceId, isRecord, str } from '../protocol/guards.js';
import { nowIso, type Store } from '../store/database.js';
import { pkceChallenge, randomId, randomToken, safeEqual, sha256Hex } from '../util/ids.js';

const CLIENT_ID = 'agent-bridge';
const AUTH_CODE_TTL_MS = 10 * 60_000;
const DEVICE_CODE_TTL_S = 600;
const POLL_INTERVAL_S = 5;
const USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface AuthorizeParams {
  clientId: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  redirectUri: string;
  state: string;
}

export interface DeviceMeta {
  deviceId: string;
  hostname: string;
  platform: string;
  cliVersion: string;
}

export interface TokenResponse {
  device_token: string;
  device_id: string;
  refresh_token: string;
}

export interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  interval: number;
  expires_in: number;
}

/** 只允许回环回调：bridge 的临时 HTTP 服务固定监听 127.0.0.1。 */
export function isLoopbackCallback(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:') return false;
  const host = url.hostname.toLowerCase();
  const loopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
  return loopback && url.pathname === '/callback';
}

export function parseAuthorizeParams(url: URL): AuthorizeParams {
  const clientId = url.searchParams.get('client_id') ?? '';
  const codeChallenge = url.searchParams.get('code_challenge') ?? '';
  const method = url.searchParams.get('code_challenge_method') ?? '';
  const redirectUri = url.searchParams.get('redirect_uri') ?? '';
  const state = url.searchParams.get('state') ?? '';

  if (clientId !== CLIENT_ID) {
    throw new PublicError(400, PUBLIC_CODES.invalidClient, 'client_id 必须是 agent-bridge');
  }
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(codeChallenge)) {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'code_challenge 格式非法');
  }
  if (method !== 'S256') {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, '只支持 S256');
  }
  if (!isLoopbackCallback(redirectUri)) {
    throw new PublicError(
      400,
      PUBLIC_CODES.invalidRequest,
      'redirect_uri 必须是 http://127.0.0.1:<port>/callback 形式的回环地址',
    );
  }
  if (state.length === 0 || state.length > 256) {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'state 缺失或过长');
  }
  return { clientId, codeChallenge, codeChallengeMethod: 'S256', redirectUri, state };
}

function stringField(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== 'string' || value.length === 0) {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, `${name} 缺失`);
  }
  return value;
}

function parseDeviceMeta(body: Record<string, unknown>): DeviceMeta {
  const deviceId = stringField(body, 'deviceId');
  if (!isDeviceId(deviceId)) {
    throw new PublicError(400, PUBLIC_CODES.invalidDeviceId, 'deviceId 格式非法');
  }
  return {
    deviceId,
    hostname: stringField(body, 'hostname'),
    platform: stringField(body, 'platform'),
    cliVersion: stringField(body, 'cliVersion'),
  };
}

export class BindingService {
  constructor(
    private readonly store: Store,
    private readonly config: Config,
  ) {}

  createAuthorizationCode(params: AuthorizeParams): string {
    const code = randomToken('ac_', 32);
    this.store.insertAuthCode({
      codeHash: sha256Hex(code),
      codeChallenge: params.codeChallenge,
      redirectUri: params.redirectUri,
      state: params.state,
      expiresAt: Date.now() + AUTH_CODE_TTL_MS,
      consumedAt: null,
      createdAt: nowIso(),
    });
    return code;
  }

  exchangeToken(body: unknown): TokenResponse {
    if (!isRecord(body)) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, '请求体必须是 JSON 对象');
    }
    if (body['grant_type'] === 'refresh_token') return this.refresh(body);

    const clientId = stringField(body, 'clientId');
    if (clientId !== CLIENT_ID) {
      throw new PublicError(400, PUBLIC_CODES.invalidClient, 'clientId 必须是 agent-bridge');
    }
    const code = stringField(body, 'code');
    const verifier = stringField(body, 'codeVerifier');
    const redirectUri = stringField(body, 'redirectUri');
    const meta = parseDeviceMeta(body);

    const record = this.store.getAuthCode(sha256Hex(code));
    if (!record || record.consumedAt !== null) {
      throw new PublicError(400, PUBLIC_CODES.invalidGrant, '授权码无效或已使用');
    }
    if (record.expiresAt < Date.now()) {
      throw new PublicError(400, PUBLIC_CODES.expiredToken, '授权码已过期');
    }
    if (!safeEqual(record.redirectUri, redirectUri)) {
      throw new PublicError(400, PUBLIC_CODES.invalidGrant, 'redirectUri 与授权请求不一致');
    }
    if (!safeEqual(pkceChallenge(verifier), record.codeChallenge)) {
      throw new PublicError(400, PUBLIC_CODES.invalidGrant, 'PKCE S256 校验失败');
    }

    this.bindDevice(meta);
    const response = this.issueTokens(meta.deviceId);
    this.store.consumeAuthCode(record.codeHash);
    return response;
  }

  refresh(body: Record<string, unknown>): TokenResponse {
    const refreshToken = stringField(body, 'refresh_token');
    const meta = parseDeviceMeta(body);
    const record = this.store.findActiveToken(sha256Hex(refreshToken), 'refresh');
    if (!record || record.deviceId !== meta.deviceId) {
      throw new PublicError(401, PUBLIC_CODES.invalidGrant, 'refresh token 无效或已被撤销');
    }
    if (!this.store.getDevice(meta.deviceId)) {
      throw new PublicError(401, PUBLIC_CODES.invalidGrant, '设备不存在，请重新授权');
    }
    this.store.revokeToken(record.tokenHash);
    return this.issueTokens(meta.deviceId);
  }

  createDeviceCode(body: unknown): DeviceCodeResponse {
    if (!isRecord(body) || body['clientId'] !== CLIENT_ID) {
      throw new PublicError(400, PUBLIC_CODES.invalidClient, 'clientId 必须是 agent-bridge');
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const deviceCode = randomToken('dc_', 24);
      const userCode = this.newUserCode();
      try {
        this.store.insertDeviceCode({
          deviceCodeHash: sha256Hex(deviceCode),
          userCode,
          status: 'pending',
          expiresAt: Date.now() + DEVICE_CODE_TTL_S * 1000,
          intervalS: POLL_INTERVAL_S,
          createdAt: nowIso(),
          confirmedAt: null,
        });
        return {
          device_code: deviceCode,
          user_code: userCode,
          verification_uri: `${this.config.publicUrl}/bridge/device`,
          interval: POLL_INTERVAL_S,
          expires_in: DEVICE_CODE_TTL_S,
        };
      } catch (error) {
        if (!(error as Error).message.includes('UNIQUE constraint failed')) throw error;
      }
    }
    throw new PublicError(500, 'internal', '生成设备码失败');
  }

  pollDeviceToken(body: unknown): TokenResponse {
    if (!isRecord(body)) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, '请求体必须是 JSON 对象');
    }
    if (body['clientId'] !== CLIENT_ID) {
      throw new PublicError(400, PUBLIC_CODES.invalidClient, 'clientId 必须是 agent-bridge');
    }
    const deviceCode = stringField(body, 'device_code');
    const meta = parseDeviceMeta(body);
    const record = this.store.getDeviceCodeByHash(sha256Hex(deviceCode));
    if (!record) {
      throw new PublicError(400, PUBLIC_CODES.invalidGrant, '设备码无效');
    }
    if (record.expiresAt < Date.now()) {
      throw new PublicError(400, PUBLIC_CODES.expiredToken, '设备码已过期');
    }
    if (record.status === 'pending') {
      throw new PublicError(428, PUBLIC_CODES.authorizationPending, '等待用户在浏览器确认');
    }
    if (record.status === 'denied') {
      throw new PublicError(403, PUBLIC_CODES.accessDenied, '用户拒绝绑定');
    }
    if (record.status === 'consumed') {
      throw new PublicError(400, PUBLIC_CODES.invalidGrant, '设备码已被使用');
    }
    this.bindDevice(meta);
    const response = this.issueTokens(meta.deviceId);
    this.store.setDeviceCodeStatus(record.deviceCodeHash, 'consumed');
    return response;
  }

  confirmUserCode(userCode: string): { ok: true; userCode: string } {
    const compact = userCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const normalized =
      compact.length === 8 ? `${compact.slice(0, 4)}-${compact.slice(4)}` : compact;
    const record = this.store.confirmDeviceCodeByUserCode(normalized);
    if (!record) {
      throw new PublicError(404, PUBLIC_CODES.notFound, '验证码不存在');
    }
    if (record.expiresAt < Date.now()) {
      throw new PublicError(400, PUBLIC_CODES.expiredToken, '验证码已过期，请重新运行授权命令');
    }
    if (record.status === 'denied') {
      throw new PublicError(403, PUBLIC_CODES.accessDenied, '该验证码已被拒绝');
    }
    return { ok: true, userCode: normalized };
  }

  private newUserCode(): string {
    const chars: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const index = randomInt(0, USER_CODE_ALPHABET.length);
      chars.push(USER_CODE_ALPHABET[index] as string);
    }
    return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
  }

  private bindDevice(meta: DeviceMeta): void {
    const existing = this.store.getDevice(meta.deviceId);
    const owner = existing?.owner ?? 'local-admin';
    if (owner !== 'local-admin') {
      throw new PublicError(
        409,
        PUBLIC_CODES.deviceBoundToOtherAccount,
        '设备已绑定其他账号，请联系平台管理员处理',
      );
    }
    const now = nowIso();
    this.store.saveDevice({
      deviceId: meta.deviceId,
      owner,
      hostname: meta.hostname,
      platform: meta.platform,
      cliVersion: meta.cliVersion,
      capabilities: existing?.capabilities ?? [],
      plugins: existing?.plugins ?? [],
      capacity: existing?.capacity ?? null,
      execution: existing?.execution ?? null,
      agents: existing?.agents ?? [],
      scannedAt: existing?.scannedAt ?? null,
      boundAt: existing?.boundAt ?? now,
      lastSeenAt: now,
      lastConnectedAt: existing?.lastConnectedAt ?? null,
      lastDisconnectedAt: existing?.lastDisconnectedAt ?? null,
      helloAt: existing?.helloAt ?? null,
      online: existing?.online ?? false,
      stale: false,
    });
  }

  private issueTokens(deviceId: string): TokenResponse {
    const deviceToken = randomToken('abt_', 32);
    const refreshToken = randomToken('abr_', 32);
    const now = nowIso();
    // 重绑是控制面动作：旧令牌立即失效，避免多份长期凭据。
    this.store.revokeTokensForDevice(deviceId);
    this.store.insertToken({
      tokenHash: sha256Hex(deviceToken),
      deviceId,
      kind: 'device',
      createdAt: now,
      revokedAt: null,
    });
    this.store.insertToken({
      tokenHash: sha256Hex(refreshToken),
      deviceId,
      kind: 'refresh',
      createdAt: now,
      revokedAt: null,
    });
    return { device_token: deviceToken, device_id: deviceId, refresh_token: refreshToken };
  }
}

export function randomRequestId(): string {
  return randomId('req_', 8);
}
