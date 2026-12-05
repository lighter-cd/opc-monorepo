import type {
  PluginCommand,
  PluginDescriptor,
  PluginResultMessage,
} from '../protocol.js';

export interface PluginOutcome {
  ok: boolean;
  result?: unknown;
  error?: NonNullable<PluginResultMessage['error']>;
}

export interface PluginInvocationContext {
  requestedBy?: string;
  purpose?: string;
  grantedScopes: string[];
  timeoutMs: number;
}

export interface Plugin {
  readonly descriptor: PluginDescriptor;
  /** 启动/握手；bootstrap 在发送 hello 前必须等待完成。 */
  start?(): Promise<void>;
  invoke(
    command: PluginCommand,
    context: PluginInvocationContext,
  ): Promise<PluginOutcome>;
  close?(): Promise<void> | void;
}

export class PluginRegistry {
  private readonly byId = new Map<string, Plugin>();

  constructor(plugins: Plugin[] = []) {
    for (const plugin of plugins) {
      if (this.byId.has(plugin.descriptor.id)) {
        throw new Error(`插件 id 重复：${plugin.descriptor.id}`);
      }
      this.byId.set(plugin.descriptor.id, plugin);
    }
  }

  get(id: string): Plugin | undefined {
    return this.byId.get(id);
  }

  list(): PluginDescriptor[] {
    return [...this.byId.values()].map((plugin) => plugin.descriptor);
  }

  get size(): number {
    return this.byId.size;
  }

  async close(): Promise<void> {
    await Promise.all(
      [...this.byId.values()].map(async (plugin) => {
        try {
          await plugin.close?.();
        } catch {
          /* 关闭失败不影响其它插件 */
        }
      }),
    );
  }
}

export function pluginError(
  code: string,
  message: string,
  retryable = false,
): PluginOutcome {
  return { ok: false, error: { code, message, retryable } };
}
