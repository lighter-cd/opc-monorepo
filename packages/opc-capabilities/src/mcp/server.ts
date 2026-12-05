#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { handleRequest, type JsonRpcRequest } from './handler.js';

function send(response: unknown): void {
  process.stdout.write(`${JSON.stringify(response)}\n`);
}

const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });
let pending: Promise<void> = Promise.resolve();
reader.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  pending = pending.then(async () => {
    let request: JsonRpcRequest;
    try {
      request = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    try {
      const response = await handleRequest(request);
      if (response) send(response);
    } catch (error) {
      process.stderr.write(`[opc-projects-mcp] ${(error as Error).message}\n`);
      send({
        jsonrpc: '2.0',
        id: request.id ?? null,
        error: { code: -32603, message: (error as Error).message },
      });
    }
  });
});
reader.on('close', () => {
  void pending.finally(() => process.exit(0));
});
