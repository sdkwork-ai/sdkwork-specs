/**
 * Build release-ready JavaScript and declarations for a composed TypeScript SDK.
 *
 * The source checkout keeps `main`/`exports` on `src/*.ts` for instant workspace
 * consumption. npm packages must ship built JavaScript. During packaging this
 * module:
 *   1. builds every generator-owned transport dist referenced by the facade;
 *   2. emits the composed facade to `dist/` without type checking (the generated
 *      transport is already type-checked by the generator);
 *   3. rewrites emitted relative specifiers to explicit `.js` files and generated
 *      transport `dist/` targets;
 *   4. rewrites package entrypoints to deployed JS/declaration targets.
 *
 * The caller restores the source package.json after `pnpm pack`; only the packed
 * tarball carries the release entrypoints.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { readJson, runCommand } from './util.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WORKSPACE_ROOT = path.resolve(SPECS_ROOT, '..');
const requireFromHere = createRequire(import.meta.url);
let cachedTypeScript = null;

function loadTypeScript() {
  if (cachedTypeScript) return cachedTypeScript;
  const candidates = [
    path.join(WORKSPACE_ROOT, 'sdkwork-sdk-generator', 'node_modules', 'typescript'),
    path.join(WORKSPACE_ROOT, 'node_modules', 'typescript'),
  ];
  for (const candidate of candidates) {
    try {
      cachedTypeScript = requireFromHere(candidate);
      return cachedTypeScript;
    } catch {
      // try the next workspace-local installation
    }
  }
  throw new Error('TypeScript compiler is required for composed SDK release builds (sdkwork-sdk-generator dependencies not found).');
}

function isDeclarationPath(value) {
  return /\.d\.(?:ts|mts|cts)$/u.test(value);
}

function isSourceEntry(value) {
  if (typeof value !== 'string' || !value.startsWith('./') || isDeclarationPath(value)) return false;
  if (value.startsWith('./dist/')) return false;
  if (value.includes('/generated/')) {
    return /\/generated\/.+\/src\//u.test(value) || /\.(?:ts|tsx|mts|cts)$/u.test(value);
  }
  return value.startsWith('./src/') || value.startsWith('./composed/') || /\.(?:ts|tsx|mts|cts)$/u.test(value);
}

function collectEntryTargets(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) collectEntryTargets(item, out);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) collectEntryTargets(item, out);
  return out;
}

/** Whether the package exposes source entrypoints that need a release build. */
export function requiresComposedReleaseBuild(pkg) {
  const targets = [pkg?.main, pkg?.module, pkg?.types, ...collectEntryTargets(pkg?.exports)];
  return targets.some(isSourceEntry);
}

function findGeneratedTransportRoots(packagePath) {
  const generatedRoot = path.join(packagePath, 'generated');
  if (!fs.existsSync(generatedRoot)) return [];
  const roots = [];
  function walk(dir, depth) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === 'node_modules') continue;
      const child = path.join(dir, entry.name);
      const manifestPath = path.join(child, 'package.json');
      if (fs.existsSync(manifestPath)) {
        const manifest = readJson(manifestPath);
        if (manifest && (manifest.sdkworkRole === 'transport' || String(manifest.name ?? '').includes('-generated-'))) {
          roots.push(child);
        }
        continue;
      }
      if (depth < 3) walk(child, depth + 1);
    }
  }
  walk(generatedRoot, 0);
  return roots;
}

function buildGeneratedTransports(packagePath) {
  const roots = findGeneratedTransportRoots(packagePath);
  for (const transportRoot of roots) {
    const manifest = readJson(path.join(transportRoot, 'package.json'));
    if (typeof manifest?.scripts?.build === 'string') {
      const result = runCommand('pnpm', ['-C', transportRoot, 'run', 'build'], {
        cwd: transportRoot,
        stdio: 'pipe',
      });
      if (result.error || result.status !== 0) {
        const tail = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().split(/\r?\n/u).slice(-8).join(' | ');
        return { ok: false, detail: `transport build failed at ${path.relative(packagePath, transportRoot)}${tail ? `: ${tail}` : ''}` };
      }
    }
    if (!fs.existsSync(path.join(transportRoot, 'dist'))) {
      return { ok: false, detail: `transport dist missing at ${path.relative(packagePath, transportRoot)}` };
    }
  }
  return { ok: true, roots };
}

function walkFiles(dir, predicate, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'tests' || entry.name === '__tests__') continue;
      walkFiles(fullPath, predicate, out);
    } else if (entry.isFile() && predicate(fullPath)) {
      out.push(fullPath);
    }
  }
  return out;
}

function collectFacadeSources(packagePath, pkg) {
  const files = new Set();
  const isSourceFile = (filePath) => {
    if (isDeclarationPath(filePath)) return false;
    if (!/\.(?:ts|tsx|mts|cts)$/u.test(filePath)) return false;
    return !/\.(?:test|spec)\.(?:ts|tsx|mts|cts)$/u.test(filePath);
  };
  for (const relativeDir of ['src', 'composed']) {
    const dir = path.join(packagePath, relativeDir);
    if (fs.existsSync(dir)) walkFiles(dir, isSourceFile, []).forEach((file) => files.add(file));
  }
  for (const target of collectEntryTargets(pkg.exports)) {
    if (!isSourceEntry(target)) continue;
    const filePath = path.resolve(packagePath, target);
    if (fs.existsSync(filePath) && isSourceFile(filePath)) files.add(filePath);
  }
  return [...files].sort();
}

function toImportSpecifier(outFile, targetFile, { declaration = false } = {}) {
  let target = targetFile;
  if (declaration && target.endsWith('.d.ts')) target = target.slice(0, -5) + '.js';
  let relative = path.relative(path.dirname(outFile), target).replace(/\\/gu, '/');
  if (!relative.startsWith('.')) relative = `./${relative}`;
  return relative;
}

function mapGeneratedSpecifier(specifier, outFile, packagePath) {
  const match = specifier.match(/(?:^|\/)generated\/(.+?)\/(?:src|dist)\/(.+)$/u);
  if (!match) return null;
  const generatedGroup = match[1];
  const rest = match[2].replace(/\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u, '');
  const distRoot = path.join(packagePath, 'dist', 'generated', ...generatedGroup.split('/'), 'src');
  const candidates = [
    path.join(distRoot, `${rest}.js`),
    path.join(distRoot, rest, 'index.js'),
    path.join(distRoot, `${rest}.mjs`),
    path.join(distRoot, rest, 'index.mjs'),
    path.join(distRoot, `${rest}.cjs`),
    path.join(distRoot, rest, 'index.cjs'),
  ];
  const target = candidates.find((candidate) => fs.existsSync(candidate));
  if (!target) return { error: `generated transport target not found: ${specifier}` };
  return { specifier: toImportSpecifier(outFile, target) };
}

function compileGeneratedRuntimeSources(packagePath) {
  const generatedRoot = path.join(packagePath, 'generated');
  const distDir = path.join(packagePath, 'dist');
  for (const transportRoot of findGeneratedTransportRoots(packagePath)) {
    const srcRoot = path.join(transportRoot, 'src');
    if (!fs.existsSync(srcRoot)) continue;
    const relativeGroup = path.relative(generatedRoot, transportRoot).replace(/\\/gu, '/');
    const targetRoot = path.join(distDir, 'generated', ...relativeGroup.split('/'), 'src');
    const sources = walkFiles(srcRoot, (candidate) => {
      if (isDeclarationPath(candidate)) return false;
      if (!/\.(?:ts|tsx|mts|cts)$/u.test(candidate)) return false;
      return !/\.(?:test|spec)\.(?:ts|tsx|mts|cts)$/u.test(candidate);
    }, []);

    if (sources.length > 0) {
      const ts = loadTypeScript();
      const program = ts.createProgram({
        rootNames: sources,
        options: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.NodeNext,
          moduleResolution: ts.ModuleResolutionKind.NodeNext,
          declaration: true,
          emitDeclarationOnly: false,
          noEmitOnError: false,
          skipLibCheck: true,
          noCheck: true,
          esModuleInterop: true,
          allowSyntheticDefaultImports: true,
          resolveJsonModule: true,
          jsx: ts.JsxEmit.ReactJSX,
          rewriteRelativeImportExtensions: true,
          rootDir: srcRoot,
          outDir: targetRoot,
          sourceMap: false,
          declarationMap: false,
          inlineSourceMap: false,
          newLine: ts.NewLineKind.LineFeed,
        },
      });
      const syntactic = program.getSyntacticDiagnostics().filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
      if (syntactic.length > 0) {
        return {
          ok: false,
          detail: `generated transport syntax errors at ${relativeGroup}: ${ts.formatDiagnostics(syntactic.slice(0, 3), { getCanonicalFileName: (f) => f, getCurrentDirectory: () => packagePath, getNewLine: () => '\n' })}`,
        };
      }
      const emitted = [];
      const emitResult = program.emit(undefined, (fileName, text) => {
        fs.mkdirSync(path.dirname(fileName), { recursive: true });
        fs.writeFileSync(fileName, text, 'utf8');
        emitted.push(fileName);
      });
      if (emitResult.emitSkipped) {
        return { ok: false, detail: `TypeScript skipped generated transport emit at ${relativeGroup}` };
      }
      for (const filePath of emitted) {
        if (filePath.endsWith('.js') || filePath.endsWith('.d.ts')) {
          rewriteSpecifiers(filePath, packagePath, filePath.endsWith('.d.ts'));
        }
      }
    }

    // Copy non-TypeScript runtime assets and declaration-only modules. Existing
    // JS files emitted by generator-local builds are preserved when a transport
    // has no TS source to compile.
    const copied = [];
    for (const filePath of walkFiles(srcRoot, (candidate) => /\.(?:js|cjs|mjs|json)$/u.test(candidate), [])) {
      const relative = path.relative(srcRoot, filePath);
      const destination = path.join(targetRoot, relative);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(filePath, destination);
      copied.push(destination);
    }
    for (const declarationPath of walkFiles(srcRoot, (candidate) => candidate.endsWith('.d.ts'), [])) {
      const stem = declarationPath.slice(0, -5);
      if (fs.existsSync(`${stem}.ts`) || fs.existsSync(`${stem}.tsx`) || fs.existsSync(`${stem}.mts`) || fs.existsSync(`${stem}.cts`)) continue;
      const relative = path.relative(srcRoot, declarationPath);
      const destination = path.join(targetRoot, relative);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(declarationPath, destination);
      copied.push(destination);
    }
    for (const filePath of copied) {
      if (/\.(?:js|cjs|mjs|d\.ts)$/u.test(filePath)) {
        rewriteSpecifiers(filePath, packagePath, filePath.endsWith('.d.ts'));
      }
    }
  }
  return { ok: true };
}

function mapLocalSpecifier(specifier, outFile, declaration) {
  const base = path.resolve(path.dirname(outFile), specifier);
  const ext = path.extname(base).toLowerCase();
  const runtimeExtensions = new Set(['.js', '.mjs', '.cjs']);
  if (runtimeExtensions.has(ext) && fs.existsSync(base)) {
    return toImportSpecifier(outFile, base);
  }
  const sourceExtensions = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);
  const stem = sourceExtensions.has(ext) ? base.slice(0, -ext.length) : base;
  const candidates = [
    `${stem}.js`, `${stem}.mjs`, `${stem}.cjs`,
    path.join(stem, 'index.js'), path.join(stem, 'index.mjs'), path.join(stem, 'index.cjs'),
    ...(declaration ? [`${stem}.d.ts`, path.join(stem, 'index.d.ts')] : []),
  ];
  const target = candidates.find((candidate) => fs.existsSync(candidate));
  if (target) return toImportSpecifier(outFile, target);
  if (fs.existsSync(base)) return toImportSpecifier(outFile, base);
  return toImportSpecifier(outFile, `${stem}.js`);
}

function rewriteSpecifiers(filePath, packagePath, declaration) {
  let text = fs.readFileSync(filePath, 'utf8');
  const mapSpecifier = (specifier) => {
    if (!specifier.startsWith('.')) return specifier;
    const generated = mapGeneratedSpecifier(specifier, filePath, packagePath);
    if (generated) return generated.specifier ?? specifier;
    return mapLocalSpecifier(specifier, filePath, declaration);
  };
  text = text.replace(/(\b(?:from|import)\s*\(?\s*['"])(\.[^'"]+)(['"])/gu, (match, prefix, specifier, suffix) => {
    const mapped = mapSpecifier(specifier);
    return mapped === specifier ? match : `${prefix}${mapped}${suffix}`;
  });
  text = text.replace(/(\brequire\s*\(\s*['"])(\.[^'"]+)(['"]\s*\))/gu, (match, prefix, specifier, suffix) => {
    const mapped = mapSpecifier(specifier);
    return mapped === specifier ? match : `${prefix}${mapped}${suffix}`;
  });
  fs.writeFileSync(filePath, text, 'utf8');
}

function emitFacade(packagePath, sources) {
  const ts = loadTypeScript();
  const distDir = path.join(packagePath, 'dist');
  const options = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    declaration: true,
    emitDeclarationOnly: false,
    noEmitOnError: false,
    skipLibCheck: true,
    noCheck: true,
    esModuleInterop: true,
    allowSyntheticDefaultImports: true,
    resolveJsonModule: true,
    jsx: ts.JsxEmit.ReactJSX,
    rewriteRelativeImportExtensions: true,
    rootDir: packagePath,
    outDir: distDir,
    sourceMap: false,
    declarationMap: false,
    inlineSourceMap: false,
    newLine: ts.NewLineKind.LineFeed,
  };
  const program = ts.createProgram({ rootNames: sources, options });
  const syntactic = program.getSyntacticDiagnostics().filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  if (syntactic.length > 0) {
    return { ok: false, detail: `facade syntax errors: ${ts.formatDiagnostics(syntactic.slice(0, 3), { getCanonicalFileName: (f) => f, getCurrentDirectory: () => packagePath, getNewLine: () => '\n' })}` };
  }
  const emitted = [];
  const ignoredPrefix = path.join(distDir, 'generated') + path.sep;
  const emitResult = program.emit(undefined, (fileName, text) => {
    if (fileName.startsWith(ignoredPrefix) || fileName.startsWith(path.join(distDir, 'node_modules') + path.sep)) return;
    fs.mkdirSync(path.dirname(fileName), { recursive: true });
    fs.writeFileSync(fileName, text, 'utf8');
    emitted.push(fileName);
  });
  if (emitResult.emitSkipped) {
    return { ok: false, detail: 'TypeScript skipped facade emit' };
  }
  for (const filePath of emitted) {
    if (filePath.endsWith('.js') || filePath.endsWith('.d.ts')) {
      rewriteSpecifiers(filePath, packagePath, filePath.endsWith('.d.ts'));
    }
  }
  // Declaration-only modules are part of the authored type surface. Copy
  // them when no TypeScript source with the same basename produced a fresh
  // declaration; stale emitted .d.ts files beside src are ignored.
  const emittedSet = new Set(emitted.map((file) => path.resolve(file)));
  for (const relativeDir of ['src', 'composed']) {
    const root = path.join(packagePath, relativeDir);
    if (!fs.existsSync(root)) continue;
    for (const declarationPath of walkFiles(root, (filePath) => filePath.endsWith('.d.ts'), [])) {
      const stem = declarationPath.slice(0, -5);
      if (fs.existsSync(`${stem}.ts`) || fs.existsSync(`${stem}.tsx`) || fs.existsSync(`${stem}.mts`) || fs.existsSync(`${stem}.cts`)) continue;
      const relative = path.relative(packagePath, declarationPath);
      const destination = path.join(distDir, relative);
      if (emittedSet.has(destination)) continue;
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(declarationPath, destination);
      rewriteSpecifiers(destination, packagePath, true);
    }
  }
  return { ok: true, distDir, emittedCount: emitted.length };
}

/** Build generated transports and composed facade artifacts into package/dist. */
export function buildComposedReleaseArtifacts(packagePath) {
  const pkg = readJson(path.join(packagePath, 'package.json'));
  if (!pkg) return { ok: false, detail: 'package.json missing or invalid' };
  const transportResult = compileGeneratedRuntimeSources(packagePath);
  if (!transportResult.ok) return transportResult;
  const sources = collectFacadeSources(packagePath, pkg);
  if (sources.length === 0) return { ok: false, detail: 'no composed TypeScript sources found to build' };
  const emitResult = emitFacade(packagePath, sources);
  if (!emitResult.ok) return emitResult;
  return { ok: true, detail: `built ${emitResult.emittedCount} composed release file(s)` };
}

function mapEntryTarget(value, declaration) {
  if (typeof value !== 'string' || !value.startsWith('./') || value.startsWith('./dist/')) return value;
  if (value.includes('/generated/')) {
    const match = value.match(/^\.\/(generated\/.+?)\/(?:src|dist)\/(.+?)\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u);
    if (match) {
      const outputExtension = declaration ? '.d.ts' : '.js';
      return `./dist/${match[1]}/src/${match[2]}${outputExtension}`;
    }
  }
  if (!isSourceEntry(value)) return value;
  const noExtension = value.replace(/\.(?:ts|tsx|mts|cts)$/u, '');
  return declaration ? `./dist/${noExtension.slice(2)}.d.ts` : `./dist/${noExtension.slice(2)}.js`;
}

function rootEntryTarget(value, declaration = false) {
  if (typeof value === 'string') {
    return declaration ? './dist/src/index.d.ts' : './dist/src/index.js';
  }
  if (Array.isArray(value)) return value.map((item) => rootEntryTarget(item, declaration));
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = rootEntryTarget(
      entry,
      key === 'types' ? true : (key === 'import' || key === 'default' || key === 'require' ? false : declaration),
    );
  }
  return result;
}

function rewriteExportConditions(value) {
  if (typeof value === 'string') return mapEntryTarget(value, false);
  if (Array.isArray(value)) return value.map(rewriteExportConditions);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'types') result[key] = mapEntryTarget(entry, true);
    else result[key] = rewriteExportConditions(entry);
  }
  return result;
}

/** Return a release package.json whose entrypoints target dist artifacts. */
export function prepareComposedReleasePackageJson(pkg) {
  const release = JSON.parse(JSON.stringify(pkg));
  for (const field of ['main', 'module']) {
    if (typeof release[field] === 'string') release[field] = './dist/src/index.js';
  }
  if (typeof release.types === 'string') release.types = './dist/src/index.d.ts';
  if (release.exports !== undefined) {
    const rootExport = release.exports?.['.'];
    release.exports = rewriteExportConditions(release.exports);
    if (rootExport !== undefined) release.exports['.'] = rootEntryTarget(rootExport);
  }
  if (release.type !== 'module') release.type = 'module';
  if (Array.isArray(release.files)) {
    // Release tarballs ship the compiled dist tree only. Source trees and the
    // generator-owned generated/ directory are development inputs; their
    // runtime and declaration modules are emitted under dist.
    const preserved = release.files.filter((entry) => {
      const topLevel = String(entry).replace(/^\.\//u, '').split('/')[0];
      return !['src', 'composed', 'generated'].includes(topLevel);
    });
    release.files = [...new Set(['dist', 'README.md', 'LICENSE', ...preserved])];
  } else if (release.files === undefined) {
    release.files = ['dist', 'README.md', 'LICENSE'];
  }
  if (!release.publishConfig || typeof release.publishConfig !== 'object') {
    release.publishConfig = { access: 'public', registry: 'https://registry.npmjs.org/' };
  } else {
    release.publishConfig = {
      ...release.publishConfig,
      access: release.publishConfig.access ?? 'public',
      registry: release.publishConfig.registry ?? 'https://registry.npmjs.org/',
    };
  }
  return release;
}
