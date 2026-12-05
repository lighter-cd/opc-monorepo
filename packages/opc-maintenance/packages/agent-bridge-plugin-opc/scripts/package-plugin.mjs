#!/usr/bin/env node
/** 生成 agent-bridge 插件 npm tarball。 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function sha256File(path) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

async function main() {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  if (!existsSync(join(ROOT, 'dist', 'plugin.js'))) {
    throw new Error('缺少 dist/plugin.js；请先运行 npm run build');
  }
  const outDir = resolve(process.argv.find((arg) => arg.startsWith('--out='))?.slice(6) ?? join(ROOT, 'artifacts'));
  const payloadName = `${pkg.name.replace(/^@/, '').replace('/', '-')}-${pkg.version}`;
  const tarballName = `${payloadName}.tgz`;
  await mkdir(outDir, { recursive: true });
  const stageRoot = await mkdtemp(join(tmpdir(), 'opc-plugin-release-'));
  try {
    const payload = join(stageRoot, 'package');
    await mkdir(payload, { recursive: true });
    for (const entry of ['package.json', 'README.md', 'dist']) {
      await cp(join(ROOT, entry), join(payload, entry), { recursive: true });
    }
    const tarball = join(outDir, tarballName);
    execFileSync('tar', ['-czf', tarball, '-C', stageRoot, 'package'], { stdio: 'inherit' });
    const sha256 = await sha256File(tarball);
    await writeFile(join(outDir, 'SHA256SUMS'), `${sha256}  ${tarballName}\n`, 'utf8');
    await writeFile(
      join(outDir, 'release.json'),
      `${JSON.stringify(
        {
          name: pkg.name,
          version: pkg.version,
          agentBridge: pkg.agentBridge,
          tarball: tarballName,
          sha256,
          builtAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    process.stdout.write(`${tarball}\n${sha256}  ${tarballName}\n`);
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`package-plugin 失败：${error.message}\n`);
  process.exitCode = 1;
});
