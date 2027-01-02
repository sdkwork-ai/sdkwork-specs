// Open platform integration guard for OPEN_LIBS_SPEC.md.
//
// Scans authored production source outside `sdkwork-open-libs` for direct third-party
// open-platform endpoint hosts and manifest dependencies on provider SDKs. Tests,
// fixtures, docs, specs, generated output, and build caches are excluded. Rust
// `#[cfg(test)]` blocks inside production files are skipped for the endpoint scan.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

// Mirrors the provider registry owned by sdkwork-open-libs. Keep in sync when a
// provider is added there.
export const PROVIDER_HOSTS = Object.freeze([
  'api.weixin.qq.com',
  'api.mch.weixin.qq.com',
  'api.storekit.itunes.apple.com',
  'api.storekit-sandbox.itunes.apple.com',
  'apple-pay-gateway.apple.com',
  'api-v4.mysubmail.com',
  'smssh1.253.com',
  'fcm.googleapis.com',
  'api.twilio.com',
  'api-m.sandbox.paypal.com',
  'api.stripe.com',
  'volcengineapi.com',
  'myhuaweicloud.com',
  'blob.core.windows.net',
  'storage.azure.com',
  'management.azure.com',
  'open.weixin.qq.com',
  'mp.weixin.qq.com',
  'api.alipay.com',
  'openapi.alipay.com',
  'openapi-sandbox.dl.alipaydev.com',
  'openauth.alipay.com',
  'api.weibo.com',
  'graph.qq.com',
  'api.twitter.com',
  'api.x.com',
  'twitter.com',
  'x.com',
  'graph.facebook.com',
  'www.facebook.com',
  'facebook.com',
  'oauth2.googleapis.com',
  'generativelanguage.googleapis.com',
  'www.googleapis.com',
  'api.deepseek.com',
  'api.moonshot.cn',
  'open.bigmodel.cn',
  'api.minimax.io',
  'api.minimaxi.com',
  'api.hunyuan.cloud.tencent.com',
  'qianfan.baidubce.com',
  'api.x.ai',
  'openrouter.ai',
  'api.openai.com',
  'api.anthropic.com',
  'texttospeech.googleapis.com',
  'accounts.google.com',
  'openidconnect.googleapis.com',
  'appleid.apple.com',
  'api.push.apple.com',
  'api.sandbox.push.apple.com',
  'open.douyin.com',
  'open.tiktokapis.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'github.com/login',
  'login.microsoftonline.com',
  'graph.microsoft.com',
  'api.linkedin.com',
  'www.linkedin.com',
  'access.line.me',
  'api.line.me',
  'discord.com',
  'slack.com',
  'openapi.baidu.com',
  'oauth-login.cloud.huawei.com',
  'account.cloud.huawei.com',
  'api.amazon.com',
  'www.amazon.com',
  'api.login.yahoo.com',
  'oauth.reddit.com',
  'www.reddit.com',
  'api-m.paypal.com',
  'checkout-test.adyen.com',
  'checkout-live.adyen.com',
  'www.paypal.com',
  'api.sendgrid.com',
  'api.resend.com',
  'api.postmarkapp.com',
  'api.mailgun.net',
  'aliyuncs.com',
  'alibabacloud.com',
  'myqcloud.com',
  'api.cloudflare.com',
  'dnsapi.cn',
  'acme-v02.api.letsencrypt.org',
  'acme-staging-v02.api.letsencrypt.org',
  'dv.acme-v02.api.pki.goog',
  'dv.acme-v02.test-api.pki.goog',
  'acme.zerossl.com',
  'api.buypass.com',
  'api.test4.buypass.no',
  'acme.ssl.com',
  'tencentcloudapi.com',
  'amazonaws.com',
  'microsoftonline.com',
  'agora.io',
  'livekit.cloud',
  'volces.com',
  'openspeech.bytedance.com',
]);

// Provider SDK / protocol dependencies that must live only in sdkwork-open-libs.
export const PROVIDER_DEPENDENCIES = Object.freeze([
  'wechatpay-rs',
  'wechat-rs',
  'alipay-sdk-rust',
  'alipay-rs',
  'weibo-sdk',
  'google-oauth',
  'oauth2',
  'openidconnect',
  'apple-signin',
  'facebook-sdk',
  'twitter-api-v2',
  'douyin-sdk',
  'qq-connect',
  'aws-sdk-s3',
  'aws-sdk-sesv2',
  'aws-sdk-ec2',
  '@aws-sdk/client-s3',
  '@aws-sdk/s3-request-presigner',
  'aliyun-sdk',
  'aliyun-sdk-oss',
  '@alicloud/pop-core',
  '@alicloud/oss',
  'tencentcloud-sdk-nodejs',
  'cos-nodejs-sdk-v5',
  'tencentcloud-sdk-python',
  'azure-sdk',
  '@azure/storage-blob',
  '@azure/identity',
  '@azure/msal-node',
  'stripe',
  '@stripe/stripe-js',
  '@paypal/react-paypal-js',
  '@sendgrid/mail',
  'mailgun.js',
  'postmark',
  'resend',
  'twilio',
  'agora-rtc-sdk-ng',
  'trtc-sdk-v5',
  'livekit-server-sdk',
  'opendal',
  'lettre',
  'aws-config',
  'aws-credential-types',
  'aws-sigv4',
  'aws-types',
]);

const SOURCE_EXTENSIONS = new Set([
  '.rs', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.java', '.kt', '.kts',
  '.go', '.py', '.cs', '.php', '.dart', '.swift', '.vue', '.svelte',
]);

const MANIFEST_FILES = new Set([
  'Cargo.toml', 'package.json', 'pom.xml', 'go.mod', 'build.gradle',
  'build.gradle.kts', 'pyproject.toml', '*.csproj', 'composer.json', 'pubspec.yaml',
]);

const GENERATED_FILE_PATTERN = /\.(?:generated|gen)\.[^/]+$/i;
const TEST_FILE_PATTERN = /\.(?:test|spec|node-test)\.[^/]+$/i;

const SKIP_DIRS = new Set([
  '.artifacts',
  '.git', '.github', 'node_modules', 'target', 'target-win', 'dist', 'dist-server', 'build',
  '.desktop-build',
  'coverage', '.next', '.turbo', '.sdkwork', '.tmp', 'tmp', 'tests', 'test', 'testing', '__tests__',
  'benches', 'examples', 'docs', 'specs', 'generated', 'sdks', 'migrations', 'deployments',
  '.venv', 'venv', 'site-packages', '__pycache__', '.gradle', '.idea', '.vscode', 'website', 'websites',
  'public', 'static', 'assets', 'data', 'locales', 'locale', 'sql', 'www', 'release',
  'cache', 'logs', 'out', 'artifacts', '.cache', '.workbuddy', '.screenshots', 'vendor',
  'third_party', 'third-party', 'external',
]);

const OWNER_REPO = 'sdkwork-open-libs';
const SELF_REPO = 'sdkwork-specs';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function hostPattern() {
  const hosts = [...PROVIDER_HOSTS].sort((a, b) => b.length - a.length).map(escapeRegExp);
  return new RegExp(`https?://(?:[a-z0-9-]+\\.)*(?:${hosts.join('|')})(?::[0-9]+)?(?:[/?#]|['"\`\\s)]|$)`, 'iu');
}

const HOST_PATTERN = hostPattern();

function isTestMarkerLine(line) {
  return /open-libs-exception["']?\s*:/iu.test(line);
}

// Returns code lines outside Rust #[cfg(test)] blocks. Every line keeps its original number.
function rustProductionLines(lines) {
  const out = [];
  let inTest = false;
  let depth = 0;
  let opened = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!inTest && /#\[cfg\(test\)\]/u.test(line)) {
      inTest = true;
      depth = 0;
      opened = false;
    }
    if (inTest) {
      for (const char of line) {
        if (char === '{') {
          depth += 1;
          opened = true;
        } else if (char === '}') {
          depth -= 1;
        }
      }
      if (opened && depth <= 0) inTest = false;
      continue;
    }
    out.push({ lineNumber: index + 1, text: line });
  }
  return out;
}

function validExceptionDate(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/u.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function scanManifest(file, base, text, add, markerLine) {
  if (!MANIFEST_FILES.has(base) && !base.endsWith('.csproj')) return;
  const manifest = text.split(/\r?\n/u);
  for (let index = 0; index < manifest.length; index += 1) {
    const line = manifest[index];
    if (markerLine(index + 1, line) || line.trim().startsWith('#')) continue;
    for (const dependency of PROVIDER_DEPENDENCIES) {
      const pattern = new RegExp(`(?:^|[\\s"'\\[=])${escapeRegExp(dependency)}[\\s"'\\]]`, 'u');
      if (pattern.test(line)) {
        add(file, index + 1, 'provider-sdk-dependency', `${dependency}: ${line.trim().slice(0, 160)}`);
      }
    }
  }
}

export function collectOpenLibsViolations(root, options = {}) {
  const { includeTests = false } = options;
  const violations = [];
  const repoName = path.basename(path.resolve(root));
  if (repoName === OWNER_REPO) return violations;
  const today = options.today ?? new Date().toISOString().slice(0, 10);

  function add(file, line, kind, detail) {
    const absolute = path.isAbsolute(file) ? file : path.resolve(root, file);
    violations.push({
      file: path.relative(root, absolute).split(path.sep).join('/'),
      line,
      kind,
      detail,
    });
  }

  const records = new Map();
  const recordPath = path.join(root, 'specs', 'open-libs-exceptions.json');
  if (existsSync(recordPath)) {
    try {
      const document = JSON.parse(readFileSync(recordPath, 'utf8'));
      if (!document || !Array.isArray(document.exceptions)) {
        throw new Error('exceptions array is required');
      }
      for (const [index, entry] of document.exceptions.entries()) {
        const problems = [];
        if (!entry || typeof entry !== 'object') {
          problems.push('entry must be an object');
        } else {
          for (const key of ['path', 'capability', 'reason', 'owner', 'expires']) {
            if (typeof entry[key] !== 'string' || !entry[key].trim()) problems.push(`missing ${key}`);
          }
          if (typeof entry.path === 'string'
            && (entry.path.includes('*') || entry.path.includes('\\') || entry.path.startsWith('/') || entry.path.includes('/../'))) {
            problems.push('path must be a repository-relative POSIX file path without wildcard');
          }
          if (typeof entry.expires === 'string' && entry.expires && !validExceptionDate(entry.expires)) {
            problems.push('expires must be YYYY-MM-DD');
          }
          if (typeof entry.path === 'string' && entry.path && !existsSync(path.join(root, entry.path))) {
            problems.push('record path does not exist in the repository');
          }
          if (typeof entry.path === 'string' && records.has(entry.path)) {
            problems.push('duplicate path');
          }
        }
        if (problems.length > 0) {
          add(recordPath, index + 1, 'invalid-exception-record', problems.join('; '));
        } else {
          records.set(entry.path, entry);
        }
      }
    } catch (error) {
      add(recordPath, 1, 'invalid-exception-record', error.message);
    }
  }

  function recordState(relPath) {
    const record = records.get(relPath);
    if (!record) return { allowed: false, kind: 'unrecorded-exception', detail: 'open-libs-exception marker has no matching record entry' };
    if (record.expires < today) {
      return {
        allowed: false,
        kind: 'expired-exception',
        detail: `exception expired ${record.expires}: ${record.capability} (${record.owner})`,
      };
    }
    return { allowed: true, record };
  }

  function scanFile(file) {
    const extension = path.extname(file).toLowerCase();
    const base = path.basename(file);
    try {
      if (statSync(file).size > 3_000_000) return;
    } catch {
      return;
    }
    const text = readFileSync(file, 'utf8');
    const relPath = path.relative(root, file).split(path.sep).join('/');
    const lines = text.split(/\r?\n/u);
    const reportedMarkerLines = new Set();

    const headMarkerIndex = lines.slice(0, 5).findIndex(isTestMarkerLine);
    if (headMarkerIndex >= 0) {
      const state = recordState(relPath);
      if (state.allowed) return;
      add(file, headMarkerIndex + 1, state.kind, state.detail);
      reportedMarkerLines.add(headMarkerIndex + 1);
    }

    function markerLine(lineNumber, line) {
      if (!isTestMarkerLine(line)) return false;
      if (!reportedMarkerLines.has(lineNumber)) {
        const state = recordState(relPath);
        if (!state.allowed) add(file, lineNumber, state.kind, state.detail);
        reportedMarkerLines.add(lineNumber);
      }
      return true;
    }

    if (extension === '.rs' && !includeTests) {
      for (const entry of rustProductionLines(lines)) {
        if (markerLine(entry.lineNumber, entry.text)) continue;
        if (HOST_PATTERN.test(entry.text)) {
          add(file, entry.lineNumber, 'provider-endpoint', entry.text.trim().slice(0, 200));
        }
      }
      scanManifest(file, base, text, add, markerLine);
      return;
    }
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (markerLine(index + 1, line)) continue;
      if (HOST_PATTERN.test(line)) {
        add(file, index + 1, 'provider-endpoint', line.trim().slice(0, 200));
      }
    }
    scanManifest(file, base, text, add, markerLine);
  }

  function walk(directory) {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)
          || entry.name.startsWith('.cargo-target')
          || entry.name.startsWith('.release-worktree')
          || entry.name.startsWith('.pnpm-store')
          || entry.name.startsWith('.tmp')
          || entry.name.endsWith('.git')) continue;
        if (entry.name === 'lib' && existsSync(path.join(directory, 'src'))) continue;
        if (existsSync(path.join(full, '.git'))) continue;
        walk(full);
      } else if (entry.isFile()) {
        if (GENERATED_FILE_PATTERN.test(entry.name)) continue;
        if (TEST_FILE_PATTERN.test(entry.name)) continue;
        const extension = path.extname(entry.name).toLowerCase();
        if (SOURCE_EXTENSIONS.has(extension) || MANIFEST_FILES.has(entry.name) || entry.name.endsWith('.csproj')) {
          scanFile(full);
        }
      }
    }
  }

  walk(path.resolve(root));
  return violations.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)));
}

export function workspaceRepositories(workspace) {
  const repositories = [];
  let entries;
  try {
    entries = readdirSync(workspace, { withFileTypes: true });
  } catch {
    return repositories;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('sdkwork-')) continue;
    if (entry.name === OWNER_REPO || entry.name === SELF_REPO) continue;
    const root = path.join(workspace, entry.name);
    if (!existsSync(path.join(root, '.git')) && !existsSync(path.join(root, 'AGENTS.md'))) continue;
    repositories.push(root);
  }
  return repositories.sort();
}

export function isOpenLibsOwner(root) {
  return path.basename(path.resolve(root)) === OWNER_REPO;
}

export function fileExists(pathValue) {
  try {
    return existsSync(pathValue) && statSync(pathValue).isFile();
  } catch {
    return false;
  }
}
