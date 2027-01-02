#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_APP_TYPE_BY_ARCH = {
  pc: 'APP_REACT',
  pad: 'APP_REACT',
  h5: 'APP_REACT',
  'static-web': 'APP_HTML',
  'flutter-mobile': 'APP_FLUTTER',
  'mini-program': 'APP_UNIAPP',
  'android-mobile': 'APP_REACT',
  'ios-mobile': 'APP_REACT',
  'harmony-mobile': 'APP_HARMONY',
  uniapp: 'APP_UNIAPP',
  uniappx: 'APP_UNIAPP',
  unity: 'APP_UNITY',
  desktop: 'APP_REACT',
  server: 'NONE',
  api: 'SDK',
};
const ARCH_BY_APP_TYPE = {
  APP_REACT: 'pc',
  APP_VUE: 'uniapp',
  APP_HTML: 'static-web',
  APP_FLUTTER: 'flutter-mobile',
  APP_UNIAPP: 'uniapp',
  APP_UNITY: 'unity',
  APP_HARMONY: 'harmony-mobile',
  SDK: 'api',
  NONE: 'server',
  PPT: 'static-web',
  VIDEO: 'static-web',
  POSTER: 'static-web',
};
const RUNTIME_TARGET_BY_ARCH = {
  pc: 'browser',
  pad: 'tablet',
  h5: 'browser',
  'static-web': 'static-web',
  'flutter-mobile': 'flutter-mobile',
  'mini-program': 'mini-program',
  'android-mobile': 'android-mobile',
  'ios-mobile': 'ios-mobile',
  'harmony-mobile': 'harmony-native',
  uniapp: 'uniapp',
  uniappx: 'uniappx',
  unity: 'unity',
  desktop: 'desktop',
  server: 'server',
  api: 'api',
};

function parseArgs(argv) {
  const options = { features: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => argv[++i];
    if (flag === '--root') options.root = path.resolve(next() ?? '.');
    else if (flag === '--app-root') options.appRoot = next();
    else if (flag === '--application-key') options.applicationKey = next();
    else if (flag === '--architecture') options.architecture = next();
    else if (flag === '--app-type') options.appType = next();
    else if (flag === '--package-name') options.packageName = next();
    else if (flag === '--package-dir') options.packageDir = next();
    else if (flag === '--feature') options.features.push(next());
    else if (flag === '--dry-run') options.dryRun = true;
    else if (flag === '--force') options.force = true;
    else if (flag === '--help' || flag === '-h') options.help = true;
    else throw new Error(`Unknown argument: ${flag}`);
  }
  options.root = options.root ?? process.cwd();
  return options;
}

function usage() {
  return `Usage: node scaffold-app-demo.mjs --root <repo-root> --app-root <apps/app> [options]\n\nOptions:\n  --architecture <arch>       pc|pad|h5|static-web|flutter-mobile|mini-program|android-mobile|ios-mobile|harmony-mobile|uniapp|uniappx|unity|desktop|server|api\n  --app-type <APP_TYPE>       Optional APP_MANIFEST_SPEC appType; defaults from architecture\n  --application-key <key>     Defaults to app-root basename\n  --package-name <name>       Defaults from application/architecture\n  --package-dir <relative>    Defaults to packages/<package-name> (or demos/ for server/api)\n  --feature <id>              Repeatable feature id; defaults to demo-feature\n  --dry-run                   Print planned files without writing\n  --force                     Overwrite an existing demo.manifest.json\n`;
}

function slugify(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function titleize(id) {
  return id.split('-').filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join(' ');
}

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function writeFile(root, relativePath, content, dryRun, planned) {
  const full = path.resolve(root, relativePath);
  planned.push(relativePath);
  if (dryRun) return;
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

const options = parseArgs(process.argv.slice(2));
if (options.help) {
  console.log(usage());
  process.exit(0);
}
if (!options.appRoot) {
  console.error('--app-root is required\n\n' + usage());
  process.exit(1);
}
if (!options.architecture && !options.appType) {
  console.error('one of --architecture or --app-type is required\n\n' + usage());
  process.exit(1);
}
const architecture = options.architecture ?? ARCH_BY_APP_TYPE[options.appType];
if (!architecture || !DEFAULT_APP_TYPE_BY_ARCH[architecture]) {
  console.error(`Unsupported architecture/appType combination: ${options.architecture ?? ''} ${options.appType ?? ''}`);
  process.exit(1);
}
const appType = options.appType ?? DEFAULT_APP_TYPE_BY_ARCH[architecture];
if (!Object.prototype.hasOwnProperty.call(ARCH_BY_APP_TYPE, appType)) {
  console.error(`Unsupported appType: ${appType}`);
  process.exit(1);
}
const appRootRelative = toPosix(path.relative(options.root, path.resolve(options.root, options.appRoot)));
const appRootName = path.basename(appRootRelative);
const applicationKey = options.applicationKey ?? appRootName;
const packageName = options.packageName ?? (
  architecture === 'flutter-mobile'
    ? `${appRootName.replace(/-/g, '_')}_demo`
    : `@sdkwork/${appRootName}-demo`
);
const packageSlug = packageName.replace(/^@/, '').replace(/\//g, '-');
const packageDir = options.packageDir ?? (
  architecture === 'server' || architecture === 'api' || architecture === 'static-web'
    ? `demos/${packageSlug}`
    : (architecture === 'android-mobile' || architecture === 'ios-mobile' || architecture === 'unity'
      ? `${packageSlug}`
      : `packages/${packageSlug}`)
);
const packagePathRelative = toPosix(path.join(appRootRelative, packageDir));
const manifestPath = path.join(packagePathRelative, 'demo.manifest.json');
if (fs.existsSync(path.resolve(options.root, manifestPath)) && !options.force && !options.dryRun) {
  console.error(`Refusing to overwrite existing demo package: ${manifestPath} (use --force to overwrite)`);
  process.exit(1);
}
const entry = architecture === 'flutter-mobile'
  ? `lib/${packageName}.dart`
  : (architecture === 'harmony-mobile' ? 'src/main/ets/Index.ets' : (['pc', 'pad', 'h5', 'desktop', 'static-web'].includes(architecture) ? 'src/index.tsx' : 'src/index.ts'));
const featureIds = options.features.length > 0 ? options.features.map(slugify) : ['demo-feature'];
const routeNamespace = `app.demo.${slugify(applicationKey)}`;
const featureEntries = featureIds.map((id) => ({
  id,
  title: titleize(id),
  description: `Demonstrates ${titleize(id)} for ${applicationKey}.`,
  routeId: `${routeNamespace}.${id}`,
  capability: 'application',
  sdkOperations: [`${applicationKey}.${id}`],
  entry,
  steps: ['Open demo feature', 'Run demo action', 'Verify result/error state'],
  verification: `check-app-demo-standard --feature ${id}`,
}));

const planned = [];
writeFile(options.root, path.join(packagePathRelative, 'README.md'), `# ${packageName}\n\nIndependent demo package for \`${applicationKey}\` (${architecture} / ${appType}).\n\n- Manifest: \`demo.manifest.json\`\n- Route namespace: \`${routeNamespace}\`\n- Features: ${featureIds.join(', ')}\n\nEnable only in development, test, staging, and demo environments; production is disabled by default.\n`, options.dryRun, planned);

if (architecture === 'flutter-mobile') {
  writeFile(options.root, path.join(packagePathRelative, 'pubspec.yaml'), `name: ${packageName}\ndescription: Independent demo package for ${applicationKey}\nversion: 0.1.0\npublish_to: none\n\nenvironment:\n  sdk: ">=3.5.0 <4.0.0"\n  flutter: ">=3.24.0"\n\ndependencies:\n  flutter:\n    sdk: flutter\n`, options.dryRun, planned);
  writeFile(options.root, path.join(packagePathRelative, entry), `library ${packageName};\n\nexport 'src/demo_registry.dart';\n`, options.dryRun, planned);
  writeFile(options.root, path.join(packagePathRelative, 'lib/src/demo_registry.dart'), `class ${packageName.split('_').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}Feature {\n  const ${packageName.split('_').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}Feature({required this.id, required this.routeId});\n  final String id;\n  final String routeId;\n}\n\nconst List<${packageName.split('_').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}Feature> demoFeatures = <${packageName.split('_').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}Feature>[];\n`, options.dryRun, planned);
} else if (architecture === 'harmony-mobile') {
  writeFile(options.root, path.join(packagePathRelative, 'package.json'), JSON.stringify({ name: packageName, private: true, version: '0.1.0', type: 'module', sdkwork: { role: 'harmony-arkts-demo-contract' } }, null, 2) + '\n', options.dryRun, planned);
  writeFile(options.root, path.join(packagePathRelative, 'oh-package.json5'), JSON.stringify({ name: packageName, version: '0.1.0', description: `Independent demo package for ${applicationKey}`, main: 'src/main/ets/Index.ets' }, null, 2) + '\n', options.dryRun, planned);
  writeFile(options.root, path.join(packagePathRelative, entry), `export interface DemoFeature { readonly id: string; readonly routeId: string; }\nexport const IM_DEMO_FEATURES: readonly DemoFeature[] = [${featureEntries.map((feature) => `{ id: '${feature.id}', routeId: '${feature.routeId}' }`).join(', ')}];\n`, options.dryRun, planned);
} else {
  writeFile(options.root, path.join(packagePathRelative, 'package.json'), JSON.stringify({ name: packageName, private: true, version: '0.1.0', type: 'module', main: `./${entry}`, exports: { '.': `./${entry}`, './manifest': './demo.manifest.json' } }, null, 2) + '\n', options.dryRun, planned);
  const content = entry.endsWith('.tsx')
    ? `export const demoFeatures = ${JSON.stringify(featureEntries.map(({ id, title, routeId }) => ({ id, title, routeId })), null, 2)};\nexport default function DemoPage() {\n  return null;\n}\n`
    : `export const demoFeatures = ${JSON.stringify(featureEntries.map(({ id, title, routeId }) => ({ id, title, routeId })), null, 2)};\n`;
  writeFile(options.root, path.join(packagePathRelative, entry), content, options.dryRun, planned);
}

const manifest = {
  schemaVersion: 1,
  kind: 'sdkwork.app.demo',
  applicationKey,
  architecture,
  appType,
  runtimeTarget: RUNTIME_TARGET_BY_ARCH[architecture],
  packageName,
  packagePath: packagePathRelative,
  routeNamespace,
  entry,
  enabledByDefaultIn: ['development', 'test', 'staging', 'demo'],
  features: featureEntries,
};
writeFile(options.root, manifestPath, JSON.stringify(manifest, null, 2) + '\n', options.dryRun, planned);
console.log(JSON.stringify({ dryRun: Boolean(options.dryRun), manifest: manifestPath, packagePath: packagePathRelative, architecture, appType, features: featureIds, files: planned }, null, 2));
