#!/usr/bin/env node
/**
 * 在当前包目录执行 npm pack，产物统一放到仓库根目录 dist/。
 *
 * 用法（在包目录内）：
 *   node ../../scripts/pack-to-dist.mjs
 */
import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const destination = resolve(repoRoot, 'dist');
mkdirSync(destination, { recursive: true });

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const result = spawnSync(
  npm,
  ['pack', '--ignore-scripts', '--pack-destination', destination],
  { cwd: process.cwd(), stdio: 'inherit' },
);

process.exit(result.status ?? 1);
