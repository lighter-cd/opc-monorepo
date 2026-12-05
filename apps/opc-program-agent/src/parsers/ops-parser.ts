/**
 * OpsParser — 运维层（OPS/DEPLOY）确定性分析（零 LLM、零幻觉）。
 *
 * 与 php-parser 的符号提取不同，OPS 层**没有语言解析器可依赖**，靠的是
 * **目录/文件名约定**（docs/04-RAG.md §8）：按路径模式分派解析方式。
 *
 * 约定表（analyzeOpsFile 的分派依据）：
 *   docker-compose*.yml / docker-compose*.yaml  → compose  服务树（yaml 解析）
 *   Dockerfile*（任意目录）                       → dockerfile 多阶段 FROM/EXPOSE/ENV，role = docker_<父目录>
 *   .env* / env.*（任意目录）                     → env      键清单
 *   scripts/ 与 docker/ 内的 *.sh                → shell     shebang / 函数 / export 变量
 *   docker/<svc>/**（其余文件）                   → config   清单（role = docker_<svc>，不深解析）
 *   其他文件 → null（调用方跳过）
 *
 * 排除规则（优先级最高）：路径段含 test 的目录（API_tests/、unit_tests/、tests/…）
 * 下的任何文件不属于 OPS 约定——它们是 dev 期间的测试知识，由摄取层归 CODE 层
 * （role test_*，见 docs/04-RAG.md §8.2 排除规则）。同理，scripts/、docker/ 之外散落的
 * *.sh（如根目录 run_tests.sh——测试执行入口）也不是运维脚本。
 */

import { readFileSync } from "node:fs";
import { dirname, basename } from "node:path";
import { parse as parseYaml } from "yaml";

/** docker-compose 服务条目（保留 yaml 原始结构，只挑关键字段）。 */
export interface ComposeService {
  image?: string;
  build?: unknown;
  ports?: unknown;
  volumes?: unknown;
  environment?: unknown;
  depends_on?: unknown;
  restart?: string;
  networks?: unknown;
}

export interface ComposeAnalysis {
  kind: "compose";
  /** services 顶层键名 → 服务定义。 */
  services: Record<string, ComposeService>;
  /** 顶层命名 volumes（volumes: 下的键名，如 mysql_data）。 */
  namedVolumes: string[];
  /** 顶层 networks 键名。 */
  namedNetworks: string[];
  /** yaml 解析失败时为错误信息（此时 services 为空）。 */
  parseError?: string;
}

/** FROM 阶段：如 `php:${PHP_VERSION}-fpm AS builder` → { image, as }。 */
export interface ComposeFrom {
  /** FROM 的字面镜像名（ARG 不做展开，${PHP_VERSION} 保持原样）。 */
  image: string;
  /** AS 阶段别名（多阶段构建时存在）。 */
  as?: string;
}

export interface DockerfileAnalysis {
  kind: "dockerfile";
  /** 约定 role：docker_<父目录名>（docker/php/Dockerfile → docker_php；根目录 → docker）。 */
  role: string;
  /** 所有 FROM 阶段（含多阶段，声明顺序）。 */
  froms: ComposeFrom[];
  /** EXPOSE 端口（去重，如 [9000]）。 */
  expose: number[];
  /** ENV 键名（声明顺序，去重）。 */
  envs: string[];
  /** ENTRYPOINT 原始行（去掉行尾续行符）。 */
  entrypoint?: string;
  /** CMD 原始行（去掉行尾续行符）。 */
  cmd?: string;
}

export interface EnvAnalysis {
  kind: "env";
  /** 键名（声明顺序，去重；忽略注释与空行）。 */
  keys: string[];
}

export interface ShellScriptAnalysis {
  kind: "shell-script";
  /** 首行 shebang（如 #!/usr/bin/env bash）。 */
  shebang?: string;
  /** 函数名（bash 风格 `name() {`）。 */
  functions: string[];
  /** `export VAR` 的变量名。 */
  exports: string[];
}

export interface ConfigFileAnalysis {
  kind: "config";
  /** 约定 role：docker_<父目录名>（docker/mysql/conf.d/xxx.cnf → docker_mysql）。 */
  role: string;
  bytes: number;
  lines: number;
}

export type OpsFileAnalysis =
  | ComposeAnalysis
  | DockerfileAnalysis
  | EnvAnalysis
  | ShellScriptAnalysis
  | ConfigFileAnalysis;

/* ---------- 路径模式分派 ---------- */

/** 路径段含 test 的目录（API_tests/、unit_tests/、tests/…）——测试知识排除。 */
const TEST_SEGMENT_RE = /(^|\/)[A-Za-z0-9_.-]*[Tt]est[A-Za-z0-9_.-]*\//;
/** docker-compose.yml / docker-compose.prod.yml / docker-compose.yaml。 */
const COMPOSE_RE = /(^|\/)docker-compose[^/]*\.ya?ml$/;
/** 任意目录下的 Dockerfile / Dockerfile.dev 等。 */
const DOCKERFILE_RE = /(^|\/)Dockerfile[^/]*$/;
/** .env / .env.local / env.test / env.production（前导点可有可无）。 */
const ENV_RE = /(^|\/)(\.env(\.[A-Za-z0-9_.-]+)?|env\.[A-Za-z0-9_.-]+)$/;
/** 运维 shell 脚本：仅限 scripts/ 与 docker/ 目录内（含 docker/<svc>/ 一层子目录；
 *  其余 *.sh 是 dev 测试/工具脚本，不属于 OPS）。 */
const SHELL_RE = /(^|\/)(scripts|docker)(\/[^/]+)?\/[^/]+\.sh$/;
/** docker/<svc>/ 下除 Dockerfile 外的配置文件（conf.d/init.sql/migrations…）。 */
const DOCKER_SVC_RE = /^docker\/[A-Za-z0-9_.-]+\//;

/**
 * 按约定表分析单个文件。返回 null 表示该文件不在 OPS 约定范围内。
 * @param relPath 相对项目根的路径（posix 风格）
 * @param absPath 绝对路径（用于读取内容）
 */
export function analyzeOpsFile(relPath: string, absPath: string): OpsFileAnalysis | null {
  if (TEST_SEGMENT_RE.test(relPath)) return null;
  if (COMPOSE_RE.test(relPath)) return analyzeCompose(relPath, absPath);
  if (DOCKERFILE_RE.test(relPath)) return analyzeDockerfile(relPath, absPath);
  if (ENV_RE.test(relPath)) return analyzeEnv(relPath, absPath);
  if (SHELL_RE.test(relPath)) return analyzeShell(relPath, absPath);
  if (DOCKER_SVC_RE.test(relPath)) return analyzeConfig(relPath, absPath);
  return null;
}

/* ---------- 各模式实现 ---------- */

function analyzeCompose(relPath: string, absPath: string): ComposeAnalysis {
  const out: ComposeAnalysis = { kind: "compose", services: {}, namedVolumes: [], namedNetworks: [] };
  let doc: unknown;
  try {
    doc = parseYaml(readFileSync(absPath, "utf-8"));
  } catch (err) {
    out.parseError = (err as Error).message;
    return out;
  }
  if (doc === null || typeof doc !== "object") return out;
  const root = doc as Record<string, unknown>;

  const services = root.services;
  if (services && typeof services === "object") {
    for (const [name, raw] of Object.entries(services as Record<string, unknown>)) {
      const svc = (raw ?? {}) as Record<string, unknown>;
      out.services[name] = {
        image: typeof svc.image === "string" ? svc.image : undefined,
        build: svc.build ?? undefined,
        ports: svc.ports ?? undefined,
        volumes: svc.volumes ?? undefined,
        environment: svc.environment ?? undefined,
        depends_on: svc.depends_on ?? undefined,
        restart: typeof svc.restart === "string" ? svc.restart : undefined,
        networks: svc.networks ?? undefined,
      };
    }
  }
  if (root.volumes && typeof root.volumes === "object") {
    out.namedVolumes = Object.keys(root.volumes as Record<string, unknown>);
  }
  if (root.networks && typeof root.networks === "object") {
    out.namedNetworks = Object.keys(root.networks as Record<string, unknown>);
  }
  return out;
}

function dockerRole(relPath: string): string {
  const parent = basename(dirname(relPath));
  return parent && parent !== "." ? `docker_${parent}` : "docker";
}

function analyzeDockerfile(relPath: string, absPath: string): DockerfileAnalysis {
  const content = readFileSync(absPath, "utf-8");
  const froms: ComposeFrom[] = [];
  for (const m of content.matchAll(/^FROM\s+(\S+)(?:\s+AS\s+(\S+))?/gim)) {
    froms.push({ image: m[1], as: m[2] ?? undefined });
  }
  const expose = [
    ...new Set(
      [...content.matchAll(/^EXPOSE\s+([^\s\\]+)/gim)]
        .map((m) => m[1].split("/")[0])
        .map((p) => parseInt(p, 10))
        .filter((n) => Number.isFinite(n)),
    ),
  ];
  const envs = [
    ...new Set(
      [...content.matchAll(/^ENV\s+([A-Za-z_][A-Za-z0-9_]*)/gim)].map((m) => m[1]),
    ),
  ];
  const grab = (directive: string): string | undefined => {
    const m = content.match(new RegExp(`^${directive}\\s+(.+)$`, "m"));
    if (!m) return undefined;
    return m[1].replace(/\\\s*$/, "").trim();
  };
  return {
    kind: "dockerfile",
    role: dockerRole(relPath),
    froms,
    expose,
    envs,
    entrypoint: grab("ENTRYPOINT"),
    cmd: grab("CMD"),
  };
}

function analyzeEnv(relPath: string, absPath: string): EnvAnalysis {
  const keys: string[] = [];
  for (const line of readFileSync(absPath, "utf-8").split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l.startsWith("#") || l.startsWith("export ")) continue;
    const eq = l.indexOf("=");
    if (eq <= 0) continue;
    const key = l.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (!keys.includes(key)) keys.push(key);
  }
  return { kind: "env", keys };
}

function analyzeShell(relPath: string, absPath: string): ShellScriptAnalysis {
  const content = readFileSync(absPath, "utf-8");
  const firstLine = content.split(/\r?\n/, 1)[0] ?? "";
  return {
    kind: "shell-script",
    shebang: firstLine.startsWith("#!") ? firstLine : undefined,
    functions: [...content.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*\(\s*\)\s*\{/gm)].map(
      (m) => m[1],
    ),
    exports: [...new Set([...content.matchAll(/^\s*export\s+([A-Za-z_][A-Za-z0-9_]*)/gm)].map((m) => m[1]))],
  };
}

function analyzeConfig(relPath: string, absPath: string): ConfigFileAnalysis {
  const content = readFileSync(absPath, "utf-8");
  return {
    kind: "config",
    role: dockerRole(relPath),
    bytes: Buffer.byteLength(content, "utf-8"),
    lines: content.split(/\r?\n/).length,
  };
}

/**
 * 约定 role 名（供 RAG 摄取层复用，与 index.json 的 role 对齐）。
 * 与 analyzeOpsFile 同规则：测试目录段/scripts-docker 之外的 *.sh → null
 * （它们不是运维文件，role 应由结构规则按 test_* 推断）。
 */
export function opsRole(relPath: string): string | null {
  if (TEST_SEGMENT_RE.test(relPath)) return null;
  if (COMPOSE_RE.test(relPath)) return "docker_compose";
  if (DOCKERFILE_RE.test(relPath)) return dockerRole(relPath);
  if (ENV_RE.test(relPath)) return "docker_env";
  if (SHELL_RE.test(relPath)) {
    // 目录语义优先：docker/<svc>/ 下的脚本是服务的一部分（docker_<svc>，
    // 与 index.json 现状一致）；scripts/ 下才是通用部署脚本。
    return /(^|\/)docker\//.test(relPath) ? dockerRole(relPath) : "deploy_script";
  }
  if (DOCKER_SVC_RE.test(relPath)) return dockerRole(relPath);
  return null;
}
