#!/usr/bin/env bash
# cert-verify.sh — verify the SDKWork certificate inventory.
#
# Authority: CERTIFICATE_SPEC.md sections 2, 3, 6, and 11.
# Checks SAN coverage, key match, fullchain, meta.json, expiry, and fixed
# symlinks. Use --require-wildcard for a platform base-domain inventory.
#
# Examples:
#   bin/cert-verify.sh --certs-root /etc/sdkwork/certs --require-wildcard
#   bin/cert-verify.sh --certs-root /etc/sdkwork/certs --coverage-key sdkwork.com

set -euo pipefail

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec node "$SCRIPT_DIR/../tools/certificates/verify.mjs" "$@"
