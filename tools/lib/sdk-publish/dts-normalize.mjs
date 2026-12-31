/**
 * `.d.ts` specifier normalization for npm tarballs.
 *
 * `tsc` emits relative imports/exports in `.d.ts` without file extensions
 * (`export * from './env/index'`). Under `moduleResolution: nodenext` /
 * `node16` in a `type: module` package those specifiers are unresolvable, so
 * `export *` collapses to an empty module and every root type disappears for
 * consumers. The runtime `.js` output already carries explicit extensions; this
 * module brings declaration files in line right before packing/publishing.
 *
 * See PACKAGE_PUBLISH_SPEC.md §3.1.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseTarGzBuffer, writePackageTarball } from './tar.mjs';

const RELATIVE_SPECIFIER = /((?:from|import\()\s*)(["'])(\.[^"']*)\2/gu;
const EXPLICIT_EXTENSION = /\.(?:[cm]?js|json|css|node|d\.ts)$/u;

/**
 * Relative specifiers in a `.d.ts` file that lack an explicit extension.
 * @param {string} text
 * @returns {string[]}
 */
export function collectExtensionlessSpecifiers(text) {
  const found = [];
  for (const match of text.matchAll(RELATIVE_SPECIFIER)) {
    if (!EXPLICIT_EXTENSION.test(match[3])) found.push(match[3]);
  }
  return found;
}

/**
 * Resolve the emitted runtime file for a relative specifier inside the tarball.
 * @param {string} fromFile
 * @param {string} specifier
 * @param {Set<string>} fileSet
 * @returns {string | null}
 */
function resolveSpecifier(fromFile, specifier, fileSet) {
  const candidate = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));

  if ([`${candidate}.d.ts`, `${candidate}.ts`, `${candidate}.tsx`].some((file) => fileSet.has(file))) {
    return `${specifier}.js`;
  }
  if ([`${candidate}/index.d.ts`, `${candidate}/index.ts`, `${candidate}/index.tsx`].some((file) => fileSet.has(file))) {
    return `${specifier}/index.js`;
  }
  return null;
}

/**
 * Rewrite extensionless relative specifiers in `.d.ts` entries in place.
 *
 * @param {Array<{ name: string, type: string, content: Buffer }>} entries
 * @returns {{ entries: typeof entries, changed: number, unresolved: Array<{ file: string, specifier: string }> }}
 */
export function normalizeDtsEntries(entries) {
  const fileSet = new Set(entries.map((entry) => entry.name));
  const unresolved = [];
  let changed = 0;

  for (const entry of entries) {
    if (!entry.name.endsWith('.d.ts')) continue;

    const original = entry.content.toString('utf8');
    const updated = original.replace(RELATIVE_SPECIFIER, (match, prefix, quote, specifier) => {
      if (EXPLICIT_EXTENSION.test(specifier)) return match;
      const resolved = resolveSpecifier(entry.name, specifier, fileSet);
      if (!resolved) {
        unresolved.push({ file: entry.name, specifier });
        return match;
      }
      if (resolved !== specifier) changed += 1;
      return `${prefix}${quote}${resolved}${quote}`;
    });

    if (updated !== original) {
      entry.content = Buffer.from(updated, 'utf8');
    }
  }

  return { entries, changed, unresolved };
}

/**
 * Normalize `.d.ts` specifiers inside a packed npm tarball (rewrites the file
 * in place when anything changed).
 *
 * @param {string} tarballPath
 * @returns {{ changed: number, unresolved: Array<{ file: string, specifier: string }> }}
 */
export function normalizeDtsSpecifiersInTarball(tarballPath) {
  const entries = parseTarGzBuffer(fs.readFileSync(tarballPath));
  const result = normalizeDtsEntries(entries);
  if (result.changed > 0) {
    fs.writeFileSync(tarballPath, writePackageTarball(result.entries));
  }
  return { changed: result.changed, unresolved: result.unresolved };
}

/**
 * List every extensionless relative specifier inside the tarball's `.d.ts`
 * files (used by the publish preflight).
 *
 * @param {Array<{ name: string, content: Buffer }>} entries
 * @returns {Array<{ file: string, specifier: string }>}
 */
export function findExtensionlessDtsSpecifiers(entries) {
  const offenders = [];
  for (const entry of entries) {
    if (!entry.name.endsWith('.d.ts')) continue;
    for (const specifier of collectExtensionlessSpecifiers(entry.content.toString('utf8'))) {
      offenders.push({ file: entry.name, specifier });
    }
  }
  return offenders;
}
