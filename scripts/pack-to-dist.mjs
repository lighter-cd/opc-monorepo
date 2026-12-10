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
const npmArgs = ['pack', '--ignore-scripts', '--pack-destination', destination];
const options = { cwd: process.cwd(), stdio: 'inherit' };

// Windows 上 .cmd 不能直接 spawn；经 cmd.exe /c 执行完整命令行（参数逐个加引号）。
const quoteWin = (value) => `"${value.replace(/"/g, '""')}"`;
const result =
  process.platform === 'win32'
    ? spawnSync(
        process.env.ComSpec ?? 'cmd.exe',
        ['/d', '/s', '/c', [npm, ...npmArgs].map(quoteWin).join(' ')],
        options,
      )
    : spawnSync(npm, npmArgs, options);

process.exit(result.status ?? 1);
