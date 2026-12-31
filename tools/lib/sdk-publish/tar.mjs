/**
 * Minimal .tgz (gzipped tar) reader/writer for npm package tarballs.
 *
 * Used by the publish preflight to inspect what will actually be published:
 * the rewritten `package/package.json`, the exact file list and the `.d.ts`
 * contents in the tarball. Only regular ustar/GNU headers with 512-byte blocks
 * are needed for npm packs.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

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
 * Parse an octal numeric tar header field.
 * @param {Buffer} header
 * @param {number} start
 * @param {number} length
 * @returns {number}
 */
function readOctal(header, start, length) {
  const text = readString(header, start, length).trim();
  return parseInt(text || '0', 8) || 0;
}

/**
 * @param {Buffer} buffer
 * @returns {Array<{ name: string, type: string, content: Buffer, mode: number, mtime: number }>}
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
    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 48);

    const dataStart = offset + 512;
    const content = tar.subarray(dataStart, dataStart + size);
    if (name) {
      entries.push({
        name,
        type,
        content,
        mode: readOctal(header, 100, 8) || 0o644,
        mtime: readOctal(header, 136, 12),
      });
    }
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  return entries;
}

/**
 * Split a tar path into a ustar `name` (<=100 bytes) and `prefix` (<=155 bytes).
 * @param {string} fullName
 * @returns {{ name: string, prefix: string }}
 */
function splitName(fullName) {
  if (Buffer.byteLength(fullName, 'utf8') <= 100) return { name: fullName, prefix: '' };

  for (let index = fullName.lastIndexOf('/'); index > 0; index = fullName.lastIndexOf('/', index - 1)) {
    const prefix = fullName.slice(0, index);
    const name = fullName.slice(index + 1);
    if (Buffer.byteLength(prefix, 'utf8') <= 155 && Buffer.byteLength(name, 'utf8') <= 100) {
      return { name, prefix };
    }
  }
  throw new Error(`tar entry path is too long for ustar: ${fullName}`);
}

/**
 * Write entries into a gzipped ustar tarball whose root is `package/`.
 *
 * @param {Array<{ name: string, type?: string, content?: Buffer | string, mode?: number, mtime?: number }>} entries
 * @param {{ prefix?: string }} [options]
 * @returns {Buffer}
 */
export function writePackageTarball(entries, { prefix = 'package/' } = {}) {
  const blocks = [];

  for (const entry of entries) {
    const type = entry.type === '5' || entry.type === 'dir' ? '5' : '0';
    const content = type === '5' ? Buffer.alloc(0) : Buffer.from(entry.content ?? '', 'utf8');
    const fullName = `${prefix}${entry.name}`.replace(/\/+$/, '');
    const { name, prefix: pathPrefix } = splitName(fullName);

    const header = Buffer.alloc(512);
    header.write(name, 0, 100, 'utf8');
    header.write(`${(entry.mode ?? 0o644).toString(8).padStart(7, '0')}\0`, 100, 8, 'ascii');
    header.write('0000000\0', 108, 8, 'ascii');
    header.write('0000000\0', 116, 8, 'ascii');
    header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
    header.write(`${(entry.mtime ?? 0).toString(8).padStart(11, '0')}\0`, 136, 12, 'ascii');
    header.write('        ', 148, 8, 'ascii');
    header.write(type, 156, 1, 'ascii');
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    if (pathPrefix) header.write(pathPrefix, 345, 155, 'utf8');

    let checksum = 0;
    for (const byte of header) checksum += byte;
    header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');

    blocks.push(header);
    if (content.length > 0) {
      blocks.push(content);
      const pad = (512 - (content.length % 512)) % 512;
      if (pad > 0) blocks.push(Buffer.alloc(pad));
    }
  }

  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}

/**
 * Read a packed npm tarball.
 *
 * @param {string} tgzPath
 * @returns {{ packageJson: object, files: string[], entries: Array<{ name: string, type: string, content: Buffer, mode: number, mtime: number }> }}
 */
export function readPackageTarball(tgzPath) {
  const entries = parseTarGzBuffer(fs.readFileSync(tgzPath));
  const files = entries.filter((entry) => entry.type === '0' || entry.type === '\0').map((entry) => entry.name);
  const pkgEntry = entries.find((entry) => entry.name === 'package.json');
  if (!pkgEntry) {
    throw new Error(`package.json not found in tarball ${tgzPath}`);
  }
  return { packageJson: JSON.parse(pkgEntry.content.toString('utf8')), files, entries };
}
