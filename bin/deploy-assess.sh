#!/usr/bin/env bash
# deploy-assess.sh — read-only pre-deployment assessment for an SDKWork module
# bundle targeting a local or remote Docker host.
# Authority: sdkwork-specs/OPERATIONS_SPEC.md §4 (doctor, extended to a
# pre-deployment verdict), DOCKER_SPEC.md §3 (per-environment host ports),
# MODULE_BIN_SPEC.md §2.1 (install bundle layout).
#
# Why this exists
# ---------------
# A gateway bundle upgrade is dominated by four expensive stages that are each
# invisible until they start: a cargo release link, a container image export, a
# ~600 MB bundle that is gzipped and uploaded, and the target-side image load
# followed by migrations and seeds. When one of them is going to fail, it fails
# minutes in, after the previous stages have already been paid for. This script
# answers "will this deploy succeed, and what will it actually cost" in a few
# seconds, before any of that work starts.
#
# It never mutates the target: every probe is a read. The one exception is that
# `--deep` reads the whole bundle tarball to hash it, which is local I/O only.
#
# Exit codes (MODULE_BIN_SPEC.md §3 range; 0 means the deploy may proceed):
#   0  OK     — no blocking finding (warnings may be present)
#   3  WARN   — proceeds, but the run will not be fast or will need cleanup
#   4  BLOCK  — a deploy attempt would fail or cause an outage
#   64 usage error
#
# Measured stage costs on the reference workspace (Ubuntu 22.04 on WSL2,
# 100 Mbit/s uplink to the production host). They are the defaults behind the
# ETA section; override any of them with the matching *_SECONDS environment
# variable when a host is faster or slower, and the ETA follows.

set -euo pipefail

readonly EXIT_USAGE=64
readonly EXIT_BLOCK=4
readonly EXIT_WARN=3

readonly DEFAULT_BACKUP_RETENTION=5

# Measured stage durations, in seconds.
readonly COLD_RELEASE_LINK_SECONDS="${COLD_RELEASE_LINK_SECONDS:-818}"   # cargo --release from cold
readonly WARM_RELEASE_LINK_SECONDS="${WARM_RELEASE_LINK_SECONDS:-180}"   # cargo --release, warm target dir
readonly IMAGE_BUILD_SECONDS="${IMAGE_BUILD_SECONDS:-409}"               # docker build + export, binary reused
readonly BUNDLE_GZIP_SECONDS="${BUNDLE_GZIP_SECONDS:-48}"                # gzip 600 MB image.tar
readonly IMAGE_LOAD_SECONDS="${IMAGE_LOAD_SECONDS:-120}"                 # target-side docker load
readonly DEPLOY_SECONDS="${DEPLOY_SECONDS:-120}"                         # compose up + migrate + seed
readonly UPLOAD_BYTES_PER_SECOND="${UPLOAD_BYTES_PER_SECOND:-6100000}"   # measured 6.1 MB/s uplink

status_overall=0
declare -a ROWS=()
declare -a JSON_ROWS=()
declare -a BLOCKERS=()
declare -a WARNINGS=()

if [[ -t 1 ]]; then
  C_RESET=$'\033[0m'; C_DIM=$'\033[2m'; C_OK=$'\033[32m'
  C_WARN=$'\033[33m'; C_BLOCK=$'\033[31m'; C_HEAD=$'\033[1m'
else
  C_RESET=''; C_DIM=''; C_OK=''; C_WARN=''; C_BLOCK=''; C_HEAD=''
fi

usage() {
  cat <<'USAGE'
Usage: deploy-assess.sh --module-root <dir> [options]

Read-only assessment of a packaged install bundle and its target host.

Options:
  --module-root <dir>      Module repository root (required); the bundle is
                           resolved from dist/docker-install unless --bundle.
  --bundle <dir>           Explicit bundle directory.
  --host <spec>            Target host: ssh://[user@]host, or "local"
                           (default: local).
  --environment <env>      development|test|staging|demo|production
                           (default: production). Selects the published port
                           probed for availability.
  --domain <host>          Public API host expected to answer, e.g.
                           api.example.com. When set, its DNS and TLS
                           reachability are reported (informational).
  --deep                   Hash the whole bundle tarball (several seconds).
  --json                   Emit machine-readable JSON instead of a table.
  -h, --help               This text.

Environment overrides for the ETA model:
  COLD_RELEASE_LINK_SECONDS WARM_RELEASE_LINK_SECONDS IMAGE_BUILD_SECONDS
  BUNDLE_GZIP_SECONDS IMAGE_LOAD_SECONDS DEPLOY_SECONDS
  UPLOAD_BYTES_PER_SECOND

Examples:
  # production upgrade, remote host, expect the full upload
  deploy-assess.sh --module-root ../../sdkwork-api-cloud-gateway \
      --host ssh://ubuntu@api.birdcoder.com --environment production

  # local parity run before copying anything to the remote
  deploy-assess.sh --module-root . --host local --environment production
USAGE
}

die_usage() { printf 'deploy-assess: %s\n\n' "$1" >&2; usage >&2; exit "${EXIT_USAGE}"; }

module_root=""
bundle_dir=""
host_spec="local"
environment="production"
public_domain=""
deep=0
json_output=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --module-root)  [[ $# -ge 2 ]] || die_usage "--module-root needs a value"; module_root="$2"; shift 2 ;;
    --bundle)       [[ $# -ge 2 ]] || die_usage "--bundle needs a value"; bundle_dir="$2"; shift 2 ;;
    --host)         [[ $# -ge 2 ]] || die_usage "--host needs a value"; host_spec="$2"; shift 2 ;;
    --environment)  [[ $# -ge 2 ]] || die_usage "--environment needs a value"; environment="$2"; shift 2 ;;
    --domain)       [[ $# -ge 2 ]] || die_usage "--domain needs a value"; public_domain="$2"; shift 2 ;;
    --deep)         deep=1; shift ;;
    --json)         json_output=1; shift ;;
    -h|--help)      usage; exit 0 ;;
    *)              die_usage "unknown argument: $1" ;;
  esac
done

[[ -n "${module_root}" ]] || die_usage "--module-root is required"
module_root="$(cd "${module_root}" && pwd)"
# The image repository name, not the directory name: a checkout may be renamed
# while the published image keeps its registered name.
module_name="${SDKWORK_IMAGE_NAME:-$(basename "${module_root}")}"

# ---------------------------------------------------------------------------
# Reporting helpers

record() {
  # record <level> <code> <summary> <detail>
  local level="$1" code="$2" summary="$3" detail="${4:-}"
  ROWS+=("${level}|${code}|${summary}|${detail}")
  local json_summary json_detail
  json_summary="$(printf '%s' "${summary}" | sed 's/\\/\\\\/g; s/"/\\"/g')"
  json_detail="$(printf '%s' "${detail}"  | sed 's/\\/\\\\/g; s/"/\\"/g')"
  JSON_ROWS+=("{\"level\":\"${level}\",\"code\":\"${code}\",\"summary\":\"${json_summary}\",\"detail\":\"${json_detail}\"}")
  case "${level}" in
    BLOCK) BLOCKERS+=("${code} ${summary}"); status_overall="${EXIT_BLOCK}" ;;
    WARN)  WARNINGS+=("${code} ${summary}"); [[ "${status_overall}" -lt "${EXIT_WARN}" ]] && status_overall="${EXIT_WARN}" ;;
  esac
  if [[ "${json_output}" -eq 0 ]]; then
    local colour="" tag="${level}"
    case "${level}" in
      OK)    colour="${C_OK}" ;;
      WARN)  colour="${C_WARN}" ;;
      BLOCK) colour="${C_BLOCK}" ;;
    esac
    printf '  %s%-5s%s %-7s %s\n' "${colour}" "${tag}" "${C_RESET}" "${code}" "${summary}"
    [[ -n "${detail}" ]] && printf '        %s%s%s\n' "${C_DIM}" "${detail}" "${C_RESET}"
  fi
  return 0
}

section() { [[ "${json_output}" -eq 0 ]] && printf '\n%s%s%s\n' "${C_HEAD}" "$1" "${C_RESET}"; return 0; }

# ---------------------------------------------------------------------------
# Target abstraction: "local" runs directly, ssh:// runs over BatchMode ssh.

is_remote=0
ssh_target=""
case "${host_spec}" in
  local|"") is_remote=0 ;;
  ssh://*)  is_remote=1; ssh_target="${host_spec#ssh://}" ;;
  *) die_usage "--host must be \"local\" or ssh://[user@]host" ;;
esac

target_run() {
  if [[ "${is_remote}" -eq 1 ]]; then
    ssh -o BatchMode=yes -o ConnectTimeout=10 "${ssh_target}" "$@"
  else
    bash -c "$*"
  fi
}

# ---------------------------------------------------------------------------
# 1. Bundle identity

section "Bundle"

if [[ -z "${bundle_dir}" ]]; then
  if [[ -d "${module_root}/dist/docker-install" ]]; then
    # Newest bundle by mtime; the packager writes one directory per version.
    bundle_dir="$(find "${module_root}/dist/docker-install" -mindepth 1 -maxdepth 1 -type d -name '*.bundle' -printf '%T@ %p\n' 2>/dev/null | sort -rn | head -1 | cut -d' ' -f2- || true)"
  fi
fi

bundle_tag=""
bundle_version=""
bundle_tarball=""
bundle_tarball_bytes=0

if [[ -z "${bundle_dir}" || ! -d "${bundle_dir}" ]]; then
  record BLOCK B01 "no install bundle found" "expected a *.bundle directory under ${module_root}/dist/docker-install; run the install-bundle packager first"
else
  record OK B01 "bundle directory resolved" "${bundle_dir}"

  if [[ -f "${bundle_dir}/image.env" ]]; then
    bundle_tag="$(sed -n 's/^SDKWORK_[A-Z0-9_]*_IMAGE_TAG=//p' "${bundle_dir}/image.env" | tail -1 | tr -d '\r')"
  fi
  if [[ -n "${bundle_tag}" ]]; then
    record OK B02 "bundle image tag" "${bundle_tag}"
  else
    record BLOCK B02 "bundle image.env does not declare an image tag" "deploy.sh cannot resolve the image to run"
  fi

  if [[ -f "${bundle_dir}/manifest.json" ]]; then
    bundle_version="$(node -e 'try{const m=require(process.argv[1]);process.stdout.write(String(m.version||""))}catch(e){}' "${bundle_dir}/manifest.json" 2>/dev/null || true)"
    if [[ -n "${bundle_version}" && -n "${bundle_tag}" && "${bundle_version}" != "${bundle_tag}" ]]; then
      record WARN B03 "bundle manifest version differs from image tag" "manifest=${bundle_version} image.env=${bundle_tag}"
    else
      record OK B03 "bundle manifest version matches the image tag" "${bundle_version:-unknown}"
    fi
  else
    record WARN B03 "bundle has no manifest.json" "release evidence will be incomplete"
  fi

  if [[ -f "${bundle_dir}/image.tar.gz" ]]; then
    bundle_tarball="${bundle_dir}/image.tar.gz"
    bundle_tarball_bytes="$(stat -c %s "${bundle_tarball}")"
    if [[ "${deep}" -eq 1 && -f "${bundle_dir}/image.sha256" ]]; then
      expected="$(cut -d' ' -f1 "${bundle_dir}/image.sha256" | tail -1)"
      actual="$(sha256sum "${bundle_tarball}" | cut -d' ' -f1)"
      if [[ "${expected}" == "${actual}" ]]; then
        record OK B04 "bundle tarball checksum verified" "${actual:0:16}…"
      else
        record BLOCK B04 "bundle tarball checksum mismatch" "image.sha256=${expected:0:16}… actual=${actual:0:16}…; repackage the bundle"
      fi
    else
      record OK B04 "bundle tarball present" "$(numfmt --to=iec-i --suffix=B "${bundle_tarball_bytes}" 2>/dev/null || echo "${bundle_tarball_bytes}B") (pass --deep to verify its checksum)"
    fi
  else
    record WARN B04 "bundle has no image.tar.gz" "the target can only deploy if the image is already present there"
  fi

  # Leftover scaffolding from earlier manual repair must not ship.
  leftovers="$(find "${bundle_dir}" -maxdepth 1 \( -name '*-fixed' -o -name '*.bak' -o -name '*.orig' \) -printf '%f ' 2>/dev/null)"
  if [[ -n "${leftovers}" ]]; then
    record WARN B05 "bundle carries leftover repair artifacts" "${leftovers}— these are hand-patched copies; repackage from source before deploying"
  else
    record OK B05 "bundle has no leftover repair artifacts" ""
  fi
fi

# ---------------------------------------------------------------------------
# 2. Local image availability

section "Local image"

local_digest=""
if [[ -n "${bundle_tag}" ]]; then
  local_ref="registry.sdkwork.com/apps/${module_name}:${bundle_tag}"
  # The bundle tag is authoritative; a locally built image may only carry :local.
  if docker image inspect "${local_ref}" >/dev/null 2>&1; then
    local_digest="$(docker image inspect --format '{{.Id}}' "${local_ref}" 2>/dev/null | cut -c1-19)"
    local_digest="${local_digest#sha256:}"
    record OK L01 "image present locally" "${local_ref}"
    record OK L02 "local image id" "sha256:${local_digest}"
  else
    record WARN L01 "image not present under the bundle tag" "${local_ref} is missing; a local parity run must load the bundle tarball or rebuild the image"
  fi
fi

# A stale tag is the classic silent failure: the packager reuses an image when
# the tag exists, so a rebuild that only produced :local leaves the release tag
# pointing at the previous build.
if [[ -n "${bundle_tag}" && -n "${local_digest}" ]]; then
  fresh_id="$(docker image inspect --format '{{.Id}}' "${module_name}:local" 2>/dev/null || true)"
  tagged_id="$(docker image inspect --format '{{.Id}}' "${local_ref}" 2>/dev/null || true)"
  if [[ -n "${fresh_id}" && -n "${tagged_id}" && "${fresh_id}" != "${tagged_id}" ]]; then
    record WARN L03 "the local build output is not the tagged release image" "${module_name}:local=${fresh_id:7:12} but ${bundle_tag}=${tagged_id:7:12}; retag before packaging or the bundle ships the previous build"
  else
    record OK L03 "release tag matches the local build output" ""
  fi
fi

# ---------------------------------------------------------------------------
# 3. Target reachability and capacity

section "Target (${host_spec})"

target_ready=0
if target_run 'true' >/dev/null 2>&1; then
  target_ready=1
  record OK T01 "target reachable" "${host_spec}"
else
  record BLOCK T01 "target unreachable" "ssh BatchMode failed for ${host_spec}; fix key-based login first"
fi

target_docker=""
if [[ "${target_ready}" -eq 1 ]]; then
  # A probe is allowed to fail: an unhealthy or restarting container makes curl
  # exit non-zero, and under `set -e` that would abort the assessment instead of
  # reporting it. Every probe below is therefore explicitly tolerant.
  target_docker="$(target_run 'docker version --format "{{.Server.Version}}"' 2>/dev/null | tr -d '\r' || true)"
  if [[ -n "${target_docker}" ]]; then
    record OK T02 "target docker daemon reachable" "server ${target_docker}"
  else
    record BLOCK T02 "target docker daemon not reachable" "the deploy user needs docker access (group membership or root)"
  fi
fi

# Free space: the image is loaded from a tarball, so the target needs the
# uncompressed image plus the tarball plus the pre-upgrade backup.
if [[ "${target_ready}" -eq 1 && "${bundle_tarball_bytes}" -gt 0 ]]; then
  free_bytes="$(target_run "df --output=avail -B1 /opt/deploy 2>/dev/null | tail -1" 2>/dev/null | tr -d ' \r' || true)"
  if [[ -n "${free_bytes}" ]]; then
    needed=$(( bundle_tarball_bytes * 3 ))
    if [[ "${free_bytes}" -lt "${needed}" ]]; then
      record BLOCK T03 "target disk space is insufficient" "free=$(numfmt --to=iec-i --suffix=B "${free_bytes}") need≈$(numfmt --to=iec-i --suffix=B "${needed}") (tarball + loaded image + backup)"
    else
      record OK T03 "target disk space is sufficient" "free=$(numfmt --to=iec-i --suffix=B "${free_bytes}") need≈$(numfmt --to=iec-i --suffix=B "${needed}")"
    fi
  fi
fi

# Backup retention: the runbook keeps the latest 5 sets. More than that means a
# previous incident set was never cleaned, and each one costs image + volume
# space that the next upgrade needs.
#
# Only deployment-generated sets are counted. Retention governs exactly the
# `<module>-<environment>-<utc-stamp>` names that `sdkwork_backup_prune` and
# deploy-standard.sh are willing to delete; an out-of-band artifact (an incident
# snapshot, say) lives in the same directory and is deliberately never swept.
# Counting it would raise a WARN no operator can action, which is how a real
# WARN gets trained away.
if [[ "${target_ready}" -eq 1 ]]; then
  backups_root="/opt/deploy/$(basename "${module_root}")/backups"
  backup_pattern="$(basename "${module_root}")-${environment}-[0-9]{8}T[0-9]{6}Z"
  backup_count=0
  backup_out_of_band=0
  backup_listing="$(target_run "ls -1 ${backups_root} 2>/dev/null" 2>/dev/null | tr -d '\r' || true)"
  while IFS= read -r backup_entry; do
    [[ -n "${backup_entry}" ]] || continue
    if [[ "${backup_entry}" =~ ^${backup_pattern}$ ]]; then
      backup_count=$((backup_count + 1))
    else
      backup_out_of_band=$((backup_out_of_band + 1))
    fi
  done <<< "${backup_listing}"
  if [[ "${backup_count}" -gt "${DEFAULT_BACKUP_RETENTION}" ]]; then
    record WARN T04 "backup retention exceeded" "${backup_count} deploy sets under ${backups_root}; policy keeps ${DEFAULT_BACKUP_RETENTION}"
  elif [[ "${backup_out_of_band}" -gt 0 ]]; then
    record OK T04 "backup retention within policy" "${backup_count}/${DEFAULT_BACKUP_RETENTION} deploy sets (+${backup_out_of_band} out-of-band artifact(s), never swept)"
  else
    record OK T04 "backup retention within policy" "${backup_count}/${DEFAULT_BACKUP_RETENTION} sets"
  fi

  # Is the upload avoidable? When the target already holds the exact image, the
  # ~600 MB transfer and the load are both skippable.
  if [[ -n "${bundle_tag}" ]]; then
    if target_run "docker image inspect registry.sdkwork.com/apps/${module_name}:${bundle_tag}" >/dev/null 2>&1; then
      record OK T05 "target already holds the release image" "upload and load can be skipped"
    else
      record WARN T05 "target must receive the image" "≈$(numfmt --to=iec-i --suffix=B "${bundle_tarball_bytes}") upload plus a target-side load"
    fi
  fi
fi

# ---------------------------------------------------------------------------
# 4. Deployed version and port

section "Published surface"

case "${environment}" in
  development) port=3910 ;;
  test)        port=3911 ;;
  staging)     port=3912 ;;
  demo)        port=3914 ;;
  production)  port=3913 ;;
  *)           port="" ;;
esac

if [[ -n "${port}" && "${target_ready}" -eq 1 ]]; then
  probe="$(target_run "curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:${port}/healthz" 2>/dev/null | tr -d '\r' || true)"
  readiness="$(target_run "curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:${port}/readyz" 2>/dev/null | tr -d '\r' || true)"
  if [[ "${probe}" == "200" && "${readiness}" == "200" ]]; then
    record OK S01 "deployed service is healthy" "port ${port}: /healthz=200 /readyz=200"
  elif [[ "${probe}" == "200" ]]; then
    record WARN S01 "deployed service is live but not ready" "port ${port}: /healthz=200 /readyz=${readiness}; the current pod is failing dependency checks"
  elif [[ "${probe}" == "000" || -z "${probe}" ]]; then
    record WARN S01 "nothing is published on the environment port" "port ${port} did not answer; this upgrade is a cold start, not a rolling replacement"
  else
    record WARN S01 "deployed service answered unexpectedly" "port ${port}: /healthz=${probe}"
  fi
fi

if [[ -n "${public_domain}" ]]; then
  if command -v getent >/dev/null 2>&1 && getent hosts "${public_domain}" >/dev/null 2>&1; then
    record OK S02 "public domain resolves" "$(getent hosts "${public_domain}" | head -1)"
  else
    record WARN S02 "public domain does not resolve from here" "${public_domain}; confirm DNS before announcing the cutover"
  fi
fi

# ---------------------------------------------------------------------------
# 5. ETA

section "Expected duration"

upload_seconds=0
if [[ "${target_ready}" -eq 1 && "${bundle_tarball_bytes}" -gt 0 ]]; then
  if ! target_run "docker image inspect registry.sdkwork.com/apps/${module_name}:${bundle_tag}" >/dev/null 2>&1; then
    upload_seconds=$(( bundle_tarball_bytes / UPLOAD_BYTES_PER_SECOND ))
  fi
fi
load_seconds=0
[[ "${upload_seconds}" -gt 0 ]] && load_seconds="${IMAGE_LOAD_SECONDS}"

# BUNDLE_GZIP_SECONDS is deliberately excluded: this script runs against a
# bundle that already exists, so gzip is already paid. It stays documented
# above so the full pipeline cost is not understated.
eta_seconds=$(( upload_seconds + load_seconds + DEPLOY_SECONDS ))

if [[ "${json_output}" -eq 0 ]]; then
  printf '  %-34s %ss\n' "upload (skipped when image present)" "${upload_seconds}"
  printf '  %-34s %ss\n' "target-side image load" "${load_seconds}"
  printf '  %-34s %ss\n' "compose up + migrate + seed" "${DEPLOY_SECONDS}"
  printf '  %s%-34s %ss%s\n' "${C_HEAD}" "total before health gate" "${eta_seconds}" "${C_RESET}"
  printf '  %snot included: cargo release link (%ss cold / %ss warm) and container image build (%ss) —\n' "${C_DIM}" "${COLD_RELEASE_LINK_SECONDS}" "${WARM_RELEASE_LINK_SECONDS}" "${IMAGE_BUILD_SECONDS}"
  printf '  a source change pays those before this script can be run.%s\n' "${C_RESET}"
fi

# ---------------------------------------------------------------------------
# 6. Verdict

case "${status_overall}" in
  "${EXIT_BLOCK}") verdict="BLOCK"; verdict_colour="${C_BLOCK}" ;;
  "${EXIT_WARN}")  verdict="WARN";  verdict_colour="${C_WARN}" ;;
  *)               verdict="OK";    verdict_colour="${C_OK}" ;;
esac

if [[ "${json_output}" -eq 1 ]]; then
  json_bundle="null"
  [[ -n "${bundle_dir}" ]] && json_bundle="\"$(printf '%s' "${bundle_dir}" | sed 's/\\/\\\\/g; s/"/\\"/g')\""
  json_tag="null"
  [[ -n "${bundle_tag}" ]] && json_tag="\"${bundle_tag}\""
  blockers_json="$(printf '%s\n' "${BLOCKERS[@]:-}" | sed '/^$/d' | sed 's/\\/\\\\/g; s/"/\\"/g' | awk '{printf "%s\"%s\"", sep, $0; sep=","}')"
  warnings_json="$(printf '%s\n' "${WARNINGS[@]:-}" | sed '/^$/d' | sed 's/\\/\\\\/g; s/"/\\"/g' | awk '{printf "%s\"%s\"", sep, $0; sep=","}')"
  checks_json="$(printf '%s\n' "${JSON_ROWS[@]:-}" | awk '{printf "%s%s", sep, $0; sep=","}')"
  cat <<JSON
{
  "module": "${module_name}",
  "bundle": ${json_bundle},
  "imageTag": ${json_tag},
  "host": "${host_spec}",
  "environment": "${environment}",
  "verdict": "${verdict}",
  "etaSeconds": ${eta_seconds},
  "etaBreakdown": {"upload": ${upload_seconds}, "load": ${load_seconds}, "deploy": ${DEPLOY_SECONDS}},
  "blockers": [${blockers_json}],
  "warnings": [${warnings_json}],
  "checks": [${checks_json}]
}
JSON
else
  printf '\n%sVerdict: %s%s%s\n' "${C_HEAD}" "${verdict_colour}" "${verdict}" "${C_RESET}"
  if [[ "${status_overall}" -eq "${EXIT_BLOCK}" ]]; then
    printf 'Fix every BLOCK row before deploying: a deploy attempt would fail or take the surface down.\n'
  fi
fi

exit "${status_overall}"
