#!/usr/bin/env bash
# cert-renew.sh — daily renewal check for one coverage key.
#
# Authority: CERTIFICATE_SPEC.md sections 5, 6.2, 6.4, 6.5, and 6.7.
# Thin wrapper around tools/certificates/renew.sh (the host worker). It
# runs on the host as root, never in a container, and never issues while a
# live generation is not due.
#
# Examples:
#   bin/cert-renew.sh --coverage-key birdcoder.com \
#       --email ops@birdcoder.com --dns-provider tencentcloud
#   bin/cert-renew.sh --coverage-key birdcoder.com --email ops@birdcoder.com --dry-run

set -euo pipefail

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec sh "$SCRIPT_DIR/../tools/certificates/renew.sh" "$@"
