#!/bin/bash
distro="${WSL_DISTRO_NAME}"
[ -z "$distro" ] && { echo "错误：非WSL环境" >&2; exit 1; }

current_path=$(pwd)
relative="${current_path#/}"
win_backslash="\\\\wsl$\\$distro\\${relative//\//\\}"
win_slash="//wsl.localhost/$distro$current_path"

echo "【推荐】$win_backslash"
echo "【备用】$win_slash"