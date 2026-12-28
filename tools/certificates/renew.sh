#!/bin/sh
# renew.sh — SDKWork certificate renewal worker (host side, CERTIFICATE_SPEC.md
# sections 5, 6.2, 6.4, 6.5, 6.7).
#
# One invocation is one daily check for one coverage key:
#   1. Take the coverage-key lock (<key>/.lock, flock); skip if another
#      worker already holds it.
#   2. Skip when `meta.json` `renewAfter` is still in the future (unless
#      --force), and skip while a failure backoff is pending (section 6.2:
#      30m -> 1h -> 2h -> 4h -> 6h, at most 5 attempts per day).
#   3. Source the DNS provider credentials from
#      <certs-root>/_acme/dns/<provider>.secret (`0600`, dotenv form), then
#      issue a new generation through generate.mjs with a persistent lego
#      storage path (the ACME account is created once and reused).
#   4. Probe the local edge with SNI and compare the presented leaf
#      fingerprint with meta.json; on mismatch roll `current` back to the
#      previous generation, reload, and record a failure.
#   5. On success reset the backoff state and prune generations beyond the
#      active generation plus the two previous ones (section 6.7).
#
# Required (flag or environment):
#   --coverage-key / SDKWORK_CERT_COVERAGE_KEY
#   --email        / SDKWORK_CERT_EMAIL
# Defaults:
#   --domain        *.${coverage-key}   (or SDKWORK_CERT_DOMAIN)
#   --dns-provider  tencentcloud         (or SDKWORK_CERT_DNS_PROVIDER)
#   --certs-root    $SDKWORK_CERTS_DIR or /etc/sdkwork/certs
#   --lego-path     <certs-root>/_acme/accounts/letsencrypt
#   --probe-host    api.${coverage-key} for a wildcard domain, else the
#                   exact domain (or SDKWORK_CERT_PROBE_HOST). The probe
#                   SNI MUST be a COVERED host: an apex SNI against a
#                   wildcard-only (--no-apex) certificate is not covered,
#                   so the edge answers with its default-server
#                   certificate and the fingerprint comparison false-
#                   mismatches (CERTIFICATE_SPEC.md section 6.5).
#
# The worker runs on the host (root), never in a container. Install it with
# the systemd units in tools/certificates/systemd/ (daily timer with a
# randomized delay) and override the Environment= values per host.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
GENERATE="$SCRIPT_DIR/generate.mjs"
[ -f "$GENERATE" ] || { echo "renew: generate.mjs not found next to renew.sh ($GENERATE)" >&2; exit 2; }
command -v node >/dev/null 2>&1 || { echo "renew: node is required on PATH" >&2; exit 2; }
command -v flock >/dev/null 2>&1 || { echo "renew: flock (util-linux) is required on PATH" >&2; exit 2; }

COVERAGE_KEY="${SDKWORK_CERT_COVERAGE_KEY:-}"
DOMAIN="${SDKWORK_CERT_DOMAIN:-}"
EMAIL="${SDKWORK_CERT_EMAIL:-}"
DNS_PROVIDER="${SDKWORK_CERT_DNS_PROVIDER:-tencentcloud}"
CERTS_ROOT="${SDKWORK_CERTS_DIR:-/etc/sdkwork/certs}"
LEGO_PATH=""
DNS_RESOLVERS="${SDKWORK_CERT_DNS_RESOLVERS:-}"
PROBE_HOST="${SDKWORK_CERT_PROBE_HOST:-}"
PROBE_PORT="${SDKWORK_CERT_PROBE_PORT:-443}"
FORCE=0
DRY_RUN=0
STAGING=0
NO_PROBE=0
NO_APEX=0
[ "${SDKWORK_CERT_NO_APEX:-0}" = "1" ] && NO_APEX=1

while [ $# -gt 0 ]; do
  case "$1" in
    --coverage-key) COVERAGE_KEY=$2; shift 2 ;;
    --domain) DOMAIN=$2; shift 2 ;;
    --email) EMAIL=$2; shift 2 ;;
    --dns-provider) DNS_PROVIDER=$2; shift 2 ;;
    --certs-root) CERTS_ROOT=$2; shift 2 ;;
    --lego-path) LEGO_PATH=$2; shift 2 ;;
    --dns-resolvers) DNS_RESOLVERS=$2; shift 2 ;;
    --probe-host) PROBE_HOST=$2; shift 2 ;;
    --probe-port) PROBE_PORT=$2; shift 2 ;;
    --force) FORCE=1; shift ;;
    --no-apex) NO_APEX=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --staging) STAGING=1; shift ;;
    --no-probe) NO_PROBE=1; shift ;;
    --help|-h)
      echo "Usage: renew.sh --coverage-key <key> --email <addr> [options]"
      echo "  --domain <name>        certificate domain (default: *.${COVERAGE_KEY:-<key>})"
      echo "  --dns-provider <name>  lego DNS provider (default: tencentcloud)"
      echo "  --certs-root <dir>     inventory root (default: /etc/sdkwork/certs)"
      echo "  --lego-path <dir>      persistent lego storage (default: <certs-root>/_acme/accounts/letsencrypt)"
      echo "  --dns-resolvers <list> lego --dns.resolvers value"
      echo "  --probe-host <host>    SNI host for the post-reload probe (default: api.<coverage-key>"
      echo "                         for a wildcard, else the exact domain; or SDKWORK_CERT_PROBE_HOST)"
      echo "  --probe-port <port>    edge port for the probe (default: 443)"
      echo "  --no-apex              do not add the apex SAN to a wildcard certificate"
      echo "  --force                request a new ACME certificate even when not due / backing off"
      echo "  --dry-run              print the plan and the generate --dry-run command"
      echo "  --staging              use the Let's Encrypt staging directory"
      echo "  --no-probe             skip the SNI fingerprint probe (and rollback)"
      exit 0 ;;
    *) echo "renew: unknown argument: $1" >&2; exit 2 ;;
  esac
done

[ -n "$COVERAGE_KEY" ] || { echo "renew: --coverage-key is required" >&2; exit 2; }
[ -n "$DOMAIN" ] || DOMAIN="*.$COVERAGE_KEY"
[ -n "$EMAIL" ] || { echo "renew: --email is required" >&2; exit 2; }
[ -n "$CERTS_ROOT" ] || CERTS_ROOT=/etc/sdkwork/certs
[ -n "$LEGO_PATH" ] || LEGO_PATH="$CERTS_ROOT/_acme/accounts/letsencrypt"
if [ -z "$PROBE_HOST" ]; then
  case "$DOMAIN" in
    \*\.*) PROBE_HOST="api.$COVERAGE_KEY" ;;
    *) PROBE_HOST="$DOMAIN" ;;
  esac
fi

KEY_DIR="$CERTS_ROOT/$COVERAGE_KEY"
META="$KEY_DIR/meta.json"
STATE_DIR="$CERTS_ROOT/_acme/renew-state"
STATE="$STATE_DIR/$COVERAGE_KEY.json"

log() { printf '%s renew[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$COVERAGE_KEY" "$*"; }

node_field() {
  # node_field <file> <key> — print a scalar JSON field, empty on any error.
  node -e 'const fs=require("fs");try{const v=JSON.parse(fs.readFileSync(process.argv[1],"utf8"))[process.argv[2]];process.stdout.write(v===undefined||v===null?"":String(v))}catch{}' "$1" "$2"
}

write_state() {
  # write_state <consecutiveFailures> <nextRetryEpoch> <lastError>
  mkdir -p "$STATE_DIR"
  node -e '
const fs=require("fs");
const [file,key,failures,next,error,nowIso]=process.argv.slice(1);
const state={coverageKey:key,consecutiveFailures:Number(failures),nextRetryEpoch:Number(next),lastAttemptAt:nowIso,lastError:error||null};
if(Number(failures)===0){state.lastSuccessAt=nowIso;state.lastError=null;}
fs.writeFileSync(file,JSON.stringify(state,null,2)+"\n");
' "$STATE" "$COVERAGE_KEY" "$1" "$2" "$3" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}

record_failure() {
  failures=$(node_field "$STATE" consecutiveFailures)
  [ -n "$failures" ] || failures=0
  failures=$((failures + 1))
  case "$failures" in
    1) delay=1800 ;; 2) delay=3600 ;; 3) delay=7200 ;; 4) delay=14400 ;; *) delay=21600 ;;
  esac
  next=$(($(date +%s) + delay))
  write_state "$failures" "$next" "$1"
  log "failure #$failures recorded; next retry in ${delay}s: $1"
  if [ "$failures" -ge 2 ]; then
    log "ALERT: two or more consecutive renewal failures for $COVERAGE_KEY (section 6.2)"
  fi
}

reload_edge() {
  if command -v sdkwork-webserver >/dev/null 2>&1; then
    sdkwork-webserver tls reload --coverage-key "$COVERAGE_KEY" && return 0
    log "sdkwork-webserver tls reload failed"
    return 1
  fi
  if command -v nginx >/dev/null 2>&1; then
    nginx -t && nginx -s reload && return 0
    log "nginx reload failed"
    return 1
  fi
  log "no edge reload command available (sdkwork-webserver / nginx not on PATH)"
  return 1
}

rollback() {
  # rollback <previous-current-target>
  tmp="$KEY_DIR/.current.rollback.$$"
  ln -sfn "$1" "$tmp"
  mv -Tf "$tmp" "$KEY_DIR/current"
  log "rolled back current -> $1"
  reload_edge || log "WARNING: reload after rollback failed"
}

prune_generations() {
  [ -d "$KEY_DIR/versions" ] || return 0
  [ -L "$KEY_DIR/current" ] || return 0
  current=$(basename "$(readlink "$KEY_DIR/current")")
  kept=0
  for v in $(ls "$KEY_DIR/versions" | grep -E '^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$' | sort -r); do
    if [ "$v" = "$current" ]; then continue; fi
    if [ "$kept" -lt 2 ]; then kept=$((kept + 1)); continue; fi
    log "prune: removing $KEY_DIR/versions/$v"
    rm -rf -- "$KEY_DIR/versions/$v"
  done
}

mkdir -p "$KEY_DIR"
# One worker per coverage key (section 6.2); the lock fd stays open for the
# whole run and is released at exit.
exec 9>"$KEY_DIR/.lock"
# Section 2.3: the worker mutex is 0600 root:root, never group/world readable.
chmod 0600 "$KEY_DIR/.lock" 2>/dev/null || true
if ! flock -n 9; then
  log "another renewal worker holds $KEY_DIR/.lock; skipping"
  exit 0
fi

now_epoch=$(date +%s)
due=1
due_reason="no active generation"
if [ -f "$META" ]; then
  renew_after=$(node_field "$META" renewAfter)
  if [ -n "$renew_after" ]; then
    renew_epoch=$(date -u -d "$renew_after" +%s 2>/dev/null || echo "")
    if [ -n "$renew_epoch" ] && [ "$now_epoch" -lt "$renew_epoch" ]; then
      due=0
      due_reason="not due until $renew_after"
    else
      due_reason="due (renewAfter $renew_after)"
    fi
  fi
fi

if [ "$due" -eq 0 ] && [ "$FORCE" -eq 0 ]; then
  log "$due_reason; skipping"
  exit 0
fi

if [ "$FORCE" -eq 0 ] && [ -f "$STATE" ]; then
  next_retry=$(node_field "$STATE" nextRetryEpoch)
  if [ -n "$next_retry" ] && [ "$now_epoch" -lt "$next_retry" ]; then
    log "failure backoff pending until epoch $next_retry; skipping (use --force to override)"
    exit 0
  fi
fi

# DNS provider credentials (section 2.5: _acme/dns/<provider>.secret, 0600).
if [ "$DNS_PROVIDER" != "manual" ]; then
  cred_file="$CERTS_ROOT/_acme/dns/$DNS_PROVIDER.secret"
  if [ -f "$cred_file" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$cred_file"
    set +a
  else
    log "WARNING: credential file not found: $cred_file (relying on preset environment)"
  fi
fi

prev_current=""
if [ -L "$KEY_DIR/current" ]; then
  prev_current=$(readlink "$KEY_DIR/current")
fi

# The recursive-resolver propagation check is skipped by default: a stale TXT
# answer cached at a stub resolver must not fail an otherwise-valid
# authoritative record (the CA validates from the authoritative side).
gen_flags="--dns-propagation-disable-rns"
[ -n "$DNS_RESOLVERS" ] && gen_flags="$gen_flags --dns-resolvers $DNS_RESOLVERS"
[ "$STAGING" -eq 1 ] && gen_flags="$gen_flags --staging"
[ "$NO_APEX" -eq 1 ] && gen_flags="$gen_flags --no-apex"
[ "$FORCE" -eq 1 ] && gen_flags="$gen_flags --force"

if [ "$DRY_RUN" -eq 1 ]; then
  log "dry-run: $due_reason; would issue $DOMAIN into $KEY_DIR (lego path $LEGO_PATH, probe SNI $PROBE_HOST:$PROBE_PORT)"
  # Word splitting of $gen_flags is intentional; values carry no spaces.
  # shellcheck disable=SC2086
  exec node "$GENERATE" --domain "$DOMAIN" --ca acme --email "$EMAIL" \
    --dns-provider "$DNS_PROVIDER" --certs-root "$CERTS_ROOT" \
    --lego-path "$LEGO_PATH" $gen_flags --dry-run
fi

log "issuing new generation for $DOMAIN ($due_reason)"
# shellcheck disable=SC2086
if ! node "$GENERATE" --domain "$DOMAIN" --ca acme --email "$EMAIL" \
    --dns-provider "$DNS_PROVIDER" --certs-root "$CERTS_ROOT" \
    --lego-path "$LEGO_PATH" --reload $gen_flags; then
  record_failure "generate (lego) failed for $COVERAGE_KEY"
  exit 1
fi

if [ "$NO_PROBE" -eq 0 ] && [ -n "$prev_current" ]; then
  meta_fp=$(node_field "$META" fingerprintSha256)
  live_fp=$(printf '' | openssl s_client -connect "127.0.0.1:$PROBE_PORT" -servername "$PROBE_HOST" 2>/dev/null \
    | openssl x509 -noout -fingerprint -sha256 2>/dev/null | cut -d= -f2 | tr -d ':' | tr '[:upper:]' '[:lower:]')
  if [ -z "$live_fp" ] || [ "$live_fp" != "$meta_fp" ]; then
    log "probe mismatch: presented=${live_fp:-<none>} expected=$meta_fp (SNI $PROBE_HOST)"
    rollback "$prev_current"
    record_failure "post-reload SNI probe mismatch for $COVERAGE_KEY; rolled back to $prev_current"
    exit 1
  fi
  log "probe OK: $PROBE_HOST presents the published generation"
elif [ "$NO_PROBE" -eq 0 ]; then
  log "first generation: skipping SNI probe (no consumer has switched yet)"
fi

write_state 0 0 ""
prune_generations
log "renewal complete for $COVERAGE_KEY (generation $(node_field "$META" generation))"
exit 0
