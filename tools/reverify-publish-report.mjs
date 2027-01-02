#!/usr/bin/env node
/**
 * Re-verify publish report entries that were uploaded successfully but failed
 * post-publish verification because of npm registry propagation lag.
 *
 * A `failed` entry whose reason starts with `published but` means `npm publish`
 * exited 0; only the registry/install probe timed out on a stale replica. This
 * tool re-checks those entries against the live registry (and optionally a fresh
 * `npm install`, subpath imports, and component declaration type-checks) and updates the report as release evidence.
 *
 * Usage:
 *   node sdkwork-specs/tools/reverify-publish-report.mjs <report.json>
 *   node sdkwork-specs/tools/reverify-publish-report.mjs <report.json> --registry-only
 */
import fs from 'node:fs';
import path from 'node:path';

import {
  verifyPublishedVersion,
  verifyInstall,
} from './lib/sdk-publish/publishers/typescript.mjs';

const args = process.argv.slice(2);
const reportPath = args.find((a) => !a.startsWith('--'));
const registryOnly = args.includes('--registry-only');

if (!reportPath) {
  console.error('usage: reverify-publish-report.mjs <report.json> [--registry-only]');
  process.exit(2);
}

const absReport = path.resolve(reportPath);
const report = JSON.parse(fs.readFileSync(absReport, 'utf8'));

const candidates = report.items.filter(
  (item) => item.status === 'failed' && typeof item.reason === 'string' && item.reason.startsWith('published but'),
);

if (candidates.length === 0) {
  console.log('nothing to re-verify: no "published but ..." failures in report');
  process.exit(0);
}

let recovered = 0;
let remaining = 0;

for (const item of candidates) {
  process.stdout.write(`re-verify ${item.packageName}@${item.version} ... `);
  const registry = await verifyPublishedVersion(item.packageName, item.version, { attempts: 3, delayMs: 3000 });
  if (!registry.ok) {
    remaining += 1;
    console.log(`still missing on registry (${registry.detail})`);
    continue;
  }
  let installOk = true;
  let installDetail = '';
  if (!registryOnly) {
    const install = await verifyInstall(item.packageName, item.version, {
      attempts: 6,
      delayMs: 5000,
      typecheck: item.kind === 'component',
    });
    installOk = install.ok;
    installDetail = install.detail;
  }
  if (!installOk) {
    remaining += 1;
    console.log(`visible on registry but install failed (${installDetail})`);
    continue;
  }
  item.status = 'success';
  item.originalReason = item.reason;
  item.reason = `verified after registry propagation${installDetail ? `; ${installDetail}` : ''}`;
  item.reverifiedAt = new Date().toISOString();
  recovered += 1;
  console.log('ok');
}

const summary = { total: report.items.length, success: 0, skipped: 0, failed: 0, dryRun: 0 };
for (const item of report.items) {
  if (item.status === 'success') summary.success += 1;
  else if (item.status === 'skipped') summary.skipped += 1;
  else if (item.status === 'failed') summary.failed += 1;
  else if (item.status === 'dry-run') summary.dryRun += 1;
}
report.summary = summary;
report.reverifiedAt = new Date().toISOString();
fs.writeFileSync(absReport, JSON.stringify(report, null, 2) + '\n', 'utf8');

console.log(`\nrecovered: ${recovered}, still failing: ${remaining}`);
console.log(`report updated: ${absReport}`);
process.exit(remaining > 0 ? 1 : 0);
