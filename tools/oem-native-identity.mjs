#!/usr/bin/env node

/**
 * OEM native application identity derivation.
 *
 * Authority: `OEM_NATIVE_IDENTITY_SPEC.md`.
 *
 * One selected OEM binding's registrable domain (`brand.primaryDomain`) derives
 * the installed identity every platform uses: Android `applicationId`, iOS and
 * macOS bundle identifier, HarmonyOS `bundleName`, and the desktop application
 * id. The derivation is the only authority; no packaging input, binding field,
 * or build script may declare a different value.
 *
 * @module oem-native-identity
 */

const HOST_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u;

/** Reverse-DNS identifier: two or more dot-separated segments, each starting with a letter. */
export const NATIVE_APP_ID_PATTERN = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/u;

/** One appended variant or child segment (`.test`, `.run`, `.chat`, an extension role). */
export const NATIVE_APP_ID_SEGMENT_PATTERN = /^[a-z][a-z0-9]*$/u;

/**
 * Windows MSIX `Identity/@Name` accepts 3-50 characters, so the derived id is
 * capped there: every other target platform accepts a longer identifier.
 */
export const NATIVE_APP_ID_MAX_LENGTH = 50;

/** HarmonyOS `bundleName` requires at least three dot-separated segments. */
export const NATIVE_APP_ID_HARMONY_MIN_SEGMENTS = 3;

export class OemNativeIdentityError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OemNativeIdentityError';
  }
}

function trim(value) {
  return String(value ?? '').trim();
}

function normalizeLabel(label, domain) {
  // DNS labels allow `-`, none of the target platforms' package syntaxes do
  // (iOS rejects `_`, Android rejects `-`). Removing it yields one identifier
  // valid everywhere; a resulting collision is refused by the catalog set gate.
  const compact = label.replaceAll('-', '');
  if (!compact) {
    throw new OemNativeIdentityError(
      `OEM domain ${JSON.stringify(domain)} contains a label without any alphanumeric character.`,
    );
  }
  return /^[0-9]/u.test(compact) ? `x${compact}` : compact;
}

function normalizeAppSegments(app, base) {
  const raw = Array.isArray(app) ? app : trim(app) ? String(app).split('.') : [];
  const segments = [];
  for (const entry of raw) {
    const token = trim(entry);
    if (!NATIVE_APP_ID_SEGMENT_PATTERN.test(token)) {
      throw new OemNativeIdentityError(
        `Native application id application segment ${JSON.stringify(entry)} for ${base} must match `
        + `${NATIVE_APP_ID_SEGMENT_PATTERN} (lowercase, starting with a letter).`,
      );
    }
    segments.push(token);
  }
  return segments;
}

/**
 * Normalize a repository/application name into an application segment:
 * `sdkwork-birdcoder2-portal` -> `birdcoder2portal`. The segment is appended to
 * the domain-derived base so sibling apps sharing one OEM domain stay distinct
 * (`com.sdkwork.drive`, `com.birdcoder.drive`).
 * @param name - application code, repository name, or app key
 * @returns the normalized application segment
 */
export function applicationSegmentFromName(name) {
  const compact = trim(name)
    .toLowerCase()
    .replace(/^sdkwork[-_\s]+/u, '')
    .replace(/[^a-z0-9]/gu, '');
  if (!compact) {
    throw new OemNativeIdentityError(
      `Application name ${JSON.stringify(name)} yields an empty native application id segment.`,
    );
  }
  const segment = /^[0-9]/u.test(compact) ? `x${compact}` : compact;
  if (!NATIVE_APP_ID_SEGMENT_PATTERN.test(segment)) {
    throw new OemNativeIdentityError(
      `Application name ${JSON.stringify(name)} yields invalid native application id segment ${JSON.stringify(segment)}.`,
    );
  }
  return segment;
}

function normalizeVariantSegments(variant, base) {
  const raw = Array.isArray(variant) ? variant : trim(variant) ? String(variant).split('.') : [];
  const segments = [];
  for (const entry of raw) {
    const token = trim(entry);
    if (!NATIVE_APP_ID_SEGMENT_PATTERN.test(token)) {
      throw new OemNativeIdentityError(
        `Native application id variant segment ${JSON.stringify(entry)} for ${base} must match `
        + `${NATIVE_APP_ID_SEGMENT_PATTERN} (lowercase, starting with a letter).`,
      );
    }
    segments.push(token);
  }
  return segments;
}

/**
 * Derive the installed native application id from an OEM registrable domain.
 *
 * Rule: reverse the domain labels, lowercase, remove hyphens from each label,
 * and prefix a digit-leading label with `x`: `birdcoder.com` -> `com.birdcoder`,
 * `86offer.com` -> `com.x86offer`. An application segment appends the app code
 * (`{ app: 'drive' }` -> `com.birdcoder.drive`, or the family id
 * `com.sdkwork.drive` for `sdkwork.com`), and a variant appends dot-separated
 * lowercase segments (`{ variant: 'test' }` -> `com.birdcoder.test`).
 * @param domain - the binding's `brand.primaryDomain` or the family root domain
 * @param options - optional application segment(s) and variant segment(s)
 * @returns the derived native application id
 */
export function deriveNativeAppId(domain, { app = '', variant = '' } = {}) {
  const normalized = trim(domain).toLowerCase();
  if (!HOST_PATTERN.test(normalized)) {
    throw new OemNativeIdentityError(
      `OEM domain ${JSON.stringify(domain)} must be a DNS hostname to derive a native application id.`,
    );
  }
  const baseSegments = normalized.split('.').reverse().map((label) => normalizeLabel(label, normalized));
  const base = baseSegments.join('.');
  const segments = [
    ...baseSegments,
    ...normalizeAppSegments(app, base),
    ...normalizeVariantSegments(variant, base),
  ];
  const id = segments.join('.');
  if (!NATIVE_APP_ID_PATTERN.test(id)) {
    throw new OemNativeIdentityError(
      `Derived native application id ${JSON.stringify(id)} from ${normalized} does not match ${NATIVE_APP_ID_PATTERN}.`,
    );
  }
  if (id.length > NATIVE_APP_ID_MAX_LENGTH) {
    throw new OemNativeIdentityError(
      `Derived native application id ${id} (${id.length} characters) from ${normalized} exceeds the `
      + `${NATIVE_APP_ID_MAX_LENGTH}-character Windows MSIX Identity Name limit.`,
    );
  }
  return id;
}

/**
 * Assert that a value is a derived native application id.
 * @param value - candidate identifier
 * @param label - field or surface named in the failure
 * @returns the normalized identifier
 */
export function assertNativeAppId(value, label = 'native application id') {
  const id = trim(value);
  if (!NATIVE_APP_ID_PATTERN.test(id) || id.length > NATIVE_APP_ID_MAX_LENGTH) {
    throw new OemNativeIdentityError(
      `${label} ${JSON.stringify(value)} must match ${NATIVE_APP_ID_PATTERN} and be at most `
      + `${NATIVE_APP_ID_MAX_LENGTH} characters.`,
    );
  }
  return id;
}

/**
 * Project one OEM domain onto every installed platform identity.
 *
 * Android, iOS, macOS, Windows, and the Linux desktop id all use the bare base.
 * HarmonyOS requires three segments, so a two-segment base gains `.app`. Flatpak
 * requires a product segment and forbids generic last segments: an application
 * segment already supplies one, otherwise the PascalCase binding key is appended
 * (`com.birdcoder.Birdcoder`).
 * @param domain - the binding's `brand.primaryDomain`
 * @param options - optional application segment and binding key for Flatpak
 * @returns per-platform identity values
 */
export function nativeIdentityProjection(domain, { key = '', app = '' } = {}) {
  const base = deriveNativeAppId(domain, { app });
  const segments = base.split('.');
  const harmonyBundleName = segments.length >= NATIVE_APP_ID_HARMONY_MIN_SEGMENTS
    ? base
    : `${base}.app`;
  const keyParts = trim(key).split('-').filter(Boolean);
  const product = keyParts
    .map((part) => {
      const capitalized = `${part[0].toUpperCase()}${part.slice(1)}`;
      return /^[0-9]/u.test(capitalized) ? `X${capitalized}` : capitalized;
    })
    .join('');
  const hasAppSegment = segments.length > normalizedDomainSegments(domain).length;
  const flatpakAppId = hasAppSegment
    ? base
    : product
      ? `${base}.${product}`
      : '';
  return {
    base,
    android: { applicationId: base },
    ios: { bundleId: base },
    harmony: { bundleName: harmonyBundleName },
    windows: { appId: base, msixIdentityName: base },
    macos: { bundleId: base },
    linux: {
      appId: base,
      desktopFile: `${base}.desktop`,
      ...(flatpakAppId ? { flatpakAppId } : {}),
    },
  };
}

function normalizedDomainSegments(domain) {
  return trim(domain).toLowerCase().split('.');
}
