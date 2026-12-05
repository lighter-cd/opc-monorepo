#!/usr/bin/env node
/**
 * 维护工具自身回滚演练。
 *
 * 1. 用当前 dist 构建两个固定版本（0.1.0 / 0.0.9）；
 * 2. 分别解压到独立 vendor 目录；
 * 3. 验证两个版本都能 `--version --json`；
 * 4. 用 0.1.0 安装一个最小能力包；
 * 5. 把 maintainer_dir 切到 0.0.9，再读取同一份 installed.json。
 *
 * 用法：
 *   node scripts/rollback-drill.mjs [--keep]
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const keep = process.argv.includes('--keep');

function runJson(executable, args) {
  const stdout = execFileSync(executable, args, { encoding: 'utf8', windowsHide: true });
  return JSON.parse(stdout);
}

async function main() {
  if (!existsSync(join(ROOT, 'dist', 'core', 'pack.js'))) {
    throw new Error('缺少 dist；请先运行 npm run build');
  }
  const { extractTarball } = await import(
    pathToFileURL(join(ROOT, 'dist', 'core', 'pack.js')).href
  );
  const root = await mkdtemp(join(tmpdir(), 'opc-maintenance-rollback-'));
  try {
    const versions = ['0.1.0', '0.0.9'];
    const vendor = join(root, 'vendor');
    const artifacts = join(root, 'artifacts');

    for (const version of versions) {
      const out = join(artifacts, version);
      execFileSync(
        process.execPath,
        [join(ROOT, 'scripts', 'package-release.mjs'), '--out', out, '--version', version, '--ref', 'dev'],
        { stdio: 'inherit', windowsHide: true },
      );
      const release = JSON.parse(await readFile(join(out, 'release.json'), 'utf8'));
      const dir = join(vendor, version);
      await mkdir(dir, { recursive: true });
      await extractTarball(join(out, release.tarball), dir, { requireManifest: false });
      const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
      if (pkg.version !== version) {
        throw new Error(`发布包版本不一致：${pkg.version} != ${version}`);
      }
      const handshake = runJson(process.execPath, [
        join(dir, 'dist', 'cli', 'opc-maintain.js'),
        '--version',
        '--json',
      ]);
      const reported = handshake.result?.version;
      if (reported !== version) {
        throw new Error(`版本握手不一致：${reported} != ${version}`);
      }
      if (!handshake.result?.contractVersions?.includes(1)) {
        throw new Error(`版本 ${version} 不支持 contract v1`);
      }
      process.stdout.write(`✓ 维护工具 ${version} 可独立启动\n`);
    }

    const packDir = join(root, 'pack');
    await mkdir(packDir, { recursive: true });
    await writeFile(
      join(packDir, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 2,
        pack: {
          id: 'rollback-drill-pack',
          version: '0.0.0',
          ref: 'dev',
          commit: 'dev',
          minNode: '24',
        },
        capabilities: [],
      }),
    );

    const projectDir = join(root, 'project');
    await mkdir(projectDir, { recursive: true });
    const installed = runJson(process.execPath, [
      join(vendor, '0.1.0', 'dist', 'cli', 'opc-maintain.js'),
      'install',
      '--pack',
      packDir,
      '--ref',
      'dev',
      '--scope',
      'project',
      '--project',
      projectDir,
      '--targets',
      'none',
      '--json',
    ]);
    if (!installed.ok) throw new Error('安装演练失败');
    process.stdout.write('✓ 使用 0.1.0 完成安装\n');

    const statusBefore = runJson(process.execPath, [
      join(vendor, '0.1.0', 'dist', 'cli', 'opc-maintain.js'),
      'status',
      '--json',
      '--scope',
      'project',
      '--project',
      projectDir,
    ]);
    const statusAfter = runJson(process.execPath, [
      join(vendor, '0.0.9', 'dist', 'cli', 'opc-maintain.js'),
      'status',
      '--json',
      '--scope',
      'project',
      '--project',
      projectDir,
    ]);
    const beforeDir = statusBefore.result?.installed?.releaseDir;
    const afterDir = statusAfter.result?.installed?.releaseDir;
    if (!beforeDir || beforeDir !== afterDir) {
      throw new Error(`回滚后状态不一致：${beforeDir} != ${afterDir}`);
    }
    process.stdout.write('✓ 切换到 0.0.9 后仍读取同一份安装状态\n');

    const forget = runJson(process.execPath, [
      join(vendor, '0.0.9', 'dist', 'cli', 'opc-maintain.js'),
      'forget',
      '--path',
      projectDir,
      '--json',
    ]);
    if (!forget.ok || forget.result?.apply !== false) {
      throw new Error('回滚版本 forget dry-run 失败');
    }
    process.stdout.write('✓ 回滚版本可执行 forget dry-run\n');

    process.stdout.write(`\nPASS 维护工具回滚演练（vendor: ${vendor}）\n`);
  } finally {
    if (keep) {
      process.stdout.write(`保留演练目录：${root}\n`);
    } else {
      await rm(root, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  process.stderr.write(`rollback-drill 失败：${error.message}\n`);
  process.exitCode = 1;
});
