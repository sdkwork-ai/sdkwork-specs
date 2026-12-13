#!/usr/bin/env bash
# cert-generate.sh — issue or import a certificate into the SDKWork inventory.
#
# Authority: CERTIFICATE_SPEC.md sections 2, 3, 5, and 6.
# This is a thin operator wrapper around tools/certificates/generate.mjs. It
# runs ACME on the host (never in a container), publishes a new immutable
# generation, and prints the reload command.
#
# Examples:
#   bin/cert-generate.sh --domain '*.sdkwork.com' --ca acme \
#       --email ops@example.com --dns-provider cloudflare
#
#   bin/cert-generate.sh --domain '*.example.com' --ca self-signed \
#       --certs-root "$HOME/.sdkwork/certs"

set -euo pipefail

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec node "$SCRIPT_DIR/../tools/certificates/generate.mjs" "$@"
