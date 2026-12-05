#!/usr/bin/env node
/** 生成能力包 manifest v2：写入 ref / commit / 入口 sha256 与 skill 目录哈希。 */
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const version = process.env.OPC_RELEASE_VERSION || pkg.version;

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function sha256Directory(root) {
  const base = realpathSync(root);
  const entries = [];
  const walk = (dir, prefix) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const relativePath = prefix ? `${prefix}/${name}` : name;
      const info = statSync(full);
      if (info.isSymbolicLink()) {
        const target = realpathSync(full);
        const rel = relative(base, target);
        if (rel !== '' && (rel.startsWith('..') || isAbsolute(rel))) {
          throw new Error(`skill 目录包含指向目录外的符号链接：${full}`);
        }
        const targetInfo = statSync(target);
        if (targetInfo.isDirectory()) {
          walk(target, relativePath);
        } else if (targetInfo.isFile()) {
          entries.push({ path: relativePath, hash: sha256File(target) });
        }
        continue;
      }
      if (info.isDirectory()) {
        walk(full, relativePath);
      } else if (info.isFile()) {
        entries.push({ path: relativePath, hash: sha256File(full) });
      }
    }
  };
  walk(base, '');
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const text = entries.map((entry) => `${entry.path}\0${entry.hash}\n`).join('');
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const targets = [
  'claude-code',
  'codex',
  'opencode',
  'deepseek-harness',
  'codebuddy',
];

const capabilities = [
  {
    id: 'project-scan',
    kind: 'cli',
    version,
    entry: 'dist/cli/project-scan.js',
    targets: ['cli'],
  },
  {
    id: 'opc-projects',
    kind: 'mcp',
    version,
    entry: 'dist/mcp/server.js',
    targets,
    tools: ['scan_projects', 'capability_status'],
  },
  {
    id: 'project-discovery',
    kind: 'skill',
    version,
    path: 'skills/project-discovery',
    targets,
  },
];

for (const capability of capabilities) {
  if (capability.sha256 !== undefined) continue;
  if (capability.entry) {
    capability.sha256 = sha256File(join(ROOT, capability.entry));
  } else if (capability.path) {
    capability.sha256 = sha256Directory(join(ROOT, capability.path));
  }
}

const manifest = {
  schemaVersion: 2,
  pack: {
    id: 'opc-capabilities',
    version,
    ref: process.env.OPC_RELEASE_REF || 'dev',
    commit: process.env.OPC_MANIFEST_COMMIT || 'dev',
    minNode: '24',
  },
  capabilities,
};

writeFileSync(join(ROOT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
  `manifest updated: pack=${manifest.pack.id} version=${version} ref=${manifest.pack.ref} commit=${manifest.pack.commit}`,
);
