import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanProjects } from '../core/scan/index.js';
import { detectProjectProfile } from '../core/profile/detect.js';
import { doctorGame } from '../core/doctor/game.js';
import { doctorAgent } from '../core/doctor/agent.js';
import { doctorCEngine } from '../core/doctor/c-engine.js';
import { exists, expandHome, isDirectory, opcHome, readJson, readPackageVersion } from '../util/fs.js';

/**
 * 当前 MCP 进程可能来自全局 ~/.opc，也可能来自项目 <project>/.opc。
 * 优先 OPC_HOME；否则从 <root>/current/dist/mcp/handler.js 反推安装根。
 */
function currentOpcHome(): string {
  const configured = process.env['OPC_HOME'];
  if (configured) return resolve(expandHome(configured));
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
  if (existsSync(join(root, 'installed.json'))) return root;
  return opcHome();
}

interface InstalledStatus {
  releaseDir: string;
  capabilities: string[];
  targets?: { cli?: boolean };
  [key: string]: unknown;
}

/** 只读安装状态；安装/回滚由 opc-maintenance 维护。 */
async function inspectInstallStatus(opcHomeDir: string): Promise<{
  ok: boolean;
  problems: string[];
  installed: InstalledStatus | null;
}> {
  const installed = await readJson<InstalledStatus>(join(opcHomeDir, 'installed.json'));
  if (!installed) {
    return { ok: false, problems: ['尚未安装（缺少 installed.json）'], installed: null };
  }
  const problems: string[] = [];
  if (!(await isDirectory(installed.releaseDir))) {
    problems.push(`release 目录不存在：${installed.releaseDir}`);
  }
  for (const capability of installed.capabilities) {
    if (!(await exists(join(installed.releaseDir, capability)))) {
      problems.push(`能力入口不存在：${capability}`);
    }
  }
  if (installed.targets?.cli) {
    const entries = await readdir(join(opcHomeDir, 'bin')).catch(() => [] as string[]);
    if (entries.length === 0) problems.push(`CLI shim 目录为空或不存在：${join(opcHomeDir, 'bin')}`);
  }
  return { ok: problems.length === 0, problems, installed };
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export const PROTOCOL_VERSION = '2024-11-05';
export const SERVER_NAME = 'opc-projects';
export const VERSION = readPackageVersion();

export const TOOLS = [
  {
    name: 'scan_projects',
    description:
      '只读扫描本机编程助手的会话元数据，返回最近使用过的项目目录。不读取 prompt、回复、文件内容或凭据。',
    inputSchema: {
      type: 'object',
      properties: {
        roots: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：只返回这些目录下的项目（绝对路径）',
        },
        maxProjects: {
          type: 'integer',
          minimum: 1,
          maximum: 5000,
          description: '最多返回多少条，默认 500',
        },
        timeoutMs: {
          type: 'integer',
          minimum: 500,
          maximum: 120000,
          description: '单个元数据源超时，默认 15000ms',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'capability_status',
    description: '读取当前安装根的 installed.json，返回 OPC 能力层安装状态。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'detect_project_profile',
    description:
      '只读检测项目类型（PHP 后端、Web/H5 前端等），推荐 OPC 能力 profile 与 skills。不写文件。',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '项目绝对路径' },
      },
      required: ['project'],
      additionalProperties: false,
    },
  },
  {
    name: 'game_doctor',
    description:
      '只读诊断 PixiJS H5/微信小游戏/抖音小游戏：版本、adapter 顺序、game.json、unsafe-eval、Intl、包体/分包和上传工具。',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '项目绝对路径' },
      },
      required: ['project'],
      additionalProperties: false,
    },
  },
  {
    name: 'agent_doctor',
    description:
      '只读诊断 Node/TypeScript Agent 应用：TypeScript strict、Claude Agent SDK、MCP SDK、服务端入口、.env 边界、bypassPermissions、WSS、测试与迁移。',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '项目绝对路径' },
      },
      required: ['project'],
      additionalProperties: false,
    },
  },
  {
    name: 'c_engine_doctor',
    description:
      '只读诊断 C/SDL3 图形引擎：CMake C 标准、SDL3、编译数据库、警告/ASan、Docker 工具链、clang-tidy/cppcheck/Valgrind、CTest、shaders、arena/所有权。',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '项目绝对路径' },
      },
      required: ['project'],
      additionalProperties: false,
    },
  },
];

function textResult(value: unknown): unknown {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    isError: false,
  };
}

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === 'scan_projects') {
    const roots = Array.isArray(args['roots'])
      ? args['roots'].filter((item): item is string => typeof item === 'string')
      : [];
    const report = await scanProjects({
      home: homedir(),
      ...(roots.length > 0 ? { roots } : {}),
      ...(typeof args['maxProjects'] === 'number' ? { maxProjects: args['maxProjects'] } : {}),
      ...(typeof args['timeoutMs'] === 'number' ? { timeoutMs: args['timeoutMs'] } : {}),
    });
    return textResult(report);
  }
  if (name === 'capability_status') {
    const report = await inspectInstallStatus(currentOpcHome());
    return textResult(report);
  }
  if (name === 'detect_project_profile') {
    const project = args['project'];
    if (typeof project !== 'string' || project.trim() === '') {
      throw new Error('project 必须是非空字符串');
    }
    return textResult(await detectProjectProfile(project));
  }
  if (name === 'game_doctor') {
    const project = args['project'];
    if (typeof project !== 'string' || project.trim() === '') {
      throw new Error('project 必须是非空字符串');
    }
    return textResult(await doctorGame(project));
  }
  if (name === 'agent_doctor') {
    const project = args['project'];
    if (typeof project !== 'string' || project.trim() === '') {
      throw new Error('project 必须是非空字符串');
    }
    return textResult(await doctorAgent(project));
  }
  if (name === 'c_engine_doctor') {
    const project = args['project'];
    if (typeof project !== 'string' || project.trim() === '') {
      throw new Error('project 必须是非空字符串');
    }
    return textResult(await doctorCEngine(project));
  }
  throw new Error(`未知工具：${name}`);
}

export async function handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  const id = request.id ?? null;
  if (request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request' } };
  }
  const method = request.method;
  const params = request.params ?? {};

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion:
          typeof params['protocolVersion'] === 'string'
            ? (params['protocolVersion'] as string)
            : PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: VERSION },
      },
    };
  }
  if (method.startsWith('notifications/')) return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    const name = params['name'];
    if (typeof name !== 'string') {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'missing tool name' } };
    }
    const args =
      typeof params['arguments'] === 'object' && params['arguments'] !== null
        ? (params['arguments'] as Record<string, unknown>)
        : {};
    try {
      return { jsonrpc: '2.0', id, result: await callTool(name, args) };
    } catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: (error as Error).message }],
          isError: true,
        },
      };
    }
  }
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}
