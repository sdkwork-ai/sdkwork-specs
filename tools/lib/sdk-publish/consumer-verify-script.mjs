import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const packageName = process.argv[2];
if (!packageName) {
  console.error('usage: consumer-verify-script.mjs <package-name>');
  process.exit(2);
}

const require = createRequire(import.meta.url);
const packageRoot = path.join(process.cwd(), 'node_modules', ...packageName.split('/'));
const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));

function collectTargets(value, condition = '', out = []) {
  if (typeof value === 'string') {
    out.push({ kind: condition || 'import', target: value });
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTargets(item, condition, out);
    return out;
  }
  if (value && typeof value === 'object') {
    if (typeof value.import === 'string') out.push({ kind: 'import', target: value.import });
    else if (value.import) collectTargets(value.import, 'import', out);
    if (typeof value.default === 'string') out.push({ kind: 'import', target: value.default });
    if (typeof value.require === 'string') out.push({ kind: 'require', target: value.require });
    if (typeof value.node === 'string') out.push({ kind: 'require', target: value.node });
    else if (value.node) collectTargets(value.node, 'node', out);
    if (!out.length) {
      for (const [key, nested] of Object.entries(value)) {
        if (!['types', 'browser'].includes(key)) collectTargets(nested, key, out);
      }
    }
  }
  return out;
}

function isNonJsAsset(target) {
  return /\.(?:css|scss|less|sass|json|wasm|png|jpe?g|gif|svg|webp|woff2?|ttf|eot)$/iu.test(String(target));
}

const entries = [];
if (pkg.exports && typeof pkg.exports === 'object' && !Array.isArray(pkg.exports)) {
  const keys = Object.keys(pkg.exports);
  const conditionsOnly = keys.length > 0 && keys.every((key) => !key.startsWith('.'));
  if (conditionsOnly) entries.push(['.', pkg.exports]);
  else for (const [subpath, value] of Object.entries(pkg.exports)) entries.push([subpath, value]);
} else if (typeof pkg.exports === 'string') {
  entries.push(['.', pkg.exports]);
} else {
  entries.push(['.', { import: pkg.module || pkg.main }]);
}

const results = [];
const failures = [];
const jsSubpaths = [];
let checked = 0;
for (const [subpath, value] of entries) {
  if (subpath.includes('*')) { results.push({ subpath, skipped: 'pattern export' }); continue; }
  const targets = collectTargets(value);
  if (targets.length === 0) { results.push({ subpath, skipped: 'no JS target' }); continue; }
  const jsTargets = targets.filter((target) => !isNonJsAsset(target.target));
  if (jsTargets.length > 0) jsSubpaths.push(subpath === '.' ? packageName : packageName + subpath.slice(1));
  for (const target of targets) {
    if (isNonJsAsset(target.target)) { results.push({ subpath, skipped: 'non-JS asset', target: target.target }); continue; }
    const spec = subpath === '.' ? packageName : packageName + subpath.slice(1);
    checked += 1;
    try {
      const loaded = target.kind === 'require' ? require(spec) : await import(spec);
      results.push({ subpath, kind: target.kind, ok: true, exports: Object.keys(loaded).length });
    } catch (error) {
      const failure = { subpath, kind: target.kind, target: target.target, error: String(error?.message || error) };
      results.push({ ...failure, ok: false });
      failures.push(failure);
    }
  }
}

console.log(JSON.stringify({ packageName, checked, ok: checked - failures.length, failed: failures.length, failures, jsSubpaths, results }));
if (failures.length > 0) process.exitCode = 1;
