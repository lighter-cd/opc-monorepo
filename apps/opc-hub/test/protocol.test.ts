import { describe, expect, it } from 'vitest';
import {
  asHello,
  isDeviceId,
  parseUpstream,
  validateHello,
} from '../src/protocol/guards.js';
import { newDeviceId } from './helpers/app.js';

const deviceId = newDeviceId('f');

function hello(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'hello',
    protocolVersion: 1,
    deviceId,
    cliVersion: '1.0.0',
    platform: 'linux',
    hostname: 'host',
    capabilities: ['diff', 'capacity'],
    ...overrides,
  };
}

describe('protocol guards', () => {
  it('validates device ids', () => {
    expect(isDeviceId(deviceId)).toBe(true);
    expect(isDeviceId('bd_001122334455')).toBe(true);
    expect(isDeviceId('bd_xyz')).toBe(false);
    expect(isDeviceId('bd_' + 'A'.repeat(32))).toBe(false);
  });

  it('accepts a matching hello and rejects mismatches', () => {
    expect(validateHello(hello(), deviceId).ok).toBe(true);
    expect(validateHello(hello(), newDeviceId('0')).code).toBe('invalid_device_id');
    expect(validateHello(hello({ protocolVersion: 2 }), deviceId).code).toBe(
      'protocol_incompatible',
    );
    expect(validateHello(hello({ hostname: '' }), deviceId).code).toBe('malformed_hello');
    expect(validateHello({ type: 'agent_list' }, deviceId).code).toBe('malformed_hello');
  });

  it('normalizes a hello without inventing optional fields', () => {
    const normalized = asHello(hello({ capabilities: undefined, capacity: undefined }));
    expect(normalized.capabilities).toBeUndefined();
    expect(normalized.capacity).toBeUndefined();
  });

  it('accepts unknown upstream types without throwing', () => {
    expect(parseUpstream({ type: 'future_event', extra: 1 })?.type).toBe('future_event');
    expect(parseUpstream({ type: '' })).toBeNull();
    expect(parseUpstream('nope')).toBeNull();
    expect(parseUpstream({ noType: true })).toBeNull();
  });
});
