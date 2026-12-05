/**
 * 解析器架构 — 可插拔符号提取。
 *
 * 现状层（RAG）只依赖解析器提取的确定性符号（零 LLM、零幻觉），
 * 与技能（规范层）完全解耦。解析器按项目规模演进：
 *   正则默认（多语言）→ PHP 专有（nikic/php-parser，容器执行）→ 更多语言专有
 */

/** 单个符号（类 / 方法 / 顶层函数 / 接口 / trait / 脚本）。 */
export interface ParsedSymbol {
  /** 命名空间（PHP）或模块路径（TS/JS，取文件相对目录）。 */
  namespace?: string;
  /** 所属类名（方法节点）；类/接口/trait 节点为自身名称。 */
  class?: string;
  /** 函数/方法名（类节点、script 节点无此字段；script 节点用 docblock 描述自身）。 */
  function?: string;
  kind: "class" | "interface" | "trait" | "method" | "function" | "script";
  /** 仅 method/function 节点存在；类/接口/trait/script 节点无此字段。 */
  visibility?: "public" | "protected" | "private";
  /** 仅 method 节点有意义（static 方法）；类节点/顶层函数/script 恒 false。 */
  static: boolean;
  /** 文件级导入声明（use / import / source 依赖）。 */
  imports: string[];
  /** 仅 script 节点（shell 测试/工具脚本）：检测到的端点调用（METHOD /path 形式）。 */
  endpoints?: string[];
  startLine: number;
  endLine: number;
  /** PHPDoc / JSDoc / 注释块首句（零 LLM 摘要的来源）；无注释则为 ""。 */
  docblock: string;
  /**
   * LLM 推断摘要（backfill-summaries.ts 生成）。源码注释不全（docblock 为 "")
   * 时的补充步骤产物，与确定性的 docblock 分离——消费语义 `docblock || summary`，
   * 重跑 static-analysis.ts 不会覆盖此字段（runner 按符号身份保留）。
   */
  summary?: string;
}

export interface ParseResult {
  language: string; // "php" | "typescript" | "dockerfile" | "shell" | ...
  symbols: ParsedSymbol[];
}

/**
 * 解析器接口。返回 null 表示不识别此文件类型，
 * 调用方降级到下一个 parser（registry 兜底）。
 */
export interface Parser {
  readonly name: string;
  parse(filePath: string, content: string): ParseResult | null;
}
