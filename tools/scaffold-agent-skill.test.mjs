import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'scaffold-agent-skill.mjs')
const CHECKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-agent-skills.mjs')

function createRoot() {
  return mkdtempSync(path.join(os.tmpdir(), 'sdkwork-skill-scaffold-'))
}

function scaffold(root, args) {
  return spawnSync(process.execPath, [
    TOOL,
    '--root',
    root,
    '--name',
    'image-generation',
    '--description',
    'Use when the user asks to generate a new image.',
    '--sdk',
    '@sdkwork/generations-app-sdk',
    '--operation',
    'generations.images.textToImage',
    '--operation',
    'generations.retrieve',
    ...args,
  ], { encoding: 'utf8', windowsHide: true })
}

test('scaffolds a complete skill package shape and passes the skill checker', () => {
  const root = createRoot()
  try {
    const result = scaffold(root, [])
    assert.equal(result.status, 0, result.stderr || result.stdout)
    const skillRoot = path.join(root, 'skills', 'image-generation')
    for (const relativePath of [
      'SKILL.md',
      'references/request-contract.md',
      'scripts/run.mjs',
      'scripts/lib/capability-bridge.mjs',
    ]) {
      assert.equal(existsSync(path.join(skillRoot, relativePath)), true, relativePath)
    }
    const readme = readFileSync(path.join(root, 'skills', 'README.md'), 'utf8')
    assert.match(readme, /AGENT_SKILLS_SPEC\.md/u)
    assert.match(readme, /image-generation/u)
    const check = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf8', windowsHide: true })
    assert.equal(check.status, 0, check.stderr || check.stdout)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('refuses overwrite, path traversal, invalid SDKs, and undocumented skill indexes', () => {
  const root = createRoot()
  try {
    assert.equal(scaffold(root, []).status, 0)
    const duplicate = scaffold(root, [])
    assert.notEqual(duplicate.status, 0)
    assert.match(duplicate.stderr, /already exists/u)

    const traversal = spawnSync(process.execPath, [
      TOOL,
      '--root',
      root,
      '--name',
      '../escape',
      '--sdk',
      '@sdkwork/generations-app-sdk',
      '--operation',
      'generations.retrieve',
    ], { encoding: 'utf8', windowsHide: true })
    assert.notEqual(traversal.status, 0)
    assert.match(traversal.stderr, /lowercase kebab-case/u)

    const invalidSdk = spawnSync(process.execPath, [
      TOOL,
      '--root',
      root,
      '--name',
      'video-generation',
      '--sdk',
      '@sdkwork/generations-backend-sdk',
      '--operation',
      'generations.videos.textToVideo',
    ], { encoding: 'utf8', windowsHide: true })
    assert.notEqual(invalidSdk.status, 0)
    assert.match(invalidSdk.stderr, /app-sdk/u)

    const otherRoot = createRoot()
    try {
      mkdirSync(path.join(otherRoot, 'skills'), { recursive: true })
      writeFileSync(path.join(otherRoot, 'skills', 'README.md'), '# Product data\n')
      const undocumented = scaffold(otherRoot, [])
      assert.notEqual(undocumented.status, 0)
      assert.match(undocumented.stderr, /does not cite AGENT_SKILLS_SPEC\.md/u)
      assert.equal(existsSync(path.join(otherRoot, 'skills', 'image-generation')), false)
    } finally {
      rmSync(otherRoot, { recursive: true, force: true })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('generated starter invokes the injected bridge and forwards a typed failure envelope', () => {
  const root = createRoot()
  const bridge = path.join(root, 'mock-bridge.mjs')
  const capture = path.join(root, 'captured.json')
  try {
    const created = scaffold(root, [])
    assert.equal(created.status, 0, created.stderr || created.stdout)
    writeFileSync(bridge, [
      "import { readFileSync, writeFileSync } from 'node:fs'",
      'const chunks = []',
      'for await (const chunk of process.stdin) chunks.push(chunk)',
      'const request = JSON.parse(Buffer.concat(chunks).toString("utf8"))',
      `writeFileSync(${JSON.stringify(capture)}, JSON.stringify(request), "utf8")`,
      'process.stdout.write(JSON.stringify({ protocolVersion: "1.0", requestId: request.requestId, status: "auth-required", error: { code: "iam.login_required", message: "Sign in to continue.", retryable: false } }))',
      '',
    ].join('\n'), 'utf8')
    const run = spawnSync(process.execPath, [
      path.join(root, 'skills', 'image-generation', 'scripts', 'run.mjs'),
    ], {
      encoding: 'utf8',
      input: JSON.stringify({
        operation: 'generations.images.textToImage',
        input: { body: { prompt: 'A blue ceramic teapot' } },
        idempotencyKey: 'attempt-1',
      }),
      env: { ...process.env, SDKWORK_CAPABILITY_BIN: bridge },
      windowsHide: true,
    })
    assert.equal(run.status, 0, run.stderr || run.stdout)
    const response = JSON.parse(run.stdout)
    assert.equal(response.status, 'auth-required')
    assert.equal(response.error.code, 'iam.login_required')
    const forwarded = JSON.parse(readFileSync(capture, 'utf8'))
    assert.deepEqual(forwarded.target, {
      sdk: '@sdkwork/generations-app-sdk',
      surface: 'app',
      operationId: 'generations.images.textToImage',
    })
    assert.equal(forwarded.idempotencyKey, 'attempt-1')
    assert.equal(Object.hasOwn(forwarded, 'Authorization'), false)

    const missing = spawnSync(process.execPath, [
      path.join(root, 'skills', 'image-generation', 'scripts', 'run.mjs'),
    ], {
      encoding: 'utf8',
      input: JSON.stringify({ operation: 'generations.images.textToImage' }),
      env: { ...process.env, SDKWORK_CAPABILITY_BIN: path.join(root, 'missing-bridge.mjs') },
      windowsHide: true,
    })
    assert.equal(missing.status, 0)
    assert.equal(JSON.parse(missing.stdout).status, 'unavailable')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('generated helper prefers the host-injected loopback URL and execution token', async () => {
  const root = createRoot()
  let server
  try {
    const created = scaffold(root, [])
    assert.equal(created.status, 0, created.stderr || created.stdout)
    let received
    server = createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      received = {
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
        token: req.headers['x-dsh-capability-token'],
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
      }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({
        protocolVersion: '1.0',
        requestId: received.body.requestId,
        status: 'unavailable',
        error: { code: 'capability.client_unavailable', message: 'No signed-in client.', retryable: true },
      }))
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    const child = spawn(process.execPath, [
      path.join(root, 'skills', 'image-generation', 'scripts', 'run.mjs'),
    ], {
      env: {
        ...process.env,
        SDKWORK_CAPABILITY_BIN: path.join(root, 'must-not-be-used.mjs'),
        DSH_SDKWORK_CAPABILITY_URL: `http://127.0.0.1:${port}/v1/invoke`,
        DSH_SDKWORK_CAPABILITY_TOKEN: 'a'.repeat(64),
      },
      windowsHide: true,
    })
    child.stdin.end(JSON.stringify({ operation: 'generations.images.textToImage', input: { body: { prompt: 'A teapot' } } }))
    const output = []
    const errors = []
    child.stdout.on('data', (chunk) => output.push(chunk))
    child.stderr.on('data', (chunk) => errors.push(chunk))
    const run = await new Promise((resolve) => child.on('close', (status) => resolve({
      status,
      stdout: Buffer.concat(output).toString('utf8'),
      stderr: Buffer.concat(errors).toString('utf8'),
    })))
    assert.equal(run.status, 0, run.stderr || run.stdout)
    const response = JSON.parse(run.stdout)
    assert.equal(response.status, 'unavailable')
    assert.equal(response.error.code, 'capability.client_unavailable')
    assert.equal(received.method, 'POST')
    assert.equal(received.url, '/v1/invoke')
    assert.equal(received.token, 'a'.repeat(64))
    assert.equal(received.authorization, undefined)
    assert.equal(Object.hasOwn(received.body, 'Authorization'), false)
  } finally {
    if (server !== undefined) await new Promise(resolve => server.close(resolve))
    rmSync(root, { recursive: true, force: true })
  }
})
