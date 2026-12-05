/** 面向客户端的受控错误：JSON 顶层固定带 `code`。 */
export class PublicError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message?: string, details?: Record<string, unknown>) {
    super(message ?? code);
    this.name = 'PublicError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** 便于断言：所有公开错误码在这里集中，UI 侧也有一份中文映射。 */
export const PUBLIC_CODES = {
  invalidDeviceId: 'invalid_device_id',
  invalidRequest: 'invalid_request',
  invalidClient: 'invalid_client',
  invalidGrant: 'invalid_grant',
  accessDenied: 'access_denied',
  expiredToken: 'expired_token',
  authorizationPending: 'authorization_pending',
  deviceBoundToOtherAccount: 'device_bound_to_other_account',
  deviceIdentityAmbiguous: 'device_identity_ambiguous',
  unauthorized: 'unauthorized',
  notFound: 'not_found',
  deviceOffline: 'device_offline',
  capabilityMissing: 'capability_missing',
  sessionNotContinuable: 'session_not_continuable',
  conflict: 'conflict',
  payloadTooLarge: 'payload_too_large',
} as const;
