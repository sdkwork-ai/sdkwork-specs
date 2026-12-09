import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  MOBILE_TAB_BUDGET,
  validateApplicationRoot,
  validateMobileNavigationBudget,
} from './check-mobile-navigation-standard.mjs';

// ---- fixtures -------------------------------------------------------------

const PAGES = [
  'app.agents.conversation.chat',
  'app.agents.inspiration.discover',
  'app.agents.creative.studio',
  'app.agents.assets.list',
  'app.agents.catalog.list',
  'app.agents.profile.index',
];

function parityContract({ tabs, profileEntry, accountPlacement, pages = PAGES, navigation }) {
  return {
    schemaVersion: 1,
    kind: 'sdkwork.client-page-parity',
    application: 'sdkwork-fixture',
    navigation: navigation ?? {
      mobileBottomTabs: tabs,
      ...(profileEntry === undefined ? {} : { mobileProfileEntry: profileEntry }),
      ...(accountPlacement === undefined ? {} : { mobileAccountPlacement: accountPlacement }),
    },
    pages: pages.map((id) => ({ id, titleKey: `${id}.title` })),
  };
}

// ---- pure budget validation ----------------------------------------------

test('five destinations without an account entry is within budget', () => {
  const tabs = PAGES.slice(0, 5);
  assert.deepEqual(validateMobileNavigationBudget(parityContract({ tabs })), []);
});

test('four destinations plus the account entry is within budget', () => {
  const issues = validateMobileNavigationBudget(parityContract({
    tabs: PAGES.slice(0, 4),
    profileEntry: 'app.agents.profile.index',
  }));
  assert.deepEqual(issues, []);
});

test('five workflow destinations plus a header account entry is within budget', () => {
  const issues = validateMobileNavigationBudget(parityContract({
    tabs: PAGES.slice(0, 5),
    profileEntry: 'app.agents.profile.index',
    accountPlacement: 'header',
  }));
  assert.deepEqual(issues, []);
});

test('six destinations exceed the budget even without an account entry', () => {
  const issues = validateMobileNavigationBudget(parityContract({
    tabs: [...PAGES.slice(0, 5), 'app.agents.workspace.index'],
    pages: [...PAGES, 'app.agents.workspace.index'],
  }));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /declares 6 destinations/u);
  assert.match(issues[0], new RegExp(`budget is ${MOBILE_TAB_BUDGET}`, 'u'));
});

test('a header account entry cannot also be a bottom destination', () => {
  const issues = validateMobileNavigationBudget(parityContract({
    tabs: [...PAGES.slice(0, 4), 'app.agents.profile.index'],
    profileEntry: 'app.agents.profile.index',
    accountPlacement: 'header',
  }));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /must not consume a bar slot/u);
});

test('tab placement requires the account entry inside the bar', () => {
  const issues = validateMobileNavigationBudget(parityContract({
    tabs: PAGES.slice(0, 4),
    profileEntry: 'app.agents.profile.index',
    accountPlacement: 'tab',
  }));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /missing from navigation\.mobileBottomTabs/u);
});

test('tab placement with the account entry in the bar is within budget', () => {
  const issues = validateMobileNavigationBudget(parityContract({
    tabs: [...PAGES.slice(0, 4), 'app.agents.profile.index'],
    profileEntry: 'app.agents.profile.index',
    accountPlacement: 'tab',
  }));
  assert.deepEqual(issues, []);
});

test('an unknown account placement is rejected', () => {
  const issues = validateMobileNavigationBudget(parityContract({
    tabs: PAGES.slice(0, 4),
    profileEntry: 'app.agents.profile.index',
    accountPlacement: 'sidebar',
  }));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /must be one of header or tab/u);
});

test('an overflow destination is rejected even when the count is within budget', () => {
  const issues = validateMobileNavigationBudget(parityContract({
    tabs: [...PAGES.slice(0, 3), 'app.agents.navigation.more'],
    pages: [...PAGES, 'app.agents.navigation.more'],
  }));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /overflow\/more destination/u);
});

test('a destination must be a declared page', () => {
  const issues = validateMobileNavigationBudget(parityContract({
    tabs: ['app.agents.undeclared.surface'],
  }));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /is not declared in pages\[\]/u);
});

test('a duplicated destination is rejected', () => {
  const issues = validateMobileNavigationBudget(parityContract({
    tabs: ['app.agents.conversation.chat', 'app.agents.conversation.chat'],
  }));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /declared twice/u);
});

test('a contract without a navigation section is not rejected', () => {
  assert.deepEqual(validateMobileNavigationBudget({ pages: [] }), []);
});

// ---- application-root discovery ------------------------------------------

test('a repository without a parity contract is skipped', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sdkwork-mobile-nav-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(validateApplicationRoot(root), null);
});

test('the repository parity contract is validated from specs/client-page-parity.spec.json', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sdkwork-mobile-nav-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'specs'), { recursive: true });
  await writeFile(
    path.join(root, 'specs', 'client-page-parity.spec.json'),
    JSON.stringify(parityContract({
      tabs: [...PAGES.slice(0, 5), 'app.agents.workspace.index'],
      pages: [...PAGES, 'app.agents.workspace.index'],
      profileEntry: 'app.agents.profile.index',
    })),
  );

  const result = validateApplicationRoot(root);
  assert.ok(result);
  assert.equal(result.issues.length, 1);
});

test('an unparseable parity contract reports a JSON finding', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sdkwork-mobile-nav-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'specs'), { recursive: true });
  await writeFile(path.join(root, 'specs', 'client-page-parity.spec.json'), '{ not json');

  const result = validateApplicationRoot(root);
  assert.ok(result);
  assert.match(result.issues[0], /not valid JSON/u);
});
