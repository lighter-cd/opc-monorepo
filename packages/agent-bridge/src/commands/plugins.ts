/**
 * `agent-bridge plugins` —— 本地插件查看、安装、批准与撤销。
 *
 * 插件以当前用户权限运行，必须由用户显式批准；批准绑定包版本和入口 sha256。
 * `plugins install opc` 把「装插件 / 装维护器 / 放能力包 / 写配置 / 批准」合并成一步。
 */

import { boolFlag, posFlag, strFlag, type Flags } from '../cli/flags.js';
import { C, out } from '../cli/render.js';
import {
  loadConfig,
  saveConfig,
  stateDir,
  type BoundBridgeConfig,
} from '../infra/config.js';
import {
  installOpcPlan,
  OPC_PLUGIN_ID,
  OPC_PLUGIN_PACKAGE,
  resolveOpcInstallPlan,
  type OpcInstallPlan,
} from '../plugins/opc-install.js';
import { inspectPluginPackage } from '../plugins/stdio.js';

type PluginConfig = NonNullable<NonNullable<BoundBridgeConfig['plugins']>[string]>;
type PluginInfo = ReturnType<typeof inspectPluginPackage>;

function requireConfig(): BoundBridgeConfig {
  const config = loadConfig();
  if (!config || !config.deviceToken) {
    out.fatal('尚未绑定设备或缺少 deviceToken；请先运行 agent-bridge connect <platformUrl>');
    throw new Error('config missing');
  }
  return config as BoundBridgeConfig;
}

function printApprovalWarning(id: string, packageName: string, info: PluginInfo): string {
  const version = info.manifest.version ?? 'unknown';
  out.warn('\n⚠️  你正在批准一个本地插件');
  out.warn('   插件以当前用户权限运行，可以读写本机文件、启动子进程、访问当前用户可访问的资源。');
  out.warn('   只批准你信任的包和版本；包升级或入口变化后批准会失效。');
  console.log('');
  console.log(`   插件 ID     ${id}`);
  console.log(`   包名        ${packageName}`);
  console.log(`   版本        ${version}`);
  console.log(`   入口        ${info.entry}`);
  console.log(`   入口 SHA256 ${info.entrySha256}`);
  console.log(`   最小 bridge ${info.manifest.agentBridge?.minBridgeVersion ?? '-'}`);
  console.log('');
  return version;
}

function bindApproval(plugin: PluginConfig, info: PluginInfo): string {
  const version = info.manifest.version ?? 'unknown';
  plugin.approved = true;
  plugin.approvedVersion = version;
  plugin.approvedEntrySha256 = info.entrySha256;
  return version;
}

function printInstallPlan(plan: OpcInstallPlan): void {
  out.info(
    `\n安装来源：${plan.mode === 'dev' ? 'dev（源目录软链，不生成 tgz）' : 'packed（monorepo/dist/*.tgz）'}`,
  );
  console.log(`   插件     ${plan.plugin.version}  ${plan.plugin.path}`);
  console.log(`   维护器   ${plan.maintenance.version}  ${plan.maintenance.path}`);
  console.log(`   能力包   ${plan.capabilities.version}  ${plan.capabilities.path}`);
  console.log('');
  console.log(`   插件目录 ${plan.pluginRoot}`);
  console.log(`   维护目录 ${plan.maintenanceTarget}`);
  console.log(`   能力包   ${plan.packTarget}`);
  console.log('');
  if (plan.mode === 'dev') {
    out.warn('   dev 模式直接软链源目录；改代码后请重新 build（capabilities 还需 manifest），入口变化会使旧批准失效。');
  }
}

async function installOpc(config: BoundBridgeConfig, flags: Flags): Promise<void> {
  const id = OPC_PLUGIN_ID;
  const dev = boolFlag(flags, 'dev');
  const plan = await resolveOpcInstallPlan({
    ...(strFlag(flags, 'from') ? { root: strFlag(flags, 'from') } : {}),
    dev,
    baseDir: stateDir(),
  });

  printInstallPlan(plan);
  out.warn('⚠️  即将安装并批准一个本地插件');
  out.warn('   插件以当前用户权限运行，可以读写本机文件、启动子进程、访问当前用户可访问的资源。');
  out.warn('   只安装你信任的本地构建产物；包版本或入口变化后需要重新安装/批准。');
  console.log('');

  if (!boolFlag(flags, 'yes')) {
    out.warn(
      `未安装。确认后执行：agent-bridge plugins install ${id} --yes${dev ? ' --dev' : ''}`,
    );
    return;
  }

  await installOpcPlan(plan);

  const info = inspectPluginPackage({
    id,
    packageName: OPC_PLUGIN_PACKAGE,
    pluginDir: plan.pluginRoot,
  });
  const existing = config.plugins?.[id] ?? {};
  const existingOptions = { ...(existing.options ?? {}) };
  const allowApplyForget =
    existingOptions['allow_apply_forget'] ?? existingOptions['allowApplyForget'] ?? false;
  // 旧配置可能用 camelCase；install 要保证新路径生效，先清掉同义的 camelCase 键。
  delete existingOptions['maintainerDir'];
  delete existingOptions['packDir'];
  delete existingOptions['allowApplyForget'];
  const plugin: PluginConfig = {
    ...existing,
    enabled: true,
    package: OPC_PLUGIN_PACKAGE,
    protocolVersion: 1,
    pluginDir: plan.pluginRoot,
    options: {
      ...existingOptions,
      maintainer_dir: plan.maintenanceTarget,
      pack_dir: plan.packTarget,
      allow_apply_forget: allowApplyForget,
    },
  };
  // 不在 config 里钉死版本；批准会绑定实际安装的版本和入口 sha256。
  delete plugin.version;
  const version = bindApproval(plugin, info);
  config.plugins = { ...(config.plugins ?? {}), [id]: plugin };
  await saveConfig(config);

  out.ok(`✅ 已安装并批准插件 ${id}（${OPC_PLUGIN_PACKAGE}@${version}）`);
  out.info(`   插件入口 ${info.entry}`);
  out.info(`   入口 SHA256 ${info.entrySha256}`);
  out.info(`   维护器   ${plan.maintenanceTarget} (${plan.maintenance.version})`);
  out.info(`   能力包   ${plan.packTarget} (${plan.capabilities.version})`);
  out.info('   重启 agent-bridge connect/serve 后生效。');
}

export async function cmdPlugins(flags: Flags): Promise<void> {
  const sub = posFlag(flags, 1) || 'list';

  if (sub === 'list') {
    const config = loadConfig();
    const plugins = Object.entries(config?.plugins ?? {});
    if (plugins.length === 0) {
      out.info(
        '未配置插件。可运行 agent-bridge plugins install opc --yes，或在 ~/.agent-bridge/config.toml 增加 [plugins.<id>] 后运行 agent-bridge plugins approve <id>',
      );
      return;
    }
    console.log(C.bold('\nID      状态        包                                      版本'));
    console.log(C.dim('─'.repeat(90)));
    for (const [id, plugin] of plugins) {
      const state =
        plugin.approved === true && plugin.enabled === true
          ? C.green('已批准')
          : plugin.approved === true
            ? C.yellow('已批准/未启用')
            : C.red('未批准');
      const version = plugin.version ?? plugin.approvedVersion ?? '-';
      console.log(
        `${id.padEnd(8)}${state.padEnd(14)}${(plugin.package ?? '-').padEnd(41)}${version}`,
      );
    }
    const pending = plugins.filter(
      ([, plugin]) => plugin.enabled === true && plugin.approved !== true,
    );
    if (pending.length > 0) {
      out.warn(
        `\n⚠️ 有 ${pending.length} 个已启用但未批准的插件不会加载：${pending
          .map(([id]) => id)
          .join(', ')}`,
      );
      out.info('   批准前请先阅读包名、版本、入口和权限警告。');
    }
    console.log('');
    return;
  }

  if (sub === 'install') {
    const id = posFlag(flags, 2);
    if (!id) {
      out.fatal(
        '用法：agent-bridge plugins install opc --yes [--dev] [--from=<monorepo>]',
      );
    }
    if (id !== OPC_PLUGIN_ID) {
      out.fatal(`当前只支持安装 opc 插件：${id}`);
    }
    const config = requireConfig();
    await installOpc(config, flags);
    return;
  }

  if (sub === 'approve') {
    const id = posFlag(flags, 2);
    if (!id) out.fatal('用法：agent-bridge plugins approve <id> --yes');
    const config = requireConfig();
    const plugin = config.plugins?.[id];
    if (!plugin || !plugin.package) {
      out.fatal(`未配置插件或缺少 package：${id}`);
      throw new Error('plugin missing');
    }

    const info = inspectPluginPackage({
      id,
      packageName: plugin.package,
      ...(plugin.version ? { version: plugin.version } : {}),
      ...(plugin.pluginDir ? { pluginDir: plugin.pluginDir } : {}),
    });
    printApprovalWarning(id, plugin.package, info);

    if (!boolFlag(flags, 'yes')) {
      out.warn(
        `未批准。确认已了解上述风险后执行：agent-bridge plugins approve ${id} --yes`,
      );
      return;
    }

    const version = bindApproval(plugin, info);
    await saveConfig(config);
    out.ok(`✅ 已批准插件 ${id}（${plugin.package}@${version}）`);
    out.info('   如果 enabled 仍为 false，请在 config.toml 中显式设为 true 后重启。');
    return;
  }

  if (sub === 'revoke') {
    const id = posFlag(flags, 2);
    if (!id) out.fatal('用法：agent-bridge plugins revoke <id>');
    const config = requireConfig();
    const plugin = config.plugins?.[id];
    if (!plugin) {
      out.fatal(`未配置插件：${id}`);
      throw new Error('plugin missing');
    }
    plugin.approved = false;
    delete plugin.approvedVersion;
    delete plugin.approvedEntrySha256;
    await saveConfig(config);
    out.ok(`✅ 已撤销插件 ${id} 的批准`);
    return;
  }

  out.fatal(`未知 plugins 子命令：${sub}（可用：install|list|approve|revoke）`);
}
