import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isWithinRoots, sha256Directory } from '../src/util/fs.js';

const roots: string[] = [];

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'opc-fs-test-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('path containment', () => {
  it('accepts a root and its descendants but not sibling prefixes', () => {
    expect(isWithinRoots('/a', ['/a'])).toBe(true);
    expect(isWithinRoots('/a/b', ['/a'])).toBe(true);
    expect(isWithinRoots('/a/b/c', ['/x', '/a'])).toBe(true);
    expect(isWithinRoots('/ab', ['/a'])).toBe(false);
    expect(isWithinRoots('/a/../ab', ['/a'])).toBe(false);
  });
});

describe('skill directory hash', () => {
  it('is stable and changes with content', async () => {
    const root = await makeRoot();
    const skill = join(root, 'skill');
    await mkdir(skill, { recursive: true });
    await writeFile(join(skill, 'SKILL.md'), '# one\n');
    const first = await sha256Directory(skill);
    const second = await sha256Directory(skill);
    expect(second).toBe(first);

    await writeFile(join(skill, 'SKILL.md'), '# two\n');
    expect(await sha256Directory(skill)).not.toBe(first);
  });

  it('rejects a symlink that points outside the skill directory', async () => {
    const root = await makeRoot();
    const skill = join(root, 'skill');
    const outside = join(root, 'outside.txt');
    await mkdir(skill, { recursive: true });
    await writeFile(join(skill, 'SKILL.md'), '# skill\n');
    await writeFile(outside, 'outside\n');
    try {
      await symlink(outside, join(skill, 'escape'));
    } catch {
      return; // Windows 无权限创建符号链接时跳过
    }
    await expect(sha256Directory(skill)).rejects.toThrow(/符号链接/);
  });
});
