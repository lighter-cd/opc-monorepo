import { cp, mkdir, readFile, readdir, rename, rm, stat, symlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { backupFile, exists, expandHome, isDirectory, readJson, writeJsonAtomic } from '../../util/fs.js';
import { readJsonOrJsonc, upsertTomlSection, writeTextAtomic } from '../../util/config.js';

export interface SkillInstallResult {
  ok: boolean;
  path?: string;
  mode?: 'copy' | 'symlink';
  error?: string;
}

export interface McpInstallResult {
  ok: boolean;
  path?: string;
  error?: string;
  manual?: string;
}

export interface McpEntry {
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface AssistantInstallOptions {
  scope: 'global' | 'project';
  projectDir: string;
}

export interface AssistantAdapter {
  id: string;
  display: string;
  detect(home: string): Promise<boolean>;
  installSkill(
    home: string,
    skillName: string,
    sourceDir: string,
    options: AssistantInstallOptions,
  ): Promise<SkillInstallResult>;
  installMcp(
    home: string,
    entry: McpEntry,
    options: AssistantInstallOptions,
  ): Promise<McpInstallResult>;
}

async function backupAndRemove(target: string, backupDir = dirname(target)): Promise<string | null> {
  if (!(await exists(target))) return null;
  await mkdir(backupDir, { recursive: true });
  const backup = join(
    backupDir,
    `${basename(target)}.bak.${new Date().toISOString().replace(/[:.]/g, '-')}`,
  );
  await rename(target, backup);
  return backup;
}

function unsupportedProjectSkill(display: string, path: string): SkillInstallResult {
  return { ok: false, path, error: `${display} 暂不支持项目级安装` };
}

function unsupportedProjectMcp(
  display: string,
  path: string,
  manual?: string,
): McpInstallResult {
  return {
    ok: false,
    path,
    error: `${display} 暂不支持项目级安装`,
    ...(manual ? { manual } : {}),
  };
}

async function writeLowerCaseAlias(target: string): Promise<void> {
  const source = join(target, 'SKILL.md');
  if (!(await exists(source))) return;
  const content = await readFile(source, 'utf8');
  await writeTextAtomic(join(target, 'skill.md'), content);
}

/**
 * 目标目录本身是真实目录，文件逐个软链到 release。
 * 这样既保持 release 不可变，又能在目标目录内写 skill.md 别名。
 */
async function mirrorSkillDir(
  sourceDir: string,
  target: string,
  lowerCaseAlias: boolean,
): Promise<void> {
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    const source = join(sourceDir, entry.name);
    const info = await stat(source);
    await symlink(source, join(target, entry.name), info.isDirectory() ? 'dir' : 'file');
  }
  if (lowerCaseAlias && !(await exists(join(target, 'skill.md')))) {
    if (await exists(join(sourceDir, 'SKILL.md'))) {
      await symlink('SKILL.md', join(target, 'skill.md'));
    }
  }
}

async function installSkillDir(
  home: string,
  skillRoot: string,
  skillName: string,
  sourceDir: string,
  options: { mirrorSymlink?: boolean; lowerCaseAlias?: boolean } = {},
): Promise<SkillInstallResult> {
  const target = join(skillRoot, skillName);
  try {
    await mkdir(skillRoot, { recursive: true });
    // 备份放在隐藏目录，避免被助手当成新的 skill 发现。
    const backup = await backupAndRemove(target, join(skillRoot, '.opc-backups'));
    try {
      let mode: 'copy' | 'symlink' = 'copy';
      if (options.mirrorSymlink) {
        try {
          await mirrorSkillDir(sourceDir, target, Boolean(options.lowerCaseAlias));
          mode = 'symlink';
        } catch {
          await rm(target, { recursive: true, force: true });
          await cp(sourceDir, target, { recursive: true });
          if (options.lowerCaseAlias) await writeLowerCaseAlias(target);
        }
      } else {
        try {
          await symlink(sourceDir, target, 'dir');
          mode = 'symlink';
        } catch {
          await cp(sourceDir, target, { recursive: true });
        }
      }
      return { ok: true, path: target, mode };
    } catch (error) {
      if (backup) {
        try {
          await rm(target, { recursive: true, force: true });
          await rename(backup, target);
        } catch {
          /* ignore restore failure */
        }
      }
      return { ok: false, path: target, error: (error as Error).message };
    }
  } catch (error) {
    return { ok: false, path: target, error: (error as Error).message };
  }
}

async function installJsonMcp(
  configPath: string,
  key: string,
  name: string,
  value: Record<string, unknown>,
  mode: 'json' | 'jsonc-create' = 'json',
): Promise<McpInstallResult> {
  try {
    await mkdir(dirname(configPath), { recursive: true });
    let current: Record<string, unknown> = {};
    if (await exists(configPath)) {
      const parsed = await readJsonOrJsonc<Record<string, unknown>>(configPath);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
          ok: false,
          path: configPath,
          error: '配置文件不是有效 JSON 对象，未修改',
          manual: JSON.stringify({ [key]: { [name]: value } }, null, 2),
        };
      }
      current = parsed;
    }
    const backup = await backupFile(configPath);
    void backup;
    const section = current[key];
    if (section !== undefined && (typeof section !== 'object' || section === null || Array.isArray(section))) {
      return {
        ok: false,
        path: configPath,
        error: `${key} 不是对象，未修改`,
        manual: JSON.stringify({ [key]: { [name]: value } }, null, 2),
      };
    }
    current[key] = { ...(section as Record<string, unknown> | undefined), [name]: value };
    if (mode === 'jsonc-create') {
      await writeJsonAtomic(configPath.replace(/\.jsonc$/, '.json'), current);
      return { ok: true, path: configPath.replace(/\.jsonc$/, '.json') };
    }
    await writeJsonAtomic(configPath, current);
    return { ok: true, path: configPath };
  } catch (error) {
    return {
      ok: false,
      path: configPath,
      error: (error as Error).message,
      manual: JSON.stringify({ [key]: { [name]: value } }, null, 2),
    };
  }
}

function stdioMcpEntry(entry: McpEntry): Record<string, unknown> {
  return { type: 'stdio', command: entry.command, args: entry.args };
}

/* ------------------------ DeepSeek Harness helpers ------------------------ */

const DSH_MCP_START = '# >>> opc-capabilities:mcp-opc-projects';
const DSH_MCP_END = '# <<< opc-capabilities:mcp-opc-projects';

function dshHome(home: string): string {
  const configured = process.env['DSH_HOME'];
  return configured ? resolve(expandHome(configured, home)) : join(home, '.dsh');
}

/** JSON 字符串是合法的 YAML double-quoted scalar，Windows 路径也会被正确转义。 */
function yamlString(value: string): string {
  return JSON.stringify(value);
}

function dshMcpBlock(entry: McpEntry): string {
  return [
    DSH_MCP_START,
    '- insert:',
    `    - id: mcp-${entry.name}`,
    "      name: '@deepseek-ai/dsh-mcp-client'",
    '      config:',
    `        serverName: ${entry.name}`,
    '        transport: stdio',
    `        command: ${yamlString(entry.command)}`,
    `        args: [${entry.args.map(yamlString).join(', ')}]`,
    DSH_MCP_END,
  ].join('\n') + '\n';
}

/**
 * dsh 的 MCP 配置在 cordis.patch.yml 的 Loader patch 里，不是 mcpServers JSON。
 * 用标记块做幂等 upsert；无法安全判断原文件结构时只返回手动片段。
 */
async function installDshMcp(configPath: string, entry: McpEntry): Promise<McpInstallResult> {
  const block = dshMcpBlock(entry);
  try {
    await mkdir(dirname(configPath), { recursive: true });
    const existing = ((await exists(configPath)) ? await readFile(configPath, 'utf8') : '').replace(
      /^\uFEFF/,
      '',
    );
    const start = existing.indexOf(DSH_MCP_START);
    const end = existing.indexOf(DSH_MCP_END);
    let next: string;

    if (start >= 0 || end >= 0) {
      if (start < 0 || end < 0 || end < start) {
        return {
          ok: false,
          path: configPath,
          error: 'DSH patch 中的 opc-capabilities 标记不完整，未修改',
          manual: block,
        };
      }
      const suffix = existing.slice(end + DSH_MCP_END.length).replace(/^\r?\n+/, '\n');
      next = `${existing.slice(0, start)}${block}${suffix}`;
    } else {
      const trimmed = existing.trim();
      const onlyComments = existing
        .split(/\r?\n/)
        .every((line) => line.trim() === '' || line.trim().startsWith('#'));

      if (existing.includes('\t') || existing.includes('---')) {
        return {
          ok: false,
          path: configPath,
          error: 'DSH patch 含制表符或多文档标记，未修改',
          manual: block,
        };
      }
      if (trimmed === '[]') {
        next = block;
      } else if (onlyComments) {
        next = `${existing}${existing && !existing.endsWith('\n') ? '\n' : ''}${block}`;
      } else if (trimmed.startsWith('[')) {
        return {
          ok: false,
          path: configPath,
          error: 'DSH patch 是 flow 序列，未修改',
          manual: block,
        };
      } else if (!/^\s*-/m.test(existing)) {
        return {
          ok: false,
          path: configPath,
          error: 'DSH patch 不是 YAML 序列，未修改',
          manual: block,
        };
      } else if (existing.includes(`id: mcp-${entry.name}`)) {
        return {
          ok: false,
          path: configPath,
          error: `DSH patch 已存在手工配置 mcp-${entry.name}，未修改`,
          manual: block,
        };
      } else {
        next = `${existing}${existing.endsWith('\n') ? '' : '\n'}${block}`;
      }
    }

    await backupFile(configPath);
    await writeTextAtomic(configPath, next);
    return { ok: true, path: configPath };
  } catch (error) {
    return {
      ok: false,
      path: configPath,
      error: (error as Error).message,
      manual: block,
    };
  }
}

/* --------------------------------- Claude --------------------------------- */

export const claudeAdapter: AssistantAdapter = {
  id: 'claude-code',
  display: 'Claude Code',
  async detect(home) {
    return (await exists(join(home, '.claude'))) || (await exists(join(home, '.claude.json')));
  },
  installSkill(home, skillName, sourceDir, options) {
    if (options.scope === 'project') {
      return Promise.resolve(
        unsupportedProjectSkill('Claude Code', join(options.projectDir, '.claude', 'skills', skillName)),
      );
    }
    return installSkillDir(home, join(home, '.claude', 'skills'), skillName, sourceDir);
  },
  installMcp(home, entry, options) {
    if (options.scope === 'project') {
      return Promise.resolve(
        unsupportedProjectMcp('Claude Code', join(options.projectDir, '.mcp.json')),
      );
    }
    return installJsonMcp(
      join(home, '.claude.json'),
      'mcpServers',
      entry.name,
      stdioMcpEntry(entry),
    );
  },
};

/* ---------------------------------- Codex --------------------------------- */

export const codexAdapter: AssistantAdapter = {
  id: 'codex',
  display: 'Codex CLI',
  async detect(home) {
    return exists(join(home, '.codex'));
  },
  installSkill(home, skillName, sourceDir, options) {
    if (options.scope === 'project') {
      return Promise.resolve(
        unsupportedProjectSkill('Codex', join(options.projectDir, '.codex', 'skills', skillName)),
      );
    }
    return installSkillDir(home, join(home, '.codex', 'skills'), skillName, sourceDir);
  },
  async installMcp(home, entry, options) {
    if (options.scope === 'project') {
      return unsupportedProjectMcp('Codex', join(options.projectDir, '.codex', 'config.toml'));
    }
    const configPath = join(home, '.codex', 'config.toml');
    try {
      await mkdir(dirname(configPath), { recursive: true });
      const before = (await exists(configPath)) ? await readFile(configPath, 'utf8') : '';
      await backupFile(configPath);
      const after = upsertTomlSection(before, `mcp_servers.${entry.name}`, {
        command: entry.command,
        args: entry.args,
      });
      await writeTextAtomic(configPath, after);
      return { ok: true, path: configPath };
    } catch (error) {
      return {
        ok: false,
        path: configPath,
        error: (error as Error).message,
        manual: `[mcp_servers.${entry.name}]\ncommand = ${JSON.stringify(entry.command)}\nargs = [${entry.args.map((arg) => JSON.stringify(arg)).join(', ')}]`,
      };
    }
  },
};

/* -------------------------------- opencode -------------------------------- */

function opencodeMcpValue(entry: McpEntry): Record<string, unknown> {
  return {
    type: 'local',
    command: [entry.command, ...entry.args],
    ...(entry.env ? { environment: entry.env } : {}),
  };
}

/** OpenCode V2 使用 mcp.servers.<name>；旧版 mcp.<name> 不是这里的写入目标。 */
async function installOpencodeMcp(
  configPath: string,
  entry: McpEntry,
  backupDir?: string,
): Promise<McpInstallResult> {
  const manual = JSON.stringify(
    { mcp: { servers: { [entry.name]: opencodeMcpValue(entry) } } },
    null,
    2,
  );
  try {
    await mkdir(dirname(configPath), { recursive: true });
    let current: Record<string, unknown> = {};
    if (await exists(configPath)) {
      const parsed = await readJsonOrJsonc<Record<string, unknown>>(configPath);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, path: configPath, error: '配置文件不是有效 JSON 对象，未修改', manual };
      }
      current = parsed;
    }

    const mcp = current['mcp'];
    if (mcp !== undefined && (typeof mcp !== 'object' || mcp === null || Array.isArray(mcp))) {
      return { ok: false, path: configPath, error: 'mcp 不是对象，未修改', manual };
    }
    const mcpObject = (mcp as Record<string, unknown> | undefined) ?? {};
    const servers = mcpObject['servers'];
    if (
      servers !== undefined &&
      (typeof servers !== 'object' || servers === null || Array.isArray(servers))
    ) {
      return { ok: false, path: configPath, error: 'mcp.servers 不是对象，未修改', manual };
    }
    if (servers === undefined && mcpObject[entry.name] !== undefined) {
      return {
        ok: false,
        path: configPath,
        error: `检测到旧版 mcp.${entry.name} 配置；为避免重复，未自动迁移`,
        manual,
      };
    }

    current['mcp'] = {
      ...mcpObject,
      servers: {
        ...((servers as Record<string, unknown> | undefined) ?? {}),
        [entry.name]: opencodeMcpValue(entry),
      },
    };
    await backupFile(configPath, backupDir);
    await writeJsonAtomic(configPath, current);
    return { ok: true, path: configPath };
  } catch (error) {
    return { ok: false, path: configPath, error: (error as Error).message, manual };
  }
}

export const opencodeAdapter: AssistantAdapter = {
  id: 'opencode',
  display: 'opencode',
  async detect(home) {
    return (
      (await exists(join(home, '.config', 'opencode'))) ||
      (await exists(join(home, '.local', 'share', 'opencode')))
    );
  },
  installSkill(home, skillName, sourceDir, options) {
    const skillRoot =
      options.scope === 'project'
        ? join(options.projectDir, '.opencode', 'skills')
        : join(home, '.config', 'opencode', 'skills');
    return installSkillDir(home, skillRoot, skillName, sourceDir);
  },
  async installMcp(home, entry, options) {
    const dir =
      options.scope === 'project'
        ? options.projectDir
        : join(home, '.config', 'opencode');
    const jsonPath = join(dir, 'opencode.json');
    const jsoncPath = join(dir, 'opencode.jsonc');
    if (options.scope === 'project') {
      const dotDir = join(dir, '.opencode');
      const dotJson = join(dotDir, 'opencode.json');
      const dotJsonc = join(dotDir, 'opencode.jsonc');
      const backupDir = join(dir, '.opc', 'backups');
      if (await exists(dotJson)) return installOpencodeMcp(dotJson, entry, backupDir);
      if (await exists(jsonPath)) return installOpencodeMcp(jsonPath, entry, backupDir);
      if (await exists(dotJsonc) || (await exists(jsoncPath))) {
        return {
          ok: false,
          path: (await exists(dotJsonc)) ? dotJsonc : jsoncPath,
          error: '检测到项目级 opencode.jsonc；为避免丢失注释，未自动写入，请手动合并',
          manual: JSON.stringify(
            { mcp: { servers: { [entry.name]: opencodeMcpValue(entry) } } },
            null,
            2,
          ),
        };
      }
      return installOpencodeMcp(jsonPath, entry, backupDir);
    }
    if (!(await exists(jsonPath)) && (await exists(jsoncPath))) {
      return {
        ok: false,
        path: jsoncPath,
        error: '检测到 opencode.jsonc；为避免丢失注释，未自动写入，请手动合并',
        manual: JSON.stringify(
          { mcp: { servers: { [entry.name]: opencodeMcpValue(entry) } } },
          null,
          2,
        ),
      };
    }
    return installOpencodeMcp(jsonPath, entry);
  },
};

/* ---------------------------- DeepSeek Harness ---------------------------- */

export const deepseekHarnessAdapter: AssistantAdapter = {
  id: 'deepseek-harness',
  display: 'DeepSeek Harness',
  async detect(home) {
    return exists(dshHome(home));
  },
  installSkill(home, skillName, sourceDir, options) {
    if (options.scope === 'project') {
      return Promise.resolve(
        unsupportedProjectSkill(
          'DeepSeek Harness',
          join(options.projectDir, '.dsh', 'skills', skillName),
        ),
      );
    }
    return installSkillDir(home, join(dshHome(home), 'skills'), skillName, sourceDir);
  },
  installMcp(home, entry, options) {
    if (options.scope === 'project') {
      return Promise.resolve(
        unsupportedProjectMcp(
          'DeepSeek Harness',
          join(options.projectDir, '.dsh', 'cordis.patch.yml'),
        ),
      );
    }
    return installDshMcp(join(dshHome(home), 'cordis.patch.yml'), entry);
  },
};

/* -------------------------------- CodeBuddy ------------------------------- */

export const codeBuddyAdapter: AssistantAdapter = {
  id: 'codebuddy',
  display: 'CodeBuddy',
  async detect(home) {
    return exists(join(home, '.codebuddy'));
  },
  installSkill(home, skillName, sourceDir, options) {
    if (options.scope === 'project') {
      return Promise.resolve(
        unsupportedProjectSkill(
          'CodeBuddy',
          join(options.projectDir, '.codebuddy', 'skills', skillName),
        ),
      );
    }
    return installSkillDir(home, join(home, '.codebuddy', 'skills'), skillName, sourceDir, {
      mirrorSymlink: true,
      lowerCaseAlias: true,
    });
  },
  installMcp(home, entry, options) {
    if (options.scope === 'project') {
      return Promise.resolve(
        unsupportedProjectMcp('CodeBuddy', join(options.projectDir, '.codebuddy', '.mcp.json')),
      );
    }
    return installJsonMcp(
      join(home, '.codebuddy', '.mcp.json'),
      'mcpServers',
      entry.name,
      stdioMcpEntry(entry),
    );
  },
};

export const ASSISTANT_ADAPTERS: AssistantAdapter[] = [
  claudeAdapter,
  codexAdapter,
  opencodeAdapter,
  deepseekHarnessAdapter,
  codeBuddyAdapter,
];

const ASSISTANT_ALIASES: Record<string, string> = {
  'ds-harness': 'deepseek-harness',
};

export function assistantById(id: string): AssistantAdapter | undefined {
  const canonical = ASSISTANT_ALIASES[id] ?? id;
  return ASSISTANT_ADAPTERS.find((adapter) => adapter.id === canonical);
}

export function mcpServerEntry(
  name: string,
  nodePath: string,
  serverPath: string,
  env?: Record<string, string>,
): McpEntry {
  return { name, command: nodePath, args: [serverPath], ...(env ? { env } : {}) };
}

void readJson;
