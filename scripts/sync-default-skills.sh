#!/usr/bin/env bash
# 从 binbinao/mattpocock-skills-zh-CN 同步默认技能到 .agents/skills，并刷新 .agents/skills.manifest.json。
# 用法: scripts/sync-default-skills.sh [git ref，默认 main]
set -euo pipefail
cd "$(dirname "$0")/.."
ref="${1:-main}"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
git clone --depth=1 --branch "$ref" https://github.com/binbinao/mattpocock-skills-zh-CN "$tmp/src" -q
rm -rf .agents/skills && mkdir -p .agents/skills
for p in $(jq -r '.skills[]' "$tmp/src/.claude-plugin/plugin.json"); do cp -r "$tmp/src/$p" .agents/skills/; done
jq -n --arg c "$(git -C "$tmp/src" rev-parse HEAD)" --arg v "$(jq -r .version "$tmp/src/.claude-plugin/plugin.json")" \
  --argjson s "$(jq -c '[.skills[]|split("/")|last]|sort' "$tmp/src/.claude-plugin/plugin.json")" \
  '{source:"binbinao/mattpocock-skills-zh-CN",commit:$c,version:$v,skills:$s}' > .agents/skills.manifest.json
echo "synced $(ls .agents/skills | wc -l) skills @ $ref"
