import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  OPC_FORGET_SCOPES,
  OPC_MAINTENANCE_EXTENSION,
  OPC_MAINTENANCE_METHODS,
  OPC_MAINTENANCE_SCOPES,
  OPC_MAINTENANCE_VERSION,
} from '../src/core/maintenance-contract.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

describe('opc maintenance contract', () => {
  it('stays aligned with the machine-readable catalog', async () => {
    const catalog = JSON.parse(
      await readFile(join(ROOT, 'contracts', 'opc-maintenance-v1.json'), 'utf8'),
    ) as {
      extension: string;
      version: number;
      methods: Record<string, { scope?: string; scopes?: Record<string, string> }>;
    };

    expect(catalog.extension).toBe(OPC_MAINTENANCE_EXTENSION);
    expect(catalog.version).toBe(OPC_MAINTENANCE_VERSION);
    expect(Object.keys(catalog.methods).sort()).toEqual([...OPC_MAINTENANCE_METHODS].sort());

    for (const method of OPC_MAINTENANCE_METHODS) {
      const entry = catalog.methods[method];
      if (method === 'projects.forget') {
        expect(entry?.scopes).toEqual(OPC_FORGET_SCOPES);
      } else {
        expect(entry?.scope).toBe(OPC_MAINTENANCE_SCOPES[method]);
      }
    }
  });
});
