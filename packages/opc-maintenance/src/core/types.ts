export interface CapabilityLocaleVariant {
  path: string;
  sha256?: string;
}

export interface CapabilityEntry {
  id: string;
  kind: 'cli' | 'skill' | 'mcp';
  version: string;
  entry?: string;
  path?: string;
  sha256?: string;
  targets?: string[];
  tools?: string[];
  /** skill 的本地化目录；默认 path 视为首选语言。 */
  locales?: Record<string, CapabilityLocaleVariant>;
}

export interface CapabilityProfile {
  title?: string;
  description?: string;
  capabilities: string[];
  frameworkCapabilities?: Record<string, string[]>;
  optionalCapabilities?: string[];
}

export interface PackRef {
  id: string;
  version: string;
  ref: string;
  commit: string;
  sha256?: string;
}

export interface Manifest {
  schemaVersion: number;
  release: string;
  ref: string;
  commit: string;
  minNode: string;
  capabilities: CapabilityEntry[];
  /** 可选：按项目类型组织的能力 profile。 */
  profiles?: Record<string, CapabilityProfile>;
  /** v2: 能力包身份。 */
  packId?: string;
  builtAt?: string;
  /** 多能力包组合清单；单包可省略。 */
  packs?: PackRef[];
}

export interface InstalledSkillStatus {
  id: string;
  ok: boolean;
  path?: string;
  mode?: 'copy' | 'symlink';
  error?: string;
}

export interface InstalledAssistantStatus {
  /** 兼容字段：最后一个安装的 skill。 */
  skill?: { ok: boolean; path?: string; mode?: 'copy' | 'symlink'; error?: string };
  /** 全部已安装 skill；新写入的状态必须包含。 */
  skills?: InstalledSkillStatus[];
  mcp?: { ok: boolean; path?: string; error?: string; manual?: string };
}

export type InstallScope = 'global' | 'project';

export interface InstalledStatus {
  schemaVersion?: number;
  version: string;
  release: string;
  ref: string;
  commit: string;
  releaseDir: string;
  installedAt: string;
  scope?: InstallScope;
  projectDir?: string;
  /** 本次安装使用的能力 profile / skill 语言。 */
  profile?: string;
  locale?: string;
  targets: {
    cli: boolean;
    assistants: Record<string, InstalledAssistantStatus>;
  };
  capabilities: string[];
  minNode: string;
  pack?: {
    id: string;
    version: string;
    ref: string;
    commit: string;
    sha256?: string;
  };
  maintainer?: {
    id: string;
    version: string;
  };
  packs?: PackRef[];
  previous?: {
    releaseDir: string;
    ref?: string;
    commit?: string;
  };
}

export interface InstallResult {
  status: InstalledStatus;
  warnings: string[];
}

export interface RollbackResult {
  status: InstalledStatus;
  warnings: string[];
}
