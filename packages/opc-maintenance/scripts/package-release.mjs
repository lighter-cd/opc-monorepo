#!/usr/bin/env node
/**
 * 生成 opc-maintenance 发布制品。
 *
 * 用法：
 *   node scripts/package-release.mjs [--out artifacts] [--version 0.1.0] [--ref v0.1.0] [--commit <sha>]
 *
 * 产物：
 *   artifacts/opc-maintenance-<version>-<short>.tar.gz
 *   artifacts/SHA256SUMS
 *   artifacts/release.json
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function argValue(args, name, fallback) {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} 需要参数`);
  return value;
}

function hasFlag(args, name) {
  return args.includes(name);
}

function usage() {
  process.stderr.write(`package-release

用法：
  node scripts/package-release.mjs [--out <dir>] [--version <ver>] [--ref <ref>] [--commit <sha>]

选项：
  --out      输出目录，默认 ./artifacts
  --version  覆盖 package.json 版本
  --ref      发布 ref，默认 dev
  --commit   40 位 commit，默认 git HEAD
  --help     显示帮助
`);
}

function sha256File(path) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'dev';
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (hasFlag(args, '--help') || hasFlag(args, '-h')) {
    usage();
    return;
  }
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  const version = argValue(args, '--version', pkg.version);
  const commit = argValue(args, '--commit', gitCommit());
  const ref = argValue(args, '--ref', commit === 'dev' ? 'dev' : commit);
  const outDir = resolve(argValue(args, '--out', join(ROOT, 'artifacts')));
  if (commit !== 'dev' && !/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error('--commit 必须是 40 位小写十六进制');
  }
  if (!existsSync(join(ROOT, 'dist', 'cli', 'opc-maintain.js'))) {
    throw new Error('缺少 dist/cli/opc-maintain.js；请先运行 npm run build');
  }

  const short = commit === 'dev' ? 'dev' : commit.slice(0, 12);
  const payloadName = `opc-maintenance-${version}-${short}`;
  const tarballName = `${payloadName}.tar.gz`;
  await mkdir(outDir, { recursive: true });
  const stageRoot = await mkdtemp(join(tmpdir(), 'opc-maintenance-release-'));
  try {
    const payload = join(stageRoot, payloadName);
    await mkdir(payload, { recursive: true });
    for (const entry of ['package.json', 'README.md', 'AGENTS.md', 'dist', 'docs', 'contracts']) {
      await cp(join(ROOT, entry), join(payload, entry), { recursive: true });
    }
    const stagedPackage = JSON.parse(await readFile(join(payload, 'package.json'), 'utf8'));
    stagedPackage.version = version;
    await writeFile(
      join(payload, 'package.json'),
      `${JSON.stringify(stagedPackage, null, 2)}\n`,
      'utf8',
    );
    const tarball = join(outDir, tarballName);
    execFileSync('tar', ['-czf', tarball, '-C', stageRoot, payloadName], {
      stdio: 'inherit',
    });
    const sha256 = await sha256File(tarball);
    await writeFile(join(outDir, 'SHA256SUMS'), `${sha256}  ${tarballName}\n`, 'utf8');
    const release = {
      name: pkg.name,
      version,
      ref,
      commit,
      minNode: '24',
      tarball: tarballName,
      sha256,
      builtAt: new Date().toISOString(),
    };
    await writeFile(join(outDir, 'release.json'), `${JSON.stringify(release, null, 2)}\n`, 'utf8');
    process.stdout.write(`${tarball}\n`);
    process.stdout.write(`${sha256}  ${tarballName}\n`);
    process.stdout.write(`${join(outDir, 'release.json')}\n`);
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`package-release 失败：${error.message}\n`);
  process.exitCode = 1;
});
