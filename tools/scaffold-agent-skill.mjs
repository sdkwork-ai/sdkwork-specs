#!/usr/bin/env node
/**
 * Create a structurally valid SDKWork Skill package in its owning module.
 *
 *   node tools/scaffold-agent-skill.mjs --root ../sdkwork-generations \
 *     --name image-generation --owner sdkwork-generations \
 *     --description "Use when generating a new image." \
 *     --sdk @sdkwork/generations-app-sdk \
 *     --operation generations.images.textToImage
 *
 * The generated script is a starter only. The capability owner must replace
 * the generic target dispatcher and request-contract TODOs with the named
 * workflow before shipping the skill.
 */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url))
const TEMPLATE_DIR = path.join(TOOL_DIR, 'templates', 'agent-skill')
const CHECKER = path.join(TOOL_DIR, 'check-agent-skills.mjs')
const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const OPERATION_PATTERN = /^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+$/u
const SDK_PATTERN = /^@sdkwork\/[a-z0-9]+(?:-[a-z0-9]+)*-app-sdk$/u
const MAX_NAME_CHARS = 64
const MAX_DESCRIPTION_CHARS = 1024

function usage() {
  return [
    'Usage:',
    '  node tools/scaffold-agent-skill.mjs --root <module-root> --name <skill-name> \\',
    '    --sdk <@sdkwork/domain-app-sdk> --operation <generated.operationId> [--operation ...]',
    '',
    'Options:',
    '  --root <dir>          owning module root (default: cwd)',
    '  --name <kebab>        new skill name, lowercase kebab-case (required)',
    '  --sdk <package>       owning generated app SDK package (required)',
    '  --operation <id>      generated app-api operationId; repeat for multiple operations',
    '  --description <text>  one-line Use when trigger (default: TODO trigger)',
    '  --owner <text>        owning module or team (default: root directory name)',
    '  --module <text>       owning module (default: owner)',
    '  --no-check            skip the post-write skill checker',
    '  --help                show this message',
    '',
    'The command never overwrites an existing skill. The generated starter must be replaced',
    'with the capability owner\'s named workflow and complete request-contract reference.',
  ].join('\n')
}

function fail(message) {
  console.error(`scaffold-agent-skill: ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    name: '',
    owner: '',
    module: '',
    description: '',
    sdk: '',
    operations: [],
    check: true,
    help: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--no-check') {
      options.check = false
    } else if (arg === '--root') {
      options.root = argv[++index] ?? ''
    } else if (arg === '--name') {
      options.name = argv[++index] ?? ''
    } else if (arg === '--owner') {
      options.owner = argv[++index] ?? ''
    } else if (arg === '--module') {
      options.module = argv[++index] ?? ''
    } else if (arg === '--description') {
      options.description = argv[++index] ?? ''
    } else if (arg === '--sdk') {
      options.sdk = argv[++index] ?? ''
    } else if (arg === '--operation') {
      options.operations.push(argv[++index] ?? '')
    } else {
      fail(`unknown argument: ${arg}\n\n${usage()}`)
    }
  }
  return options
}

function titleOf(name) {
  return name
    .split('-')
    .filter(Boolean)
    .map((part) => `${part[0].toUpperCase()}${part.slice(1)}`)
    .join(' ')
}

function oneLine(value) {
  return value.replace(/\s+/gu, ' ').trim()
}

function markdownCell(value) {
  return value.replaceAll('|', '\\|')
}

function render(templateName, replacements) {
  let output = readFileSync(path.join(TEMPLATE_DIR, templateName), 'utf8')
  for (const [key, value] of Object.entries(replacements)) {
    output = output.replaceAll(`{{${key}}}`, value)
  }
  if (/\{\{[A-Za-z][A-Za-z0-9]*\}\}/u.test(output)) {
    fail(`template ${templateName} contains an unresolved placeholder`)
  }
  return output
}

function initialReadme(name, description) {
  return [
    '# Module Skills',
    '',
    'Agent skills in this module live under `skills/<skill-name>/`. Each follows',
    '`AGENT_SKILLS_SPEC.md` and, when executable, `SKILL_CAPABILITY_PROTOCOL_SPEC.md`.',
    '',
    '| Skill | Use when | Path |',
    '|---|---|---|',
    `| \`${name}\` | ${markdownCell(description)} | \`${name}/SKILL.md\` |`,
    '',
    'Verify from the repository root:',
    '',
    '```bash',
    'node ../sdkwork-specs/tools/check-agent-skills.mjs --root .',
    '```',
    '',
  ].join('\n')
}

function updatedReadme(readme, name, description) {
  if (!readme.includes('AGENT_SKILLS_SPEC.md')) {
    fail('skills/README.md does not cite AGENT_SKILLS_SPEC.md; refusing to treat it as an agent-skill index')
  }
  const lines = readme.split(/\r?\n/u)
  const header = lines.findIndex((line) => /^\|\s*Skill\s*\|\s*Use when\s*\|\s*Path\s*\|\s*$/iu.test(line))
  if (header === -1) {
    fail('skills/README.md has no | Skill | Use when | Path | table; add the skill entry manually')
  }
  let insertAt = header + 2
  while (insertAt < lines.length && lines[insertAt].startsWith('|')) insertAt += 1
  lines.splice(insertAt, 0, `| \`${name}\` | ${markdownCell(description)} | \`${name}/SKILL.md\` |`)
  return lines.join('\n')
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    process.stdout.write(`${usage()}\n`)
    return
  }

  const root = path.resolve(options.root || '.')
  if (!existsSync(root) || !statSync(root).isDirectory()) fail(`root is not a directory: ${root}`)
  if (!options.name || !NAME_PATTERN.test(options.name) || options.name.length > MAX_NAME_CHARS) {
    fail('name must be lowercase kebab-case, 1 to 64 characters')
  }
  const name = options.name
  const ownerDefault = path.basename(root)
  const owner = oneLine(options.owner || ownerDefault)
  const moduleName = oneLine(options.module || owner)
  if (owner === '' || moduleName === '') fail('owner and module must not be empty')

  let description = oneLine(options.description || 'Use when TODO: describe the trigger and outcome.')
  if (!description.toLocaleLowerCase('en-US').startsWith('use when')) description = `Use when ${description}`
  if (description.length > MAX_DESCRIPTION_CHARS) fail(`description exceeds ${MAX_DESCRIPTION_CHARS} characters`)

  if (!SDK_PATTERN.test(options.sdk)) fail('sdk must be a generated @sdkwork/<name>-app-sdk package')
  if (options.operations.length === 0) fail('at least one --operation is required')
  const operations = [...new Set(options.operations)]
  for (const operationId of operations) {
    if (!OPERATION_PATTERN.test(operationId)) fail(`invalid generated operationId: ${operationId}`)
  }

  const skillsRoot = path.join(root, 'skills')
  const skillDir = path.join(skillsRoot, name)
  if (!skillDir.startsWith(`${skillsRoot}${path.sep}`)) fail('skill path escapes the owning skills directory')
  if (existsSync(skillDir)) fail(`skill already exists: ${skillDir}`)

  const readmePath = path.join(skillsRoot, 'README.md')
  if (!existsSync(readmePath)) {
    if (existsSync(skillsRoot) && readdirSync(skillsRoot).some((entry) => entry !== 'README.md')) {
      fail('skills/ contains entries but no README.md; add or repair its index before scaffolding')
    }
  }
  const readme = existsSync(readmePath)
    ? updatedReadme(readFileSync(readmePath, 'utf8'), name, description)
    : initialReadme(name, description)

  const operationRows = operations
    .map((operationId) => `| \`${operationId}\` | TODO: complete this operation's role. | TODO | TODO: required or not applicable |`)
    .join('\n')
  const targetRows = operations
    .map((operationId) => `  ['${operationId}', '${options.sdk}'],`)
    .join('\n')
  const replacements = {
    name,
    title: titleOf(name),
    descriptionYaml: JSON.stringify(description),
    ownerYaml: JSON.stringify(owner),
    moduleYaml: JSON.stringify(moduleName),
    sdk: options.sdk,
    owner,
    operationRows,
    targetRows,
  }
  const files = {
    'SKILL.md': render('SKILL.md.tmpl', replacements),
    'references/request-contract.md': render('references/request-contract.md.tmpl', replacements),
    'scripts/run.mjs': render('scripts/run.mjs.tmpl', replacements),
    'scripts/lib/capability-bridge.mjs': readFileSync(
      path.join(TEMPLATE_DIR, 'scripts', 'lib', 'capability-bridge.mjs.tmpl'),
      'utf8',
    ),
  }

  mkdirSync(skillsRoot, { recursive: true })
  for (const [relativePath, contents] of Object.entries(files)) {
    const target = path.join(skillDir, relativePath)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, contents, { encoding: 'utf8', flag: 'wx' })
  }
  chmodSync(path.join(skillDir, 'scripts', 'run.mjs'), 0o755)
  writeFileSync(readmePath, readme, 'utf8')

  if (options.check) {
    const checked = spawnSync(process.execPath, [CHECKER, '--root', root], {
      encoding: 'utf8',
      windowsHide: true,
    })
    if (checked.status !== 0) {
      console.error(checked.stderr || checked.stdout)
      fail('scaffold was written, but the skill checker rejected the owning repository')
    }
  }

  process.stdout.write(`Created ${path.relative(process.cwd(), skillDir)} with ${operations.length} starter operation(s).\n`)
  process.stdout.write('Replace the starter dispatcher and request-contract TODOs with the named workflow before shipping.\n')
}

try {
  main()
} catch (error) {
  if (error && error.code === 'EEXIST') fail(`refusing to overwrite: ${error.path}`)
  fail(error instanceof Error ? error.message : String(error))
}
