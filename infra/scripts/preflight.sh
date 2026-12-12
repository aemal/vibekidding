#!/usr/bin/env bash
set -euo pipefail
command -v python3 >/dev/null || { printf '%s\n' 'Python 3 is required for deployment preflight.' >&2; exit 1; }
exec python3 "$(dirname "$0")/preflight.py" "$@"
