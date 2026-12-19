#!/usr/bin/env bash
# deploy-standard.sh — the one deployment path for an SDKWork Docker module,
# to any environment on any host, with a preflight gate, artifact reuse, a
# health-gated cutover, automatic rollback, and backup retention.
# Authority: sdkwork-specs/OPERATIONS_SPEC.md (deploy lifecycle, backup gate,
# evidence), DOCKER_SPEC.md §3 (environment ports), MODULE_BIN_SPEC.md §2.1
# (bundle layout), APPLICATION_FACTORY_DEPLOYMENT_SPEC.md §14.3 (OEM binding).
#
# Why a wrapper at all
# --------------------
# The module entrypoints (`bin/docker-image.sh`, `bin/docker-deploy.sh`) are
# correct but unconditional: they build, package, push and restart every time,
# and they stop at "compose returned 0" rather than at "the new version is
# actually serving". Every past slow or failed deployment in this fleet came
# from one of four things this wrapper removes:
#
#   1. Rebuilding when nothing changed. A rebuild is a cargo release link
#      (~14 min cold) plus an image build (~7 min) plus a 600 MB gzip. The
#      release tag's image *id* is the cache key, not the tag's existence.
#   2. Uploading the image when the target already has it. The bundle carries a
#      ~560 MB tarball at ~6 MB/s; when the target already holds the exact
#      image, both the upload and the target-side load are pure waste.
#   3. Declaring success from `docker compose up`. The gateway bootstraps
#      migrations and seeds *after* the container starts, so a broken seed or a
#      route collision shows up as a restart loop minutes later. The health gate
#      below waits for `/readyz`, not for `up`.
#   4. Leaving the surface down when the new version fails. Rollback is
#      automatic and restores the previously running tag.
#
# Every stage is timed and printed, so the next "why did that take 20 minutes"
# question is answered by the run's own output instead of an investigation.
#
# Exit codes: 0 deployed and healthy · 4 blocked by preflight · 5 deploy failed
# (rolled back) · 6 deployed but the health gate failed and rollback also failed
# · 64 usage.

set -euo pipefail

readonly EXIT_USAGE=64
readonly EXIT_BLOCK=4
readonly EXIT_FAILED=5
readonly EXIT_ROLLBACK_FAILED=6

readonly DEFAULT_BACKUP_RETENTION=5
readonly READY_TIMEOUT_SECONDS="${READY_TIMEOUT_SECONDS:-600}"

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

module_root=""
environment="production"
host_spec="local"
oem_domain="${SDKWORK_OEM_DOMAIN:-}"
public_domain=""
skip_build=0
dry_run=0
assume_yes=0
auto_rollback=1
keep_backups="${DEFAULT_BACKUP_RETENTION}"
force=0

declare -a STAGE_NAMES=()
declare -a STAGE_SECONDS=()

if [[ -t 1 ]]; then
  C_RESET=$'\033[0m'; C_DIM=$'\033[2m'; C_OK=$'\033[32m'
  C_WARN=$'\033[33m'; C_ERR=$'\033[31m'; C_HEAD=$'\033[1m'
else
  C_RESET=''; C_DIM=''; C_OK=''; C_WARN=''; C_ERR=''; C_HEAD=''
fi

usage() {
  cat <<'USAGE'
Usage: deploy-standard.sh --module-root <dir> [options]

Deploy a packaged module bundle to one environment on one host, with a
preflight gate, artifact reuse, a health-gated cutover, automatic rollback,
and backup retention.

Required:
  --module-root <dir>     Module repository root.

Target:
  --environment <env>     development|test|staging|demo|production
                          (default: production)
  --host <spec>           local | ssh://[user@]host   (default: local)
  --domain <host>         Public API host to report after the cutover.

OEM:
  --oem-domain <domain>   Resolve the etc/oem/<key>/oem.json binding whose
                          primary domain is <domain> and apply its deployment
                          origins (APPLICATION_FACTORY_DEPLOYMENT_SPEC.md
                          §14.3). The binding is never mutated.

Behaviour:
  --skip-build            Never build or package; require an existing bundle
                          whose image is already tagged.
  --no-rollback           Do not roll back automatically when the health gate
                          fails (the surface stays on the new version).
  --keep-backups <n>      Backup sets to retain after a successful deploy
                          (default: 5).
  --force                 Continue even when the preflight returns BLOCK.
  --dry-run               Print the plan and every command; change nothing.
  --yes                   Do not prompt.
  -h, --help              This text.

Environment:
  READY_TIMEOUT_SECONDS   How long to wait for /readyz (default 600).

Examples:
  # local parity run first, always
  deploy-standard.sh --module-root ../../sdkwork-api-cloud-gateway \
      --environment production --host local

  # the production cutover after the local run is green
  deploy-standard.sh --module-root ../../sdkwork-api-cloud-gateway \
      --environment production --host ssh://ubuntu@api.birdcoder.com \
      --domain api.birdcoder.com --yes

  # a new OEM customer on a new server
  deploy-standard.sh --module-root . --environment production \
      --host ssh://ops@10.0.0.9 --oem-domain acme.com --yes
USAGE
}

die_usage() { printf 'deploy-standard: %s\n\n' "$1" >&2; usage >&2; exit "${EXIT_USAGE}"; }
say()  { printf '%s==>%s %s\n' "${C_HEAD}" "${C_RESET}" "$*"; }
note() { printf '    %s%s%s\n' "${C_DIM}" "$*" "${C_RESET}"; }
warn() { printf '%s!!%s  %s\n' "${C_WARN}" "${C_RESET}" "$*" >&2; }
fail() { printf '%serr%s %s\n' "${C_ERR}" "${C_RESET}" "$*" >&2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --module-root)   [[ $# -ge 2 ]] || die_usage "--module-root needs a value"; module_root="$2"; shift 2 ;;
    --environment)   [[ $# -ge 2 ]] || die_usage "--environment needs a value"; environment="$2"; shift 2 ;;
    --host)          [[ $# -ge 2 ]] || die_usage "--host needs a value"; host_spec="$2"; shift 2 ;;
    --domain)        [[ $# -ge 2 ]] || die_usage "--domain needs a value"; public_domain="$2"; shift 2 ;;
    --oem-domain)    [[ $# -ge 2 ]] || die_usage "--oem-domain needs a value"; oem_domain="$2"; shift 2 ;;
    --keep-backups)  [[ $# -ge 2 ]] || die_usage "--keep-backups needs a value"; keep_backups="$2"; shift 2 ;;
    --skip-build)    skip_build=1; shift ;;
    --no-rollback)   auto_rollback=0; shift ;;
    --force)         force=1; shift ;;
    --dry-run)       dry_run=1; shift ;;
    --yes)           assume_yes=1; shift ;;
    -h|--help)       usage; exit 0 ;;
    *)               die_usage "unknown argument: $1" ;;
  esac
done

[[ -n "${module_root}" ]] || die_usage "--module-root is required"
module_root="$(cd "${module_root}" && pwd)"
module_name="${SDKWORK_IMAGE_NAME:-$(basename "${module_root}")}"

case "${host_spec}" in
  local|"") is_remote=0; ssh_target="" ;;
  ssh://*)  is_remote=1; ssh_target="${host_spec#ssh://}" ;;
  *) die_usage "--host must be \"local\" or ssh://[user@]host" ;;
esac

case "${environment}" in
  development) host_port=3910 ;;
  test)        host_port=3911 ;;
  staging)     host_port=3912 ;;
  demo)        host_port=3914 ;;
  production)  host_port=3913 ;;
  *) die_usage "unknown environment: ${environment}" ;;
esac

target_run() {
  if [[ "${is_remote}" -eq 1 ]]; then
    ssh -o BatchMode=yes -o ConnectTimeout=15 "${ssh_target}" "$@"
  else
    bash -c "$*"
  fi
}

# ---------------------------------------------------------------------------
# Stage timing

stage_begin() { STAGE_NAME="$1"; STAGE_START="${SECONDS}"; say "${STAGE_NAME}"; }

stage_end() {
  STAGE_NAMES+=("${STAGE_NAME}")
  STAGE_SECONDS+=("$(( SECONDS - STAGE_START ))")
}

print_timings() {
  printf '\n%sStage timings%s\n' "${C_HEAD}" "${C_RESET}"
  local i total=0
  for i in "${!STAGE_NAMES[@]}"; do
    printf '  %-42s %4ss\n' "${STAGE_NAMES[$i]}" "${STAGE_SECONDS[$i]}"
    total=$(( total + STAGE_SECONDS[$i] ))
  done
  printf '  %s%-42s %4ss%s\n' "${C_HEAD}" "total" "${total}" "${C_RESET}"
}

# ---------------------------------------------------------------------------
# OEM binding: read-only. The binding supplies this customer's domains; the
# deploy never writes back into it (that is the registrar's job, §14.3).

if [[ -n "${oem_domain}" ]]; then
  resolved_oem="$(node --input-type=module - "${module_root}" "${oem_domain}" "${script_dir}/../tools/oem-binding.mjs" <<'NODE'
import { pathToFileURL } from 'node:url';
const { resolveSelectedOem } = await import(pathToFileURL(process.argv[3]).href);
try {
  const selected = resolveSelectedOem({ rootDir: process.argv[1], domain: process.argv[2], env: {} });
  const binding = selected.binding;
  process.stdout.write(`${binding.brand.primaryDomain}\n${binding.environments?.production?.apiBaseUrl ?? ''}\n${selected.bindingPath}\n`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
NODE
)" || die_usage "cannot resolve --oem-domain ${oem_domain}"
  resolved_domain="$(printf '%s\n' "${resolved_oem}" | sed -n '1p')"
  resolved_api_url="$(printf '%s\n' "${resolved_oem}" | sed -n '2p')"
  resolved_binding_path="$(printf '%s\n' "${resolved_oem}" | sed -n '3p')"
  note "OEM domain: ${resolved_domain}"
  note "OEM binding: ${resolved_binding_path}"
  [[ -n "${resolved_api_url}" ]] && note "OEM API origin: ${resolved_api_url}"
  if [[ -z "${public_domain}" ]]; then
    public_domain="${resolved_api_url#https://}"
    public_domain="${public_domain#http://}"
    public_domain="${public_domain%%/*}"
    note "public domain derived from the binding: ${public_domain}"
  fi
fi

# ---------------------------------------------------------------------------
# 1. Preflight gate

stage_begin "1/6 preflight assessment"
assess_json=""
if [[ -x "${script_dir}/deploy-assess.sh" ]]; then
  set +e
  assess_json="$("${script_dir}/deploy-assess.sh" \
      --module-root "${module_root}" \
      --host "${host_spec}" \
      --environment "${environment}" \
      ${public_domain:+--domain "${public_domain}"} \
      --json 2>/dev/null)"
  assess_status=$?
  set -e
  case "${assess_status}" in
    0) note "preflight: OK" ;;
    3) note "preflight: WARN (see the assessment for detail)" ;;
    4)
      if [[ "${force}" -eq 1 ]]; then
        warn "preflight returned BLOCK; continuing because --force was given"
      else
        printf '%s' "${assess_json}" | node -e '
          let raw="";process.stdin.on("data",d=>raw+=d).on("end",()=>{
            try{const a=JSON.parse(raw);(a.blockers||[]).forEach(b=>console.error("  BLOCK "+b));}catch(e){}
          });' 2>/dev/null || true
        fail "preflight blocked this deploy; resolve the blockers or pass --force"
        exit "${EXIT_BLOCK}"
      fi
      ;;
    *) note "preflight: assessment unavailable (status ${assess_status})" ;;
  esac
else
  note "deploy-assess.sh not found beside this script; skipping the gate"
fi
stage_end

bundle_tag=""
bundle_dir="$(find "${module_root}/dist/docker-install" -mindepth 1 -maxdepth 1 -type d -name '*.bundle' -printf '%T@ %p\n' 2>/dev/null | sort -rn | head -1 | cut -d' ' -f2- || true)"
if [[ -n "${bundle_dir}" && -f "${bundle_dir}/image.env" ]]; then
  bundle_tag="$(sed -n 's/^SDKWORK_[A-Z0-9_]*_IMAGE_TAG=//p' "${bundle_dir}/image.env" | tail -1 | tr -d '\r')"
fi

# ---------------------------------------------------------------------------
# 2. Build / package, only when the tag does not already carry this build

stage_begin "2/6 build and package"
if [[ "${skip_build}" -eq 1 ]]; then
  note "--skip-build: using the existing bundle as-is"
  [[ -n "${bundle_tag}" ]] || { fail "--skip-build needs a packaged bundle with image.env"; exit "${EXIT_USAGE}"; }
else
  built_id="$(docker image inspect --format '{{.Id}}' "${module_name}:local" 2>/dev/null || true)"
  tagged_id="$(docker image inspect --format '{{.Id}}' "registry.sdkwork.com/apps/${module_name}:${bundle_tag:-none}" 2>/dev/null || true)"
  if [[ -n "${built_id}" && -n "${tagged_id}" && "${built_id}" == "${tagged_id}" && -n "${bundle_dir}" ]]; then
    note "release image ${bundle_tag} already carries this build (${built_id:7:12}); skipping"
  else
    note "building the container image (this is the ~7 min stage)"
    [[ "${dry_run}" -eq 1 ]] && note "[dry-run] node scripts/build-api-cloud-gateway-container.mjs --skip-build"
    if [[ "${dry_run}" -eq 0 ]]; then
      ( cd "${module_root}" && node scripts/build-api-cloud-gateway-container.mjs --skip-build )
      # The container build tags :local. The release tag must be the same image
      # or the bundle silently ships the previous build.
      docker tag "${module_name}:local" "registry.sdkwork.com/apps/${module_name}:${bundle_tag}"
      built_id="$(docker image inspect --format '{{.Id}}' "${module_name}:local")"
      tagged_id="$(docker image inspect --format '{{.Id}}' "registry.sdkwork.com/apps/${module_name}:${bundle_tag}")"
      if [[ "${built_id}" != "${tagged_id}" ]]; then
        fail "release tag does not carry the fresh build; refusing to package a stale image"
        exit "${EXIT_FAILED}"
      fi
    fi
    note "packaging the install bundle (~1 min, gzip of the image)"
    [[ "${dry_run}" -eq 1 ]] && note "[dry-run] node scripts/docker/package-install-bundle.mjs"
    [[ "${dry_run}" -eq 0 ]] && ( cd "${module_root}" && node scripts/docker/package-install-bundle.mjs )
    bundle_dir="$(find "${module_root}/dist/docker-install" -mindepth 1 -maxdepth 1 -type d -name '*.bundle' -printf '%T@ %p\n' | sort -rn | head -1 | cut -d' ' -f2- || true)"
    bundle_tag="$(sed -n 's/^SDKWORK_[A-Z0-9_]*_IMAGE_TAG=//p' "${bundle_dir}/image.env" | tail -1 | tr -d '\r')"
    note "bundle: ${bundle_dir} (${bundle_tag})"
  fi
fi
[[ -n "${bundle_dir}" ]] || { fail "no install bundle under ${module_root}/dist/docker-install"; exit "${EXIT_FAILED}"; }
stage_end

# ---------------------------------------------------------------------------
# 3. Capture the running version, so rollback restores the real predecessor

stage_begin "3/6 capture the running version"
previous_tag=""
if target_run 'true' >/dev/null 2>&1; then
  previous_tag="$(target_run "docker ps --filter 'name=^${module_name}-${environment}-' --format '{{.Image}}' | head -1" 2>/dev/null | tr -d '\r')"
  previous_tag="${previous_tag##*:}"
  if [[ -n "${previous_tag}" ]]; then
    note "currently running: ${previous_tag}"
  else
    note "no ${environment} container is running (cold start, no rollback target)"
  fi
else
  fail "target unreachable: ${host_spec}"
  exit "${EXIT_FAILED}"
fi
stage_end

# ---------------------------------------------------------------------------
# 4. Transfer the bundle (delta; skips the 560 MB tarball when unnecessary)

stage_begin "4/6 transfer bundle to target"
target_bundle="/opt/deploy/${module_name}/bundle"
# The bundle ships `env/*.env.example` templates, never the generated
# `<env>.env`. That file is produced on the target by `prepare-envs.sh` and
# holds the deployment's real credentials, so it MUST survive a sync: a plain
# `--delete` would remove it because it does not exist in the source bundle,
# and the next start would come up with template placeholders. Excluded paths
# are also exempt from `--delete`, which is what makes them survive.
env_excludes=(--exclude 'env/*.env' --exclude 'env/*.bak*' --exclude 'env/*.backup*')
if [[ "${dry_run}" -eq 1 ]]; then
  note "[dry-run] rsync bundle -> ${host_spec}:${target_bundle} (keeping the target's env/)"
else
  if [[ "${is_remote}" -eq 0 ]]; then
    mkdir -p "${target_bundle}"
    rsync -a --delete "${env_excludes[@]}" "${bundle_dir}/" "${target_bundle}/"
  else
    # --partial/--inplace keep an interrupted upload resumable instead of
    # restarting the image tarball from zero.
    rsync -az --delete --partial --inplace "${env_excludes[@]}" \
      -e "ssh -o BatchMode=yes -o ConnectTimeout=15" \
      "${bundle_dir}/" "${ssh_target}:${target_bundle}/"
  fi
  note "bundle synced to ${target_bundle} (target env/ preserved)"
fi
stage_end

# ---------------------------------------------------------------------------
# 5. Deploy through the module entrypoint (it owns the backup gate)

stage_begin "5/6 deploy (${environment})"
deploy_cmd=(bash "${module_root}/bin/docker-deploy.sh" upgrade --environment "${environment}" --host "${host_spec}" --yes)
if [[ "${dry_run}" -eq 1 ]]; then
  note "[dry-run] ${deploy_cmd[*]}"
else
  set +e
  "${deploy_cmd[@]}"
  deploy_status=$?
  set -e
  if [[ "${deploy_status}" -ne 0 ]]; then
    warn "deploy entrypoint exited ${deploy_status}"
  fi
fi
stage_end

# ---------------------------------------------------------------------------
# 6. Health gate: the deploy is not done until the new version answers /readyz

stage_begin "6/6 health gate"
health_ok=1
if [[ "${dry_run}" -eq 1 ]]; then
  note "[dry-run] wait for /readyz on port ${host_port}"
else
  waited=0
  while [[ "${waited}" -lt "${READY_TIMEOUT_SECONDS}" ]]; do
    livez="$(target_run "curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:${host_port}/healthz" 2>/dev/null | tr -d '\r')"
    readyz="$(target_run "curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:${host_port}/readyz" 2>/dev/null | tr -d '\r')"
    if [[ "${livez}" == "200" && "${readyz}" == "200" ]]; then
      health_ok=1
      break
    fi
    health_ok=0
    sleep 10
    waited=$(( waited + 10 ))
    if (( waited % 60 == 0 )); then
      note "${waited}s: /healthz=${livez} /readyz=${readyz}"
    fi
  done

  deployed_image="$(target_run "docker ps --filter 'name=^${module_name}-${environment}-' --format '{{.Image}}' | head -1" 2>/dev/null | tr -d '\r')"
  restarts="$(target_run "docker ps -q --filter 'name=^${module_name}-${environment}-' | head -1 | xargs -r docker inspect --format '{{.RestartCount}}'" 2>/dev/null | tr -d '\r')"
  note "running image: ${deployed_image##*:}"
  note "restart count: ${restarts:-unknown}"

  if [[ "${deployed_image##*:}" != "${bundle_tag}" ]]; then
    warn "the running image is ${deployed_image##*:}, expected ${bundle_tag}"
    health_ok=0
  fi
  if [[ -n "${restarts}" && "${restarts}" -gt 0 ]]; then
    warn "the new container has restarted ${restarts} time(s); that is a boot loop, not a deploy"
    health_ok=0
  fi
  if [[ "${health_ok}" -eq 1 ]]; then
    note "${C_OK}healthy${C_RESET} on port ${host_port}"
  fi
fi
stage_end

# ---------------------------------------------------------------------------
# Outcome

if [[ "${health_ok}" -eq 1 ]]; then
  print_timings

  if [[ "${dry_run}" -eq 1 ]]; then
    printf '\n%sDry run complete: nothing was built, transferred, or restarted.%s\n' "${C_HEAD}" "${C_RESET}"
    note "the plan above is what a real run would execute"
    exit 0
  fi

  # Backup retention. Only sets this module's own naming pattern are touched,
  # newest first, and the list is always printed before anything is removed.
  if [[ "${dry_run}" -eq 0 ]]; then
    backups_root="/opt/deploy/${module_name}/backups"
    stale="$(target_run "ls -1dt ${backups_root}/${module_name}-${environment}-* 2>/dev/null | tail -n +$(( keep_backups + 1 ))" 2>/dev/null | tr -d '\r' || true)"
    if [[ -n "${stale}" ]]; then
      say "backup retention: keeping ${keep_backups}, removing the rest"
      while IFS= read -r entry; do
        [[ -z "${entry}" ]] && continue
        # Refuse anything outside the module's own backup root: the pattern
        # above is one glob, but a path with whitespace or a stray match must
        # never turn into a wider removal.
        case "${entry}" in
          "${backups_root}/${module_name}-${environment}-"*) note "remove ${entry}" ;;
          *) warn "skipping unexpected backup path: ${entry}"; continue ;;
        esac
        if [[ "${is_remote}" -eq 1 ]]; then
          target_run "rm -rf -- $(printf '%q' "${entry}")"
        else
          rm -rf -- "${entry}"
        fi
      done <<< "${stale}"
    else
      note "backup retention: within ${keep_backups} sets"
    fi
  fi

  printf '\n%sDeployed %s to %s (%s)%s\n' "${C_OK}${C_HEAD}" "${bundle_tag}" "${environment}" "${host_spec}" "${C_RESET}"
  [[ -n "${public_domain}" ]] && note "public host: ${public_domain}"
  exit 0
fi

print_timings
fail "health gate failed: the new version is not serving /readyz"
if [[ "${auto_rollback}" -eq 1 && -n "${previous_tag}" && "${dry_run}" -eq 0 ]]; then
  say "rolling back to ${previous_tag}"
  set +e
  bash "${module_root}/bin/docker-deploy.sh" rollback --environment "${environment}" --host "${host_spec}" --to "${previous_tag}" --yes
  rollback_status=$?
  set -e
  if [[ "${rollback_status}" -eq 0 ]]; then
    warn "rollback completed; ${environment} is back on ${previous_tag} (degraded, not fixed)"
    exit "${EXIT_FAILED}"
  fi
  fail "rollback failed as well; ${environment} needs an operator"
  exit "${EXIT_ROLLBACK_FAILED}"
fi
exit "${EXIT_FAILED}"
