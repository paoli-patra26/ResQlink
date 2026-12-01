#!/bin/sh
set -e
REPO_ROOT="$(git rev-parse --show-toplevel)"
chmod +x "$REPO_ROOT/.githooks/prepare-commit-msg" "$REPO_ROOT/.githooks/commit-msg"
git -C "$REPO_ROOT" config core.hooksPath .githooks
echo "Installed wHACKiest Git hooks (core.hooksPath=.githooks)."
