#!/usr/bin/env bash
# Installs the pinned bundler beside this script when it is missing.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -f "${here}/node_modules/esbuild/package.json" ]] ||
    [[ "$(node -p "require('${here}/node_modules/esbuild/package.json').version")" != "$(node -p "require('${here}/package.json').devDependencies.esbuild")" ]]; then
  npm ci --prefix "${here}" --no-audit --no-fund --loglevel=error
fi
