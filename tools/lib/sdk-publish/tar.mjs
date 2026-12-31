/**
 * Minimal .tgz (gzipped tar) reader for npm package tarballs.
 *
 * Used by the publish preflight to inspect what will actually be published:
 * the rewritten `package/package.json` and the exact file list in the tarball.
 * Only regular ustar/GNU headers with 512-byte blocks are needed for npm packs.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

/**
 * @param {Buffer} buffer
 * @returns {Array<{ name: string, type: string, content: Buffer }>}
 */
export function parseTarGzBuffer(buffer) {
  const tar = zlib.gunzipSync(buffer);
  const entries = [];
  let offset = 0;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;

    const rawName = readString(header, 0, 100);
    const prefix = readString(header, 345, 155);
    const name = (prefix ? `${prefix}/${rawName}` : rawName).replace(/^\.\//, '').replace(/^package\//, '');
    const sizeText = readString(header, 124, 12).replace(/\0.*$/, '').trim();
    const size = parseInt(sizeText || '0', 8) || 0;
    const type = String.fromCharCode(header[156] || 48);

    const dataStart = offset + 512;
    const content = tar.subarray(dataStart, dataStart + size);
    if (name) entries.push({ name, type, content });
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  return entries;
}

/**
 * @param {Buffer} header
 * @param {number} start
 * @param {number} length
 * @returns {string}
 */
function readString(header, start, length) {
  const slice = header.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8');
}

/**
 * Read a packed npm tarball.
 *
 * @param {string} tgzPath
 * @returns {{ packageJson: object, files: string[] }}
 */
export function readPackageTarball(tgzPath) {
  const entries = parseTarGzBuffer(fs.readFileSync(tgzPath));
  const files = entries.filter((entry) => entry.type === '0' || entry.type === '\0').map((entry) => entry.name);
  const pkgEntry = entries.find((entry) => entry.name === 'package.json');
  if (!pkgEntry) {
    throw new Error(`package.json not found in tarball ${tgzPath}`);
  }
  return { packageJson: JSON.parse(pkgEntry.content.toString('utf8')), files };
}
