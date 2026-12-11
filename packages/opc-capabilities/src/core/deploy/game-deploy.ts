import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { doctorGame, type GameDoctorReport } from '../doctor/game.js';

export type GameDeployAction = 'preview' | 'upload';
export type GameDeployProvider = 'wechat' | 'douyin';

export interface GameDeployOptions {
  project: string;
  action: GameDeployAction;
  provider?: GameDeployProvider;
  version?: string;
  desc?: string;
  qrcodeOutput?: string;
  robot?: number;
  appid?: string;
  privateKeyEnv?: string;
  privateKeyPath?: string;
  cliPath?: string;
  confirm?: boolean;
}

export interface GameDeployPlan {
  project: string;
  provider: GameDeployProvider;
  action: GameDeployAction;
  version?: string;
  desc: string;
  qrcodeOutput?: string;
  command: string[];
  notes: string[];
  doctor: GameDoctorReport;
}

export interface GameDeployResult {
  dryRun: boolean;
  plan: GameDeployPlan;
  qrcodeOutput?: string;
  stdout?: string;
  stderr?: string;
}

interface MiniprogramCi {
  Project: new (options: {
    appid: string;
    type: string;
    projectPath: string;
    privateKeyPath: string;
    ignores?: string[];
  }) => unknown;
  preview: (options: Record<string, unknown>) => Promise<unknown>;
  upload: (options: Record<string, unknown>) => Promise<unknown>;
}

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function defaultQr(project: string, action: GameDeployAction): string {
  return join(project, '.opc', 'game', `${action}-qrcode.png`);
}

function resolveProvider(
  report: GameDoctorReport,
  requested: GameDeployProvider | undefined,
): GameDeployProvider {
  if (requested) {
    if (report.provider !== requested) {
      throw new Error(`项目检测为 ${report.provider}，与请求的 ${requested} 不一致`);
    }
    return requested;
  }
  if (report.provider === 'wechat' || report.provider === 'douyin') return report.provider;
  throw new Error(`项目不是微信/抖音小游戏（检测为 ${report.provider}）`);
}

async function resolveWeChatAppId(
  project: string,
  explicit: string | undefined,
): Promise<string> {
  if (explicit?.trim()) return explicit.trim();
  const config = await readJson(join(project, 'project.config.json'));
  const appid = typeof config?.['appid'] === 'string' ? config['appid'].trim() : '';
  if (!appid || /^touristappid$/i.test(appid)) {
    throw new Error('微信小游戏缺少有效 appid：请在 project.config.json 或 --appid 中提供');
  }
  return appid;
}

function wechatCommand(
  action: GameDeployAction,
  project: string,
  appid: string,
  qrcodeOutput: string,
  version: string | undefined,
): string[] {
  if (action === 'preview') {
    return [
      'miniprogram-ci',
      'preview',
      '--pp',
      project,
      '--appid',
      appid,
      '--project-type',
      'miniGame',
      '--uv',
      version ?? '0.0.1',
      '--qrcode-format',
      'image',
      '--qrcode-output-dest',
      qrcodeOutput,
    ];
  }
  return [
    'miniprogram-ci',
    'upload',
    '--pp',
    project,
    '--appid',
    appid,
    '--project-type',
    'miniGame',
    '--uv',
    version ?? '0.0.1',
  ];
}

function douyinCommand(
  action: GameDeployAction,
  project: string,
  version: string | undefined,
  desc: string,
  qrcodeOutput: string,
  cliPath: string,
): string[] {
  if (action === 'preview') {
    return [cliPath, 'preview', project, '-o', qrcodeOutput];
  }
  return [cliPath, 'upload', project, '-v', version ?? '0.0.1', '-c', desc, '-o', qrcodeOutput];
}

export async function planGameDeploy(options: GameDeployOptions): Promise<GameDeployPlan> {
  const project = resolve(options.project);
  const doctor = await doctorGame(project);
  const provider = resolveProvider(doctor, options.provider);
  if (options.action === 'upload' && !options.version?.trim()) {
    throw new Error('upload 需要 --version');
  }
  const version = options.version?.trim();
  const desc = options.desc?.trim() || (version ? `opc-game-deploy ${version}` : 'opc-game-deploy preview');
  const qrcodeOutput = resolve(options.qrcodeOutput ?? defaultQr(project, options.action));
  const notes: string[] = [];
  let command: string[];

  if (provider === 'wechat') {
    const appid = await resolveWeChatAppId(project, options.appid);
    const keyEnv = options.privateKeyEnv?.trim() || 'WX_PRIVATE_KEY';
    const keyPath = options.privateKeyPath?.trim();
    command = wechatCommand(options.action, project, appid, qrcodeOutput, version);
    notes.push(`私钥来源：${keyPath ? `文件 ${keyPath}` : `环境变量 ${keyEnv}`}`);
    notes.push('使用 miniprogram-ci Node API（type=miniGame）；需要项目安装 miniprogram-ci');
  } else {
    const cliPath = options.cliPath?.trim() || process.env['OPC_TTMG_CLI']?.trim() || 'tmg';
    command = douyinCommand(options.action, project, version, desc, qrcodeOutput, cliPath);
    notes.push('使用 tt-minigame-ide-cli；上传前需要 tmg login 与开发者权限');
  }

  const blocking = doctor.checks.filter((check) => check.status === 'error');
  if (blocking.length > 0) {
    throw new Error(`game doctor 存在阻断项：${blocking.map((item) => item.id).join(', ')}`);
  }

  return {
    project,
    provider,
    action: options.action,
    ...(version ? { version } : {}),
    desc,
    ...(options.action === 'preview' || provider === 'douyin' ? { qrcodeOutput } : {}),
    command,
    notes,
    doctor,
  };
}

function requireFromProject(project: string, name: string): unknown {
  const req = createRequire(join(project, 'package.json'));
  return req(name);
}

async function loadMiniprogramCi(project: string): Promise<MiniprogramCi> {
  try {
    const mod = requireFromProject(project, 'miniprogram-ci') as MiniprogramCi & {
      default?: MiniprogramCi;
    };
    return mod.default ?? mod;
  } catch {
    throw new Error('项目未安装 miniprogram-ci：请先在项目中 npm i -D miniprogram-ci，或在 CI 中安装');
  }
}

async function resolvePrivateKeyPath(
  project: string,
  options: GameDeployOptions,
): Promise<{ path: string; cleanup?: () => Promise<void> }> {
  if (options.privateKeyPath?.trim()) {
    return { path: resolve(options.privateKeyPath.trim()) };
  }
  const envName = options.privateKeyEnv?.trim() || 'WX_PRIVATE_KEY';
  const raw = process.env[envName]?.trim();
  if (!raw) {
    throw new Error(`微信私钥缺失：请设置环境变量 ${envName}，或传 --private-key-path`);
  }
  const root = await mkdtemp(join(tmpdir(), 'opc-wx-key-'));
  const path = join(root, 'private.key');
  await writeFile(path, raw.includes('\n') ? raw : raw.replace(/\\n/g, '\n'), { mode: 0o600 });
  await chmod(path, 0o600);
  return {
    path,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function runWeChat(
  plan: GameDeployPlan,
  options: GameDeployOptions,
): Promise<GameDeployResult> {
  const ci = await loadMiniprogramCi(plan.project);
  const key = await resolvePrivateKeyPath(plan.project, options);
  try {
    const appid = await resolveWeChatAppId(plan.project, options.appid);
    const project = new ci.Project({
      appid,
      type: 'miniGame',
      projectPath: plan.project,
      privateKeyPath: key.path,
      ignores: ['node_modules/**/*', '.git/**/*', '.opc/**/*'],
    });
    if (plan.action === 'preview') {
      await mkdir(resolve(plan.qrcodeOutput as string, '..'), { recursive: true });
      await ci.preview({
        project,
        desc: plan.desc,
        setting: { es6: true, useProjectConfig: true },
        qrcodeFormat: 'image',
        qrcodeOutputDest: plan.qrcodeOutput,
      });
      return { dryRun: false, plan, qrcodeOutput: plan.qrcodeOutput };
    }
    await ci.upload({
      project,
      version: plan.version,
      desc: plan.desc,
      robot: options.robot ?? 1,
      setting: { es6: true, useProjectConfig: true },
    });
    return { dryRun: false, plan };
  } finally {
    await key.cleanup?.();
  }
}

function execFileP(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs = 30 * 60_000,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      command,
      args,
      { cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || '').trim();
          reject(new Error(`${command} 退出失败${detail ? `：${detail}` : ''}`));
          return;
        }
        resolvePromise({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      },
    );
  });
}

async function runDouyin(
  plan: GameDeployPlan,
): Promise<GameDeployResult> {
  await mkdir(resolve(plan.qrcodeOutput as string, '..'), { recursive: true });
  const [command, ...args] = plan.command;
  if (!command) throw new Error('douyin 命令为空');
  const result = await execFileP(command, args, plan.project);
  return {
    dryRun: false,
    plan,
    qrcodeOutput: plan.qrcodeOutput,
    ...(result.stdout.trim() ? { stdout: result.stdout.trim() } : {}),
    ...(result.stderr.trim() ? { stderr: result.stderr.trim() } : {}),
  };
}

export async function deployGame(options: GameDeployOptions): Promise<GameDeployResult> {
  const plan = await planGameDeploy(options);
  if (options.confirm !== true) return { dryRun: true, plan };
  if (plan.provider === 'wechat') return runWeChat(plan, options);
  return runDouyin(plan);
}
