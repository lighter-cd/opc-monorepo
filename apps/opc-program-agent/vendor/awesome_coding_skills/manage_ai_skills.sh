#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$SCRIPT_DIR"

usage() {
  cat <<'EOF'
Usage:
  ./manage_ai_skills.sh set <cn|en> [assistant ...]
  ./manage_ai_skills.sh switch <cn|en> [assistant ...]
  ./manage_ai_skills.sh clear [assistant ...]
  ./manage_ai_skills.sh status [assistant ...]

Examples:
  ./manage_ai_skills.sh set cn
  ./manage_ai_skills.sh switch en claude codex
  ./manage_ai_skills.sh clear
  ./manage_ai_skills.sh status

Notes:
  - The script creates a symlink at each assistant's "skills" directory.
  - Existing non-symlink directories are backed up before switching.
EOF
}

resolve_lang_dir() {
  case "$1" in
    cn|zh|zh-cn|中文)
      echo "$REPO_ROOT/skills_cn"
      ;;
    en|eng|en-us|英文|english)
      echo "$REPO_ROOT/skills_en"
      ;;
    *)
      echo "Unsupported language: $1" >&2
      exit 1
      ;;
  esac
}

assistant_home() {
  case "$1" in
    claude)
      echo "${CLAUDE_HOME:-$HOME/.claude}"
      ;;
    codex)
      echo "${CODEX_HOME:-$HOME/.codex}"
      ;;
    codebuddy)
      echo "${CODEBUDDY_HOME:-$HOME/.codebuddy}"
      ;;
    reasonix)
      echo "${REASONIX_HOME:-$HOME/.reasonix}"
      ;;
    *)
      echo "Unsupported assistant: $1" >&2
      exit 1
      ;;
  esac
}

backup_existing_dir() {
  local target_dir="$1"
  if [ -L "$target_dir" ]; then
    rm -f "$target_dir"
    return 0
  fi

  if [ -e "$target_dir" ]; then
    if [ -d "$target_dir" ]; then
      local backup_dir="${target_dir}.bak.$(date +%Y%m%d%H%M%S)"
      mv "$target_dir" "$backup_dir"
      echo "Backed up existing directory to $backup_dir" >&2
      return 0
    fi

    rm -f "$target_dir"
    return 0
  fi

  return 0
}

restore_backup_dir() {
  local target_dir="$1"
  local parent_dir
  parent_dir="$(dirname "$target_dir")"

  if [ -L "$target_dir" ]; then
    rm -f "$target_dir"
  fi

  if [ -e "$target_dir" ]; then
    return 0
  fi

  local latest_backup
  latest_backup="$(find "$parent_dir" -maxdepth 1 -mindepth 1 -type d -name "$(basename "$target_dir").bak.*" 2>/dev/null | sort | tail -n 1 || true)"
  if [ -n "$latest_backup" ] && [ -d "$latest_backup" ]; then
    mv "$latest_backup" "$target_dir"
    echo "Restored backup directory to $target_dir" >&2
  fi
}

apply_link() {
  local assistant="$1"
  local target_dir="$2"
  local home_dir
  home_dir="$(assistant_home "$assistant")"
  local skills_dir="$home_dir/skills"

  mkdir -p "$home_dir"

  if [ -e "$skills_dir" ] || [ -L "$skills_dir" ]; then
    backup_existing_dir "$skills_dir"
  fi

  ln -s "$target_dir" "$skills_dir"
  echo "[$assistant] linked $skills_dir -> $target_dir"
}

clear_link() {
  local assistant="$1"
  local home_dir
  home_dir="$(assistant_home "$assistant")"
  local skills_dir="$home_dir/skills"

  if [ -L "$skills_dir" ]; then
    rm -f "$skills_dir"
    echo "[$assistant] removed symlink $skills_dir"
  elif [ -e "$skills_dir" ]; then
    echo "[$assistant] exists but is not a symlink: $skills_dir"
  else
    echo "[$assistant] no skills link found"
  fi

  if [ ! -e "$skills_dir" ]; then
    restore_backup_dir "$skills_dir"
  fi
}

show_status() {
  local assistant="$1"
  local home_dir
  home_dir="$(assistant_home "$assistant")"
  local skills_dir="$home_dir/skills"

  if [ -L "$skills_dir" ]; then
    local target
    target="$(readlink "$skills_dir" || true)"
    echo "[$assistant] symlink -> $target"
  elif [ -d "$skills_dir" ]; then
    echo "[$assistant] directory exists: $skills_dir"
  else
    echo "[$assistant] not configured"
  fi
}

main() {
  if [ $# -lt 1 ]; then
    usage
    exit 1
  fi

  local action="$1"
  shift || true

  local selected_lang=""
  local assistants=()

  case "$action" in
    set|switch)
      if [ $# -lt 1 ]; then
        echo "Missing language argument" >&2
        usage
        exit 1
      fi
      selected_lang="$1"
      shift || true
      if [ $# -gt 0 ]; then
        assistants=("$@")
      else
        assistants=(claude codex codebuddy reasonix)
      fi
      ;;
    clear|status)
      if [ $# -gt 0 ]; then
        assistants=("$@")
      else
        assistants=(claude codex codebuddy reasonix)
      fi
      ;;
    *)
      usage
      exit 1
      ;;
  esac

  local target_dir=""
  if [ "$action" = "set" ] || [ "$action" = "switch" ]; then
    target_dir="$(resolve_lang_dir "$selected_lang")"
    if [ ! -d "$target_dir" ]; then
      echo "Target skills directory does not exist: $target_dir" >&2
      exit 1
    fi
  fi

  for assistant in "${assistants[@]}"; do
    case "$action" in
      set|switch)
        apply_link "$assistant" "$target_dir"
        ;;
      clear)
        clear_link "$assistant"
        ;;
      status)
        show_status "$assistant"
        ;;
    esac
  done
}

main "$@"
