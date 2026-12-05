import { describe, expect, it } from 'vitest';
import { probeVersion } from '../src/adapters/agent-adapters.js';

/**
 * 版本探测只从 stdout 抓 `x.y.z`。
 * 真实工具常带 `v` 前缀（opencode 输出 "opencode v2.3.2"），
 * 早期正则在数字前要求 \b，导致 `v2.3.2` 完全匹配不到、版本显示为空。
 */
function run(stdout: string): Promise<string | undefined> {
  return probeVersion(process.execPath, [
    '-e',
    `process.stdout.write(${JSON.stringify(stdout)})`,
  ]).then((r) => r.version);
}

describe('probeVersion', () => {
  it('解析带 v 前缀的版本号（opencode -v）', async () => {
    await expect(run('opencode v2.3.2\n')).resolves.toBe('2.3.2');
  });

  it('解析行首 v 前缀与预发布后缀', async () => {
    await expect(run('v1.0.70-beta.1\n')).resolves.toBe('1.0.70-beta.1');
  });

  it('保留无前缀版本号的解析', async () => {
    await expect(run('grok 1.0.70 (abcdef)\n')).resolves.toBe('1.0.70');
  });

  it('不匹配嵌在单词中间的版本号', async () => {
    await expect(run('rev2.3.2\n')).resolves.toBeUndefined();
  });
});
