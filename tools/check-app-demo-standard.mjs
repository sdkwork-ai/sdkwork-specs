#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const ARCHITECTURES = new Set([
  'pc', 'pad', 'h5', 'static-web', 'flutter-mobile', 'mini-program',
  'android-mobile', 'ios-mobile', 'harmony-mobile', 'uniapp', 'uniappx',
  'unity', 'desktop', 'server', 'api',
]);
const APP_TYPES = new Set([
  'NONE', 'SDK', 'PPT', 'APP_HTML', 'APP_VUE', 'APP_FLUTTER', 'APP_UNIAPP',
  'APP_REACT', 'APP_UNITY', 'APP_HARMONY', 'VIDEO', 'POSTER',
]);
const ENVIRONMENTS = new Set(['development', 'test', 'staging', 'demo', 'production']);
const FEATURE_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const ROUTE_NAMESPACE_RE = /^app\.demo\.[a-z0-9-]+$/u;

function parseArgs(argv) {
  const args = { root: null, appRoots: [], feature: null, listFeatures: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--root') {
      args.root = path.resolve(argv[i + 1] ?? '.');
      i += 1;
    } else if (flag === '--app-root') {
      args.appRoots.push(path.resolve(argv[i + 1] ?? '.'));
      i += 1;
    } else if (flag === '--feature') {
      args.feature = argv[i + 1] ?? null;
      i += 1;
    } else if (flag === '--list-features') {
      args.listFeatures = true;
    }
  }
  if (!args.root && args.appRoots.length === 0) args.root = process.cwd();
  return args;
}

function walkJson(dir, fileName, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'build' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJson(full, fileName, out);
    else if (entry.isFile() && entry.name === fileName) out.push(full);
  }
  return out;
}

function validateManifest(manifestPath, repoRoot, errors, featuresOut) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/u, ''));
  } catch (error) {
    errors.push(`${path.relative(repoRoot, manifestPath)}: invalid JSON (${error.message})`);
    return;
  }
  const rel = path.relative(repoRoot, manifestPath);
  if (manifest.schemaVersion !== 1) errors.push(`${rel}: schemaVersion must be 1`);
  if (manifest.kind !== 'sdkwork.app.demo') errors.push(`${rel}: kind must be sdkwork.app.demo`);
  if (typeof manifest.applicationKey !== 'string' || !manifest.applicationKey.trim()) errors.push(`${rel}: applicationKey is required`);
  if (!ARCHITECTURES.has(manifest.architecture)) errors.push(`${rel}: unsupported architecture ${JSON.stringify(manifest.architecture)}`);
  if (!APP_TYPES.has(manifest.appType)) {
    errors.push(`${rel}: appType must be one of APP_MANIFEST_SPEC values; received ${JSON.stringify(manifest.appType)}`);
  }
  if (typeof manifest.runtimeTarget !== 'string' || !manifest.runtimeTarget.trim()) errors.push(`${rel}: runtimeTarget is required`);
  if (typeof manifest.packageName !== 'string' || !manifest.packageName.trim()) errors.push(`${rel}: packageName is required`);
  if (typeof manifest.packagePath !== 'string' || !manifest.packagePath.trim()) {
    errors.push(`${rel}: packagePath is required`);
    return;
  }
  const packageRoot = path.resolve(repoRoot, manifest.packagePath);
  if (!fs.existsSync(packageRoot) || !fs.statSync(packageRoot).isDirectory()) {
    errors.push(`${rel}: packagePath ${manifest.packagePath} does not exist`);
    return;
  }
  if (!fs.existsSync(path.join(packageRoot, 'README.md'))) errors.push(`${rel}: package README.md is missing`);
  const packageManifestPath = ['package.json', 'pubspec.yaml', 'oh-package.json5']
    .map((name) => path.join(packageRoot, name))
    .find((candidate) => fs.existsSync(candidate));
  if (!packageManifestPath) {
    errors.push(`${rel}: package manifest (package.json/pubspec.yaml/oh-package.json5) is missing`);
  } else if (packageManifestPath.endsWith('package.json')) {
    try {
      const packageManifest = JSON.parse(fs.readFileSync(packageManifestPath, 'utf8').replace(/^\uFEFF/u, ''));
      if (packageManifest.name !== manifest.packageName) {
        errors.push(`${rel}: packageName ${manifest.packageName} must equal package.json name ${packageManifest.name}`);
      }
    } catch (error) {
      errors.push(`${rel}: package.json invalid (${error.message})`);
    }
  } else if (packageManifestPath.endsWith('pubspec.yaml')) {
    const pubspec = fs.readFileSync(packageManifestPath, 'utf8');
    if (!new RegExp(`^name:\\s*${manifest.packageName}\\s*$`, 'mu').test(pubspec)) {
      errors.push(`${rel}: packageName must equal pubspec.yaml name ${manifest.packageName}`);
    }
  } else if (packageManifestPath.endsWith('oh-package.json5')) {
    try {
      const ohPackage = JSON.parse(fs.readFileSync(packageManifestPath, 'utf8').replace(/^\uFEFF/u, ''));
      if (ohPackage.name !== manifest.packageName) {
        errors.push(`${rel}: packageName ${manifest.packageName} must equal oh-package.json5 name ${ohPackage.name}`);
      }
    } catch (error) {
      errors.push(`${rel}: oh-package.json5 invalid (${error.message})`);
    }
  }
  if (typeof manifest.routeNamespace !== 'string' || !ROUTE_NAMESPACE_RE.test(manifest.routeNamespace)) {
    errors.push(`${rel}: routeNamespace must match app.demo.<app-suffix>`);
  }
  if (typeof manifest.entry !== 'string' || !fs.existsSync(path.resolve(packageRoot, manifest.entry))) {
    errors.push(`${rel}: package entry ${JSON.stringify(manifest.entry)} does not exist`);
  }
  const enabled = Array.isArray(manifest.enabledByDefaultIn) ? manifest.enabledByDefaultIn : [];
  if (enabled.length === 0) errors.push(`${rel}: enabledByDefaultIn must be a non-empty array`);
  if (enabled.some((env) => !ENVIRONMENTS.has(env))) errors.push(`${rel}: enabledByDefaultIn contains an unsupported environment`);
  if (enabled.includes('production')) errors.push(`${rel}: production must not be enabled by default for demo packages`);
  if (!Array.isArray(manifest.features) || manifest.features.length === 0) {
    errors.push(`${rel}: features must be a non-empty array`);
    return;
  }
  const ids = new Set();
  const routeIds = new Set();
  for (const [index, feature] of manifest.features.entries()) {
    const label = `${rel}#features[${index}]`;
    if (!feature || typeof feature !== 'object') {
      errors.push(`${label}: feature must be an object`);
      continue;
    }
    for (const field of ['id', 'title', 'description', 'routeId', 'capability', 'entry', 'verification']) {
      if (typeof feature[field] !== 'string' || !feature[field].trim()) errors.push(`${label}: ${field} is required`);
    }
    if (feature.id) {
      if (!FEATURE_ID_RE.test(feature.id)) errors.push(`${label}: id must be kebab-case`);
      if (ids.has(feature.id)) errors.push(`${label}: duplicate feature id ${feature.id}`);
      ids.add(feature.id);
    }
    if (feature.routeId) {
      if (manifest.routeNamespace && !feature.routeId.startsWith(`${manifest.routeNamespace}.`)) {
        errors.push(`${label}: routeId must start with ${manifest.routeNamespace}.`);
      }
      if (routeIds.has(feature.routeId)) errors.push(`${label}: duplicate routeId ${feature.routeId}`);
      routeIds.add(feature.routeId);
    }
    if (!Array.isArray(feature.sdkOperations) || feature.sdkOperations.length === 0 ||
        feature.sdkOperations.some((operation) => typeof operation !== 'string' || !operation.trim())) {
      errors.push(`${label}: sdkOperations must be a non-empty string array`);
    }
    if (!Array.isArray(feature.steps) || feature.steps.length === 0 ||
        feature.steps.some((step) => typeof step !== 'string' || !step.trim())) {
      errors.push(`${label}: steps must be a non-empty string array`);
    }
    if (typeof feature.entry === 'string' && !fs.existsSync(path.resolve(packageRoot, feature.entry))) {
      errors.push(`${label}: entry ${feature.entry} does not exist`);
    }
    if (feature && typeof feature === 'object') {
      featuresOut.push({
        applicationKey: manifest.applicationKey,
        architecture: manifest.architecture,
        packageName: manifest.packageName,
        packagePath: manifest.packagePath,
        id: feature.id,
        title: feature.title,
        routeId: feature.routeId,
        capability: feature.capability,
        sdkOperations: feature.sdkOperations,
        steps: feature.steps,
        verification: feature.verification,
      });
    }
  }
}

const args = parseArgs(process.argv.slice(2));
const appRoots = [...args.appRoots];
if (appRoots.length === 0) {
  const appsDir = path.join(args.root, 'apps');
  if (fs.existsSync(appsDir)) {
    for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('__')) appRoots.push(path.join(appsDir, entry.name));
    }
  } else {
    appRoots.push(args.root);
  }
}

const errors = [];
const allFeatures = [];
let manifestCount = 0;
for (const appRoot of appRoots) {
  const manifests = walkJson(appRoot, 'demo.manifest.json');
  if (manifests.length === 0) {
    errors.push(`${path.relative(args.root, appRoot)}: missing demo.manifest.json`);
    continue;
  }
  for (const manifest of manifests) {
    manifestCount += 1;
    validateManifest(manifest, args.root, errors, allFeatures);
  }
}

if (args.feature) {
  const matches = allFeatures.filter((feature) => feature.id === args.feature);
  if (matches.length === 0) errors.push(`feature ${args.feature}: no demo feature with this id was found`);
  if (matches.length > 0) console.log(JSON.stringify(matches, null, 2));
}
if (args.listFeatures && !args.feature) {
  console.log(JSON.stringify(allFeatures, null, 2));
}

if (errors.length > 0) {
  console.error(`App demo standard check failed (${errors.length} error(s)):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}
if (!args.listFeatures && !args.feature) {
  console.log(`App demo standard check passed (${appRoots.length} app root(s), ${manifestCount} demo manifest(s), ${allFeatures.length} feature demo(s)).`);
}
