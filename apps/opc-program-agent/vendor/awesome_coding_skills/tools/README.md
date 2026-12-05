# Skill Trigger Testing Tools

Drop-in replacements for skill-creator's `run_eval.py` and `run_loop.py` that
use **real Skill tool detection** instead of the command-file mechanism.

## Why these exist

The official skill-creator scripts (`scripts/run_eval.py`) test skill triggering
by creating temporary command files in `.claude/commands/` and checking whether
the model reads them. This works well with Claude models but **does not work with
DeepSeek, GLM, or other non-Claude models** — those models ignore ephemeral
command files but correctly invoke real installed skills via the `Skill` tool.

These scripts detect `Skill(skill="<name>")` invocations directly in the
`claude -p` stream output, which works with any model.

## Usage

```bash
cd /root/projects/AICodingAssistant
SC=/root/.claude/plugins/cache/claude-plugins-official/skill-creator/unknown/skills/skill-creator

# Single evaluation (22 queries × 3 runs)
CLAUDECODE= PYTHONPATH="$SC" python3 tools/run_eval_real.py \
  --eval-set skills_cn/<skill>/evals/trigger_evals.json \
  --skill-path skills_cn/<skill> \
  --runs-per-query 3 \
  --num-workers 6 \
  --timeout 120 \
  --verbose

# Optimization loop (eval → improve → repeat, up to 5 iterations)
CLAUDECODE= PYTHONPATH="$SC" python3 tools/run_loop_real.py \
  --eval-set skills_cn/<skill>/evals/trigger_evals.json \
  --skill-path skills_cn/<skill> \
  --model deepseek-v4-pro \
  --max-iterations 5 \
  --runs-per-query 3 \
  --num-workers 6 \
  --timeout 120 \
  --report none \
  --verbose
```

## Prerequisites

- `PYTHONPATH` must point to the skill-creator directory (for `scripts.utils` imports)
- `CLAUDECODE=` clears the parent session marker (required when running `claude -p` inside Claude Code)
- The skill being tested **must be installed** (via `~/.claude/skills` symlink or `.claude/skills/`)
- `--model` should match the model your Claude Code uses (check with: `claude config list` or the `ANTHROPIC_MODEL` env var)

## Differences from official scripts

| | Official (`scripts/run_eval.py`) | These (`tools/run_eval_real.py`) |
|---|---|---|
| Detection mechanism | Watches for command-file references in `Skill`/`Read` tool calls | Watches for real `Skill(skill="<name>")` invocations |
| Creates temp files? | Yes — `.claude/commands/<name>-skill-<uuid>.md` | No |
| Requires skill installed? | No (isolates via command file) | Yes |
| Works with Claude? | ✅ | ✅ |
| Works with DeepSeek/GLM? | ❌ (massive false negatives) | ✅ |

## Files

- `run_eval_real.py` — Single-pass trigger evaluation (replaces `scripts/run_eval.py`)
- `run_loop_real.py` — Iterative description optimization loop (replaces `scripts/run_loop.py`)

## Related

- Trigger eval sets: `skills_cn/<skill>/evals/trigger_evals.json`
- Test results (temporary): `<skill>-workspace/` (gitignored)
