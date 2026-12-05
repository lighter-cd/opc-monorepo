/**
 * Recursive project file-tree scanning with filtering.
 * Used by InitializerAgent for structure calibration.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export interface FileNode {
  path: string; // relative to root, posix-style
  isDir: boolean;
  size: number;
  ext: string;
}

export const DEFAULT_EXCLUDES = [
  "node_modules", ".git", ".ai", "dist", "build", "coverage",
  ".venv", "vendor", ".idea", ".vscode", "__pycache__",
  "miniprogram_npm", // 微信小程序 npm 构建产物，等同 node_modules
  ".aiignore", // 项目级忽略清单（配置类文件，本身不进入分析）
];

export interface ScanOptions {
  exclude?: string[];
  maxDepth?: number;
  includeExts?: string[];
}

/** Recursively scan a project tree into a flat FileNode list. */
export function scanProjectTree(
  rootPath: string,
  options: ScanOptions = {},
): FileNode[] {
  const exclude = options.exclude ?? DEFAULT_EXCLUDES;
  const maxDepth = options.maxDepth ?? 8;
  const includeExts = options.includeExts; // undefined = all extensions
  const nodes: FileNode[] = [];

  const walk = (dir: string, depth: number): void => {
    if (depth > maxDepth) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (exclude.includes(entry)) continue;
      const abs = join(dir, entry);
      let isDir: boolean;
      let size = 0;
      try {
        const st = statSync(abs);
        isDir = st.isDirectory();
        size = st.size;
      } catch {
        continue; // broken symlink or unreadable
      }
      const rel = relative(rootPath, abs).split(sep).join("/");
      const ext = isDir ? "" : extnameOf(entry);
      if (!isDir && includeExts && !includeExts.includes(ext)) continue;
      nodes.push({ path: rel, isDir, size, ext });
      if (isDir) walk(abs, depth + 1);
    }
  };

  if (!existsSync(rootPath)) return [];
  walk(rootPath, 0);
  return nodes;
}

/** List of actual relative paths (files only) under a root. */
export function scanFiles(rootPath: string, options?: ScanOptions): string[] {
  return scanProjectTree(rootPath, options)
    .filter((n) => !n.isDir)
    .map((n) => n.path);
}

/**
 * Match a skill's expected pattern (e.g. "src/routes.php" or "src/Action")
 * against the actual tree. Returns the actual path, or null if not found.
 * Supports exact match, directory prefix match, and suffix match.
 */
export function matchStructure(
  tree: FileNode[],
  expectedPattern: string,
): string | null {
  const norm = expectedPattern.replace(/^\/+/, "");

  // 1. Exact path match (file or dir).
  const exact = tree.find(
    (n) => n.path === norm || n.path.startsWith(`${norm}/`),
  );
  if (exact) return exact.isDir ? norm : exact.path;

  // 2. Suffix match — the convention may be nested differently
  //    (e.g. expected "src/Action" but actual "app/Handlers/Action").
  const parts = norm.split("/");
  const tail = parts[parts.length - 1];
  // 目录 suffix：expected "src/Action" -> actual "app/Handlers/Action"
  const dirSuffix = tree.find(
    (n) => n.isDir && n.path.endsWith(`/${tail}`),
  );
  if (dirSuffix) return dirSuffix.path;
  // 文件 suffix：expected "public/index.php" -> actual "src/public/index.php"
  const fileSuffix = tree.find(
    (n) => !n.isDir && n.path.endsWith(`/${tail}`),
  );
  if (fileSuffix) return fileSuffix.path;

  return null;
}

function extnameOf(file: string): string {
  const idx = file.lastIndexOf(".");
  return idx > 0 ? file.slice(idx) : "";
}
