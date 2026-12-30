#!/bin/sh
# 下載角色的來源模型到 data/anime/（不提交）：pixiv 的 VRoid 官方範例 AvatarSample_A、AvatarSample_C
# 使用條件：可商用、可修改、可再散布、不用標示；不可用於仇恨或反社會用途，也不可暗示 pixiv 背書
set -e
cd "$(dirname "$0")/.."
mkdir -p data/anime
for n in A C; do
  curl -fsSL -o data/anime/AvatarSample_$n.vrm https://raw.githubusercontent.com/madjin/vrm-samples/e16eb187100149a315ad92c3c9968f1d5baa6c7d/vroid/stable/AvatarSample_$n.vrm
done
echo "完成：data/anime"
