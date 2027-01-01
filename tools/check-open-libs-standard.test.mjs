import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  collectOpenLibsViolations,
  isOpenLibsOwner,
  workspaceRepositories,
} from './lib/open-libs-standard.mjs';

const CHECKER = path.resolve(import.meta.dirname, 'check-open-libs-standard.mjs');

function createRepo(name, files) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'open-libs-'));
  const root = path.join(workspace, name);
  fs.mkdirSync(root, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');
  }
  return { workspace, root };
}

function cleanup(workspace) {
  fs.rmSync(workspace, { recursive: true, force: true });
}

test('a consumer with direct provider endpoints is flagged', () => {
  const { workspace, root } = createRepo('sdkwork-example', {
    'crates/app/src/oauth.rs': 'const TOKEN: &str = "https://api.weixin.qq.com/sns/oauth2/access_token";\n',
  });
  try {
    const violations = collectOpenLibsViolations(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].kind, 'provider-endpoint');
    assert.equal(violations[0].line, 1);
  } finally {
    cleanup(workspace);
  }
});

test('a clean consumer and the open-libs owner pass', () => {
  const { workspace, root } = createRepo('sdkwork-example', {
    'crates/app/src/oauth.rs': 'use sdkwork_open::oauth::OAuthClientConfig;\n',
  });
  try {
    assert.deepEqual(collectOpenLibsViolations(root), []);
    assert.equal(isOpenLibsOwner(path.join(workspace, 'sdkwork-open-libs')), true);
  } finally {
    cleanup(workspace);
  }
});

test('generated files and temporary directories are excluded from scans', () => {
  const { workspace, root } = createRepo('sdkwork-example', {
    'src/vendorCatalog.generated.ts': 'const URL = "https://dashscope.aliyuncs.com/compatible-mode/v1";\n',
    'src/catalog.gen.ts': 'const URL = "https://api.sendgrid.com";\n',
    '.tmp-sync/apply.ts': 'const URL = "https://api.openai.com/v1";\n',
    'dist-server/chunk.js': 'fetch("https://oauth2.googleapis.com/token");\n',
    'apps/desktop/.desktop-build/server/chunk.js': 'fetch("https://api.stripe.com/v1/charges");\n',
    'src/providers.test.ts': 'const URL = "https://api.openai.com/v1";\n',
    'src/providers.spec.ts': 'const URL = "https://api.sendgrid.com";\n',
    'scripts/release.node-test.mjs': 'fetch("https://api.github.com/repos/o/r");\n',
    'server/testing/fake-cli.ts': 'const host = "https://accounts.google.com";\n',
    'apps/desktop/venv/environment/Lib/site-packages/pip/vendor.py': 'URL = "https://twitter.com/example"\n',
    'src/real.ts': 'export const clean = true;\n',
  });
  try {
    assert.deepEqual(collectOpenLibsViolations(root), []);
  } finally {
    cleanup(workspace);
  }
});

test('built lib directories beside src are excluded but standalone lib sources are scanned', () => {
  const { workspace, root } = createRepo('sdkwork-example', {
    'packages/ui/src/index.ts': 'export const clean = true;\n',
    'packages/ui/lib/index.js': 'const URL = "https://api.github.com";\n',
    'lib/source.ts': 'const URL = "https://api.stripe.com";\n',
  });
  try {
    const violations = collectOpenLibsViolations(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].file, 'lib/source.ts');
  } finally {
    cleanup(workspace);
  }
});

test('nested git repositories are scanned from their own root', () => {
  const { workspace, root } = createRepo('sdkwork-example', {
    'src/clean.ts': 'export const clean = true;\n',
    'plugins/vendor/.git': 'gitdir: ../../.git/modules/vendor\n',
    'plugins/vendor/src/index.ts': 'const URL = "https://api.github.com";\n',
  });
  try {
    assert.deepEqual(collectOpenLibsViolations(root), []);
  } finally {
    cleanup(workspace);
  }
});

test('rust #[cfg(test)] blocks and exception markers are not production findings', () => {
  const { workspace, root } = createRepo('sdkwork-example', {
    'crates/app/src/oauth.rs': [
      'pub fn production() {}',
      '#[cfg(test)]',
      'mod tests {',
      '    const APPLE: &str = "https://appleid.apple.com/auth/token";',
      '}',
      '',
    ].join('\n'),
    'crates/app/src/mail.rs': '// open-libs-exception: tracked gap\nconst HOST: &str = "https://api.sendgrid.com";\n',
    'specs/open-libs-exceptions.json': JSON.stringify({
      schemaVersion: 1,
      standard: 'OPEN_LIBS_SPEC.md',
      repository: 'sdkwork-example',
      exceptions: [{
        path: 'crates/app/src/mail.rs',
        capability: 'messaging.email',
        providers: ['sendgrid'],
        reason: 'tracked migration gap',
        owner: 'sdkwork-example maintainers',
        expires: '2099-12-31',
        replacement: 'sdkwork-open email capability',
      }],
    }, null, 2),
  });
  try {
    assert.deepEqual(collectOpenLibsViolations(root), []);
  } finally {
    cleanup(workspace);
  }
});


test('exception markers require a matching unexpired record', () => {
  const { workspace, root } = createRepo('sdkwork-example', {
    'crates/app/src/mail.rs': '// open-libs-exception: tracked gap\nconst HOST: &str = "https://api.sendgrid.com";\n',
  });
  try {
    const unrecorded = collectOpenLibsViolations(root, { today: '2027-01-01' });
    assert.ok(unrecorded.some((v) => v.kind === 'unrecorded-exception'));
    assert.ok(unrecorded.some((v) => v.kind === 'provider-endpoint'));
    fs.mkdirSync(path.join(root, 'specs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'specs', 'open-libs-exceptions.json'), JSON.stringify({
      schemaVersion: 1,
      standard: 'OPEN_LIBS_SPEC.md',
      repository: 'sdkwork-example',
      exceptions: [{
        path: 'crates/app/src/mail.rs',
        capability: 'messaging.email',
        reason: 'tracked migration gap',
        owner: 'maintainers',
        expires: '2026-12-31',
        replacement: 'sdkwork-open email capability',
      }],
    }), 'utf8');
    const expired = collectOpenLibsViolations(root, { today: '2027-01-01' });
    assert.ok(expired.some((v) => v.kind === 'expired-exception'));
    const current = collectOpenLibsViolations(root, { today: '2026-12-31' });
    assert.deepEqual(current, []);
  } finally {
    cleanup(workspace);
  }
});

test('malformed or wildcard exception records are flagged', () => {
  const { workspace, root } = createRepo('sdkwork-example', {
    'crates/app/src/mail.rs': 'const HOST: &str = "https://api.sendgrid.com";\n',
    'specs/open-libs-exceptions.json': JSON.stringify({
      schemaVersion: 1,
      standard: 'OPEN_LIBS_SPEC.md',
      repository: 'sdkwork-example',
      exceptions: [{ path: 'crates/app/src/*.rs', capability: 'messaging.email', reason: '', owner: '', expires: 'soon' }],
    }),
  });
  try {
    const violations = collectOpenLibsViolations(root, { today: '2027-01-01' });
    assert.ok(violations.some((v) => v.kind === 'invalid-exception-record'));
  } finally {
    cleanup(workspace);
  }
});

test('provider SDK dependencies in manifests are flagged', () => {
  const { workspace, root } = createRepo('sdkwork-example', {
    'Cargo.toml': '[dependencies]\nwechat-rs = "0.1"\n',
  });
  try {
    const violations = collectOpenLibsViolations(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].kind, 'provider-sdk-dependency');
    assert.match(violations[0].detail, /wechat-rs/u);
  } finally {
    cleanup(workspace);
  }
});

test('workspace scanning skips the owner and specs repositories', () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'open-libs-workspace-'));
  try {
    for (const name of ['sdkwork-open-libs', 'sdkwork-specs', 'sdkwork-example']) {
      const root = path.join(workspace, name);
      fs.mkdirSync(path.join(root, 'crates'), { recursive: true });
      fs.writeFileSync(path.join(root, 'AGENTS.md'), '# root\n', 'utf8');
    }
    const repos = workspaceRepositories(workspace).map((repo) => path.basename(repo));
    assert.deepEqual(repos, ['sdkwork-example']);
  } finally {
    cleanup(workspace);
  }
});

test('the CLI fails on a violating root and passes on a clean root', () => {
  const { workspace, root } = createRepo('sdkwork-example', {
    'crates/app/src/oauth.rs': 'const HOST: &str = "https://api.alipay.com/gateway.do";\n',
  });
  try {
    const failed = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf8' });
    assert.equal(failed.status, 1);
    assert.match(failed.stdout, /FAIL/u);
    const fixed = createRepo('sdkwork-example', { 'crates/app/src/oauth.rs': 'pub fn ok() {}\n' });
    try {
      const passed = spawnSync(process.execPath, [CHECKER, '--root', fixed.root], { encoding: 'utf8' });
      assert.equal(passed.status, 0);
      assert.match(passed.stdout, /ok/u);
    } finally {
      cleanup(fixed.workspace);
    }
  } finally {
    cleanup(workspace);
  }
});
