#!/usr/bin/env node
import { resolve } from 'node:path';
import { deployGame, planGameDeploy, type GameDeployAction } from '../core/deploy/game-deploy.js';

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  return args[index + 1];
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

function printPlan(plan: Awaited<ReturnType<typeof planGameDeploy>>): void {
  process.stdout.write(`project: ${plan.project}\nprovider: ${plan.provider}\naction: ${plan.action}\n`);
  if (plan.version) process.stdout.write(`version: ${plan.version}\n`);
  process.stdout.write(`command: ${plan.command.join(' ')}\n`);
  if (plan.qrcodeOutput) process.stdout.write(`qrcode: ${plan.qrcodeOutput}\n`);
  for (const note of plan.notes) process.stdout.write(`note: ${note}\n`);
  process.stdout.write(
    `doctor: ok=${plan.doctor.summary.ok} warn=${plan.doctor.summary.warn} error=${plan.doctor.summary.error}\n`,
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const action = args[0] as GameDeployAction | undefined;
  if (hasFlag(args, '--help') || hasFlag(args, '-h') || (action !== 'preview' && action !== 'upload')) {
    process.stdout.write(`opc-game-deploy — 微信/抖音小游戏 preview/upload（默认 dry-run）

用法：
  opc-game-deploy preview --project <dir> [--provider wechat|douyin] [--qrcode-out <png>] [--confirm]
  opc-game-deploy upload --project <dir> --version <ver> [--desc <text>] [--provider ...]
                         [--robot <1-30>] [--confirm] [--json]

安全：
  - 默认只打印计划，不发起网络请求；
  - 加 --confirm 才真正 preview/upload；
  - 微信私钥从 WX_PRIVATE_KEY 或 --private-key-path 读取，不打印；
  - 上传密钥/开发者权限只放环境变量或 CI。
`);
    if (action !== 'preview' && action !== 'upload' && !hasFlag(args, '--help') && !hasFlag(args, '-h')) {
      process.exitCode = 2;
    }
    return;
  }
  const project = resolve(argValue(args, '--project') ?? process.cwd());
  const providerRaw = argValue(args, '--provider');
  if (providerRaw !== undefined && providerRaw !== 'wechat' && providerRaw !== 'douyin') {
    throw new Error('--provider 只能是 wechat 或 douyin');
  }
  const robotRaw = argValue(args, '--robot');
  const robot = robotRaw ? Number(robotRaw) : undefined;
  if (robot !== undefined && (!Number.isInteger(robot) || robot < 1 || robot > 30)) {
    throw new Error('--robot 必须是 1..30 的整数');
  }
  const options = {
    project,
    action,
    ...(providerRaw ? { provider: providerRaw as 'wechat' | 'douyin' } : {}),
    ...(argValue(args, '--version') ? { version: argValue(args, '--version') as string } : {}),
    ...(argValue(args, '--desc') ? { desc: argValue(args, '--desc') as string } : {}),
    ...(argValue(args, '--qrcode-out')
      ? { qrcodeOutput: argValue(args, '--qrcode-out') as string }
      : {}),
    ...(robot !== undefined ? { robot } : {}),
    ...(argValue(args, '--appid') ? { appid: argValue(args, '--appid') as string } : {}),
    ...(argValue(args, '--private-key-env')
      ? { privateKeyEnv: argValue(args, '--private-key-env') as string }
      : {}),
    ...(argValue(args, '--private-key-path')
      ? { privateKeyPath: argValue(args, '--private-key-path') as string }
      : {}),
    ...(argValue(args, '--cli') ? { cliPath: argValue(args, '--cli') as string } : {}),
    confirm: hasFlag(args, '--confirm'),
  };
  const result = await deployGame(options);
  if (hasFlag(args, '--json')) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (result.dryRun) {
    process.stdout.write('dry-run：未发起网络请求。加 --confirm 执行。\n');
  }
  printPlan(result.plan);
  if (result.qrcodeOutput) process.stdout.write(`二维码：${result.qrcodeOutput}\n`);
  if (result.stdout) process.stdout.write(`${result.stdout}\n`);
  if (result.stderr) process.stderr.write(`${result.stderr}\n`);
}

main().catch((error) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
});
