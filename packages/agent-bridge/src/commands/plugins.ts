/**
 * `agent-bridge plugins` —— 本地插件查看、批准与撤销。
 *
 * 插件以当前用户权限运行，必须由用户显式批准；批准绑定包版本和入口 sha256。
 */

import { boolFlag, posFlag, type Flags } from '../cli/flags.js';
import { C, out } from '../cli/render.js';
import {
  loadConfig,
  saveConfig,
  type BoundBridgeConfig,
} from '../infra/config.js';
import { inspectPluginPackage } from '../plugins/stdio.js';

function requireConfig(): BoundBridgeConfig {
  const config = loadConfig();
  if (!config || !config.deviceToken) {
    out.fatal('尚未绑定设备或缺少 deviceToken；请先运行 agent-bridge connect <platformUrl>');
    throw new Error('config missing');
  }
  return config as BoundBridgeConfig;
}

export async function cmdPlugins(flags: Flags): Promise<void> {
  const sub = posFlag(flags, 1) || 'list';

  if (sub === 'list') {
    const config = loadConfig();
    const plugins = Object.entries(config?.plugins ?? {});
    if (plugins.length === 0) {
      out.info(
        '未配置插件。请在 ~/.agent-bridge/config.toml 增加 [plugins.<id>] 后运行 agent-bridge plugins approve <id>',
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
      console.log(
        `${id.padEnd(8)}${state.padEnd(14)}${(plugin.package ?? '-').padEnd(41)}${plugin.version ?? '-'}`,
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
    const version = info.manifest.version ?? 'unknown';

    out.warn('\n⚠️  你正在批准一个本地插件');
    out.warn('   插件以当前用户权限运行，可以读写本机文件、启动子进程、访问当前用户可访问的资源。');
    out.warn('   只批准你信任的包和版本；包升级或入口变化后批准会失效。');
    console.log('');
    console.log(`   插件 ID     ${id}`);
    console.log(`   包名        ${plugin.package}`);
    console.log(`   版本        ${version}`);
    console.log(`   入口        ${info.entry}`);
    console.log(`   入口 SHA256 ${info.entrySha256}`);
    console.log(`   最小 bridge ${info.manifest.agentBridge?.minBridgeVersion ?? '-'}`);
    console.log('');

    if (!boolFlag(flags, 'yes')) {
      out.warn(
        `未批准。确认已了解上述风险后执行：agent-bridge plugins approve ${id} --yes`,
      );
      return;
    }

    plugin.approved = true;
    plugin.approvedVersion = version;
    plugin.approvedEntrySha256 = info.entrySha256;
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

  out.fatal(`未知 plugins 子命令：${sub}（可用：list|approve|revoke）`);
}
