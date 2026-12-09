#!/usr/bin/env node

// Mobile bottom-navigation budget gate.
//
// Authority: APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md section 7.1 and
// APP_MOBILE_REACT_UI_SPEC.md section 5.
//
//   R1 (budget)      A bottom tab bar renders at most FIVE destinations. The
//                    account/profile destination counts toward that limit only
//                    when the bar itself renders it.
//   R2 (no overflow) A "more"/"see all"/overflow destination is forbidden: a
//                    surface that does not fit becomes a stack route reached from
//                    a hub instead of a sixth slot.
//   R3 (single set)  The destination set is declared once per application in
//                    `specs/client-page-parity.spec.json`
//                    (`navigation.mobileBottomTabs` + `navigation.mobileProfileEntry`
//                    + `navigation.mobileAccountPlacement`) and every client root
//                    renders exactly that set. `mobileAccountPlacement` is `header`
//                    (default) or `tab`; `tab` makes the account entry one of the
//                    five bar slots and `header` keeps it out of the bar.
//   R4 (declared)    Every destination is a declared page with a stable route id,
//                    so a client cannot render an undeclared destination.
//
// Usage:
//   node tools/check-mobile-navigation-standard.mjs --root <application-root>
//   node tools/check-mobile-navigation-standard.mjs --workspace <workspace-root>
//
// Exit: 0 = no findings, 1 = findings present, 2 = usage error.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { listWorkspaceRepositoryRoots } from './lib/workspace-check-runner.mjs';

export const MOBILE_TAB_BUDGET = 5;
export const MOBILE_ACCOUNT_PLACEMENTS = Object.freeze(['header', 'tab']);
const DEFAULT_ACCOUNT_PLACEMENT = 'header';

const PARITY_CONTRACT_RELATIVE_PATH = path.join('specs', 'client-page-parity.spec.json');
const OVERFLOW_DESTINATION_PATTERN = /(?:^|[._-])more$/iu;

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Validates one application parity contract against the bottom-navigation budget.
 *
 * @param {unknown} parityContract parsed `specs/client-page-parity.spec.json`
 * @returns {string[]} human-readable findings (empty when compliant)
 */
export function validateMobileNavigationBudget(parityContract) {
  const issues = [];
  if (!parityContract || typeof parityContract !== 'object' || Array.isArray(parityContract)) {
    return ['parity contract must be a JSON object'];
  }

  const navigation = parityContract.navigation;
  if (navigation === undefined) {
    return [];
  }
  if (typeof navigation !== 'object' || navigation === null || Array.isArray(navigation)) {
    return ['navigation must be an object'];
  }

  const declaredTabs = navigation.mobileBottomTabs;
  const profileEntry = isNonEmptyString(navigation.mobileProfileEntry)
    ? navigation.mobileProfileEntry.trim()
    : undefined;
  const declaredPlacement = isNonEmptyString(navigation.mobileAccountPlacement)
    ? navigation.mobileAccountPlacement.trim().toLowerCase()
    : undefined;

  if (declaredPlacement && !MOBILE_ACCOUNT_PLACEMENTS.includes(declaredPlacement)) {
    issues.push(
      `navigation.mobileAccountPlacement "${declaredPlacement}" must be one of ${MOBILE_ACCOUNT_PLACEMENTS.join(' or ')}`,
    );
  }
  const accountPlacement = MOBILE_ACCOUNT_PLACEMENTS.includes(declaredPlacement)
    ? declaredPlacement
    : DEFAULT_ACCOUNT_PLACEMENT;

  if (declaredTabs === undefined) {
    if (profileEntry) {
      issues.push(
        'navigation.mobileBottomTabs must declare the bottom destination set when navigation.mobileProfileEntry is set',
      );
    }
    return issues;
  }
  if (!Array.isArray(declaredTabs)) {
    return ['navigation.mobileBottomTabs must be an array of route ids'];
  }

  const pageIds = new Set(
    Array.isArray(parityContract.pages)
      ? parityContract.pages
        .filter((page) => page && isNonEmptyString(page.id))
        .map((page) => page.id.trim())
      : [],
  );

  const seen = new Set();
  for (const entry of declaredTabs) {
    if (!isNonEmptyString(entry)) {
      issues.push('navigation.mobileBottomTabs must contain non-empty route ids');
      continue;
    }
    const id = entry.trim();
    if (seen.has(id)) {
      issues.push(`bottom destination "${id}" is declared twice`);
      continue;
    }
    seen.add(id);
    if (OVERFLOW_DESTINATION_PATTERN.test(id)) {
      issues.push(
        `bottom destination "${id}" is an overflow/more destination; a surface that does not fit the budget must become a stack route reached from a hub`,
      );
    }
    if (pageIds.size > 0 && !pageIds.has(id)) {
      issues.push(`bottom destination "${id}" is not declared in pages[]`);
    }
  }

  if (profileEntry) {
    if (OVERFLOW_DESTINATION_PATTERN.test(profileEntry)) {
      issues.push(
        `navigation.mobileProfileEntry "${profileEntry}" cannot be the overflow destination`,
      );
    }
    if (pageIds.size > 0 && !pageIds.has(profileEntry)) {
      issues.push(`navigation.mobileProfileEntry "${profileEntry}" is not declared in pages[]`);
    }
  }

  if (declaredTabs.length > MOBILE_TAB_BUDGET) {
    issues.push(
      `bottom tab bar declares ${declaredTabs.length} destinations; the budget is ${MOBILE_TAB_BUDGET} icons`,
    );
  }

  if (accountPlacement === 'tab') {
    if (!profileEntry) {
      issues.push(
        'navigation.mobileAccountPlacement "tab" requires navigation.mobileProfileEntry to name the rendered account destination',
      );
    } else if (!seen.has(profileEntry)) {
      issues.push(
        `navigation.mobileAccountPlacement is "tab" but "${profileEntry}" is missing from navigation.mobileBottomTabs`,
      );
    }
  } else if (profileEntry && seen.has(profileEntry)) {
    issues.push(
      `navigation.mobileAccountPlacement is "header" but "${profileEntry}" is rendered as a bottom destination; a header account entry must not consume a bar slot`,
    );
  }

  return issues;
}

/**
 * Reads and validates the parity contract of one application root.
 *
 * @param {string} applicationRoot absolute application root
 * @returns {{ contractPath: string, issues: string[] } | null} null when the root has no parity contract
 */
export function validateApplicationRoot(applicationRoot) {
  const contractPath = path.join(applicationRoot, PARITY_CONTRACT_RELATIVE_PATH);
  if (!fs.existsSync(contractPath)) {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(contractPath, 'utf8'));
  } catch (error) {
    return {
      contractPath,
      issues: [`parity contract is not valid JSON: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  return { contractPath, issues: validateMobileNavigationBudget(parsed) };
}

function main(argv) {
  let root = null;
  let workspaceRoot = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--root') root = argv[index + 1];
    else if (argv[index] === '--workspace') workspaceRoot = argv[index + 1];
  }
  if (!root && !workspaceRoot) {
    console.error('usage: node tools/check-mobile-navigation-standard.mjs --root <application-root>');
    console.error('       node tools/check-mobile-navigation-standard.mjs --workspace <workspace-root>');
    return 2;
  }

  const applicationRoots = workspaceRoot
    ? listWorkspaceRepositoryRoots(path.resolve(workspaceRoot))
    : [path.resolve(root)];

  const findings = [];
  let checked = 0;
  for (const applicationRoot of applicationRoots) {
    const result = validateApplicationRoot(applicationRoot);
    if (!result) continue;
    checked += 1;
    for (const issue of result.issues) {
      findings.push(`${path.relative(process.cwd(), result.contractPath) || result.contractPath}: ${issue}`);
    }
  }

  if (findings.length > 0) {
    for (const finding of findings) console.error(`[mobile-navigation] ${finding}`);
    console.error(`[mobile-navigation] ${findings.length} finding(s) across ${checked} contract(s)`);
    return 1;
  }
  console.log(`[mobile-navigation] ok (${checked} parity contract(s), budget ${MOBILE_TAB_BUDGET})`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
