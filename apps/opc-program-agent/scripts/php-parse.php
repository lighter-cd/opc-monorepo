<?php
/**
 * php-parse.php — 批量 PHP 符号提取（nikic/php-parser）。
 *
 * 用法（容器内）:
 *   php /app/php-parse.php < /tmp/files.txt
 *   files.txt 每行一个相对挂载根的文件路径；输出单个 JSON 对象：
 *   { "<relPath>": { "language": "php", "symbols": [ParsedSymbol...] } }
 *
 * ParsedSymbol:
 *   {
 *     "namespace": "App\\Service",
 *     "class": "AuthService",          // 类/接口/trait 节点
 *     "function": "authenticate",      // 方法/顶层函数节点
 *     "kind": "class|interface|trait|method|function",
 *     "visibility": "public|protected|private",
 *     "static": bool,
 *     "imports": ["App\\Repository\\UserRepository"],
 *     "startLine": 30,
 *     "endLine": 58,
 *     "docblock": "用户凭证校验，签发 JWT token。"   // 首句（@param 之前）
 *   }
 *
 * 同一节点可能是「类」也可能是「类内方法」：类节点带 class 字段，
 * 方法节点带 function + class 字段（所属类）。顶层函数只带 function。
 */

require __DIR__ . '/vendor/autoload.php';

use PhpParser\ParserFactory;
use PhpParser\Node;
use PhpParser\NodeTraverser;
use PhpParser\NodeVisitorAbstract;
use PhpParser\PrettyPrinter\Standard;

$stdin = stream_get_contents(STDIN);
$files = array_values(array_filter(array_map('trim', explode("\n", $stdin))));
if ($files === []) {
    fwrite(STDERR, "no files on stdin\n");
    exit(1);
}

$parser = (new ParserFactory())->createForNewestSupportedVersion();
$result = [];
$base = getenv('WORKSPACE') ?: '/workspace';

foreach ($files as $relPath) {
    $full = $relPath[0] === '/' ? $relPath : $base . '/' . $relPath;
    if (!is_file($full)) {
        fwrite(STDERR, "file not found: $full\n");
        continue;
    }
    $code = file_get_contents($full);
    if ($code === false) continue;

    try {
        $ast = $parser->parse($code);
    } catch (PhpParser\Error $e) {
        fwrite(STDERR, "parse error in $relPath: " . $e->getMessage() . "\n");
        continue;
    }
    if ($ast === null) continue;

    $symbols = [];
    $imports = [];
    $namespace = "";

    $visitor = new class($symbols) extends NodeVisitorAbstract {
        public array $symbols;
        public array $imports = [];
        public string $namespace = "";
        /** 当前所在的类/接口/trait（方法节点归属；匿名类也计入）。 */
        public string $currentClass = "";

        public function __construct(&$symbols) { $this->symbols = &$symbols; }

        public function enterNode(Node $node) {
            if ($node instanceof Node\Stmt\Namespace_) {
                $this->namespace = $node->name ? $node->name->toString() : "";
                return null;
            }
            if ($node instanceof Node\Stmt\UseUse) {
                $this->imports[] = $node->name->toString();
                return null;
            }
            if ($node instanceof Node\Stmt\ClassLike) {
                $name = $node->name ? $node->name->toString() : "(anonymous)";
                $this->currentClass = $name;
                $this->symbols[] = $this->mk(
                    $node,
                    [
                        "class" => $name,
                        "kind" => $node instanceof Node\Stmt\Interface_ ? "interface"
                                : ($node instanceof Node\Stmt\Trait_ ? "trait" : "class"),
                    ],
                );
                return null;
            }
            if ($node instanceof Node\Stmt\ClassMethod) {
                $this->symbols[] = $this->mk($node, [
                    "class" => $this->currentClass, // 方法归属的类（注释声明过但此前漏实现）
                    "function" => $node->name->toString(),
                    "kind" => "method",
                    "visibility" => $node->isPublic() ? "public"
                        : ($node->isProtected() ? "protected" : "private"),
                    "static" => $node->isStatic(),
                ]);
                return null;
            }
            if ($node instanceof Node\Stmt\Function_) {
                $this->symbols[] = $this->mk($node, [
                    "function" => $node->name->toString(),
                    "kind" => "function",
                    "visibility" => "public",
                    "static" => false,
                ]);
                return null;
            }
            return null;
        }

        public function leaveNode(Node $node) {
            if ($node instanceof Node\Stmt\ClassLike) {
                $this->currentClass = ""; // 离开类体后清除归属
            }
            return null;
        }

        private function mk(Node $node, array $extra): array {
            $doc = $node->getDocComment();
            return array_merge(
                [
                    "namespace" => $this->namespace,
                    "imports" => array_values(array_unique($this->imports)),
                    "startLine" => $node->getStartLine(),
                    "endLine" => $node->getEndLine(),
                    "docblock" => $doc ? self::docblockFirstSentence($doc->getText()) : "",
                ],
                $extra,
            );
        }

        /** 提取 docblock 首句：去掉 /** 外壳与 @tag 行，取第一段自然语言。 */
        private static function docblockFirstSentence(string $raw): string {
            $lines = preg_split('/\r?\n/', $raw);
            $text = [];
            foreach ($lines as $line) {
                $l = trim($line);
                $l = preg_replace('/^\/\*\*?|\*\/$/', '', $l);
                $l = ltrim($l, "* \t");
                if ($l === "" || str_starts_with($l, "@")) continue;
                $text[] = $l;
            }
            $joined = implode(" ", $text);
            // 首句：以 。/！/？/./!/? 截断（单行注释 `/** 摘要 */` 去外壳后
            // 会残留尾部空格，统一 trim）
            if (preg_match('/^(.+?[。！？.!?])(\s|$)/u', $joined, $m)) {
                return trim($m[1]);
            }
            return trim(mb_substr($joined, 0, 120));
        }
    };

    $traverser = new NodeTraverser();
    $traverser->addVisitor($visitor);
    $traverser->traverse($ast);

    // 类节点不展开 imports 冗余 —— 精简：只保留本文件的 use 声明（已去重）
    $result[$relPath] = [
        "language" => "php",
        "symbols" => $visitor->symbols,
    ];
}

echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), "\n";
