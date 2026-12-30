#!/bin/sh
# 下載人物建模要用的東西到 data/human/（不提交）：
#   mpfb/    MPFB 2（MakeHuman 的 Blender 外掛，GitHub）
#   assets/  MakeHuman 隨附的膚質、髮型、眼睛、衣服。官方聲明這些素材以 CC0 釋出（makehuman 的 LICENSE.md C 節）
set -e
cd "$(dirname "$0")/.."
D=data/human
mkdir -p $D/tmp $D/ub/extensions/user_default
curl -fsSL -o $D/tmp/mpfb.tgz https://codeload.github.com/makehumancommunity/mpfb2/tar.gz/refs/heads/master
curl -fsSL -o $D/tmp/mh.deb http://archive.ubuntu.com/ubuntu/pool/universe/m/makehuman/makehuman-data_1.1.1-1_all.deb
mkdir -p $D/tmp/mp $D/tmp/mh
tar xzf $D/tmp/mpfb.tgz -C $D/tmp/mp --strip-components=1
if command -v dpkg-deb >/dev/null; then dpkg-deb -x $D/tmp/mh.deb $D/tmp/mh; else (cd $D/tmp/mh && ar x ../mh.deb && tar xf data.tar.*); fi
rm -rf $D/ub/extensions/user_default/mpfb $D/assets
mv $D/tmp/mp/src/mpfb $D/ub/extensions/user_default/mpfb
mv $D/tmp/mh/usr/share/makehuman/data $D/assets
rm -rf $D/tmp
echo "完成：$D"
