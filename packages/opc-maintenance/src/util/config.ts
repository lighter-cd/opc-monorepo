import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { mkdir } from 'node:fs/promises';

/** 保守的 JSONC：去注释与尾逗号，仅用于读取配置；写回仍是标准 JSON。 */
export function parseJsonc(text: string): unknown {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  out = out.replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(out) as unknown;
}

export async function readJsonOrJsonc<T>(path: string): Promise<T | null> {
  try {
    const text = await readFile(path, 'utf8');
    if (path.endsWith('.jsonc')) return parseJsonc(text) as T;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}

export async function writeTextAtomic(path: string, value: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}`;
  await writeFile(tmp, value, 'utf8');
  await rename(tmp, path);
}

/** 在 TOML 中 upsert 一个 section，保留其他段落。 */
export function upsertTomlSection(
  content: string,
  section: string,
  entries: Record<string, string | string[]>,
): string {
  const header = `[${section}]`;
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === header);
  const rendered = [header];
  for (const [key, value] of Object.entries(entries)) {
    if (Array.isArray(value)) {
      rendered.push(`${key} = [${value.map((item) => JSON.stringify(item)).join(', ')}]`);
    } else {
      rendered.push(`${key} = ${JSON.stringify(value)}`);
    }
  }
  if (start < 0) {
    const prefix = content.trimEnd();
    return `${prefix}${prefix ? '\n\n' : ''}${rendered.join('\n')}\n`;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i] ?? '')) {
      end = i;
      break;
    }
  }
  const next = [...lines.slice(0, start), ...rendered, '', ...lines.slice(end)];
  return `${next.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}
