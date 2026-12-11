import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKILLS = join(ROOT, 'skills');

async function skillDirs(locale: string): Promise<string[]> {
  const entries = await readdir(join(SKILLS, locale), { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

function frontmatterName(text: string): string | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const name = match?.[1]?.match(/^name:\s*(.+)$/m)?.[1]?.trim();
  return name?.replace(/^['"]|['"]$/g, '');
}

describe('imported skills', () => {
  it('has matching frontmatter names and no GPL SPDX headers', async () => {
    for (const locale of ['zh-cn', 'en']) {
      for (const id of await skillDirs(locale)) {
        const text = await readFile(join(SKILLS, locale, id, 'SKILL.md'), 'utf8');
        expect(frontmatterName(text), `${locale}/${id}`).toBe(id);
        expect(text).not.toContain('GPL-2.0-only');
      }
    }
  });

  it('has the imported Unity skills and license notice', async () => {
    for (const id of [
      'unity-csharp-scripting',
      'unity-input-system',
      'unity-physics',
      'unity-animation',
      'unity-scriptableobjects',
      'unity-tilemap-2d',
      'unity-navmesh',
      'unity-build-pipeline',
      'unity-build-size',
    ]) {
      const text = await readFile(join(SKILLS, 'unity', id, 'SKILL.md'), 'utf8');
      expect(frontmatterName(text)).toBe(id);
    }
    expect(await readFile(join(SKILLS, 'unity', 'NOTICE'), 'utf8')).toContain('Apache');
  });

  it('has the imported C low-level skills and MIT license', async () => {
    for (const id of [
      'cmake',
      'static-analysis',
      'sanitizers',
      'valgrind',
      'custom-allocators',
      'memory-safe-c-cpp',
      'gdb',
    ]) {
      const text = await readFile(join(SKILLS, 'c', id, 'SKILL.md'), 'utf8');
      expect(frontmatterName(text)).toBe(id);
    }
    expect(await readFile(join(SKILLS, 'c', 'LICENSE-MIT'), 'utf8')).toContain(
      'MIT License',
    );
  });

  it('has the official PixiJS skill', async () => {
    const text = await readFile(join(SKILLS, 'pixijs', 'SKILL.md'), 'utf8');
    expect(frontmatterName(text)).toBe('pixijs');
    expect(text).toContain('PixiJS');
  });

  it('has the imported MCP builder skill and Apache license', async () => {
    const text = await readFile(join(SKILLS, 'mcp-builder', 'SKILL.md'), 'utf8');
    expect(frontmatterName(text)).toBe('mcp-builder');
    expect(text).toContain('MCP');
    expect(await readFile(join(SKILLS, 'mcp-builder', 'LICENSE.txt'), 'utf8')).toContain(
      'Apache License',
    );
  });

  it('has both locales for the profile skills', async () => {
    const ids = [
      'hard-constraints',
      'lnmp-docker',
      'lnmp-unittest',
      'thinkphp-8',
      'slimframework-4',
      'backend-apitest',
      'backend-pagetest',
      'playwright-e2e',
      'cronbackup-docker',
      'wx-native-builder',
      'pixijs-game',
      'pixijs-minigame-adapter',
      'pixijs-wechat-minigame',
      'pixijs-douyin-minigame',
      'unity3d',
      'typescript-node',
      'agent-web-app',
      'claude-agent-sdk',
      'agent-security',
      'llm-gateway',
      'rag-pipeline',
      'c-sdl3-engine',
      'c-sdl3-docker',
      'c-sdl3-gpu',
      'c-shader-pipeline',
      'c-engine-testing',
    ];
    for (const id of ids) {
      expect(await skillDirs('zh-cn')).toContain(id);
      expect(await skillDirs('en')).toContain(id);
    }
  });
});
