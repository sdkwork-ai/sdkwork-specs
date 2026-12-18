// Canonical stock-nginx snippet for exact-host local-first verification files.
// The layout is http maps + server dispatch + sibling named locations. A
// separate, explicitly internal snippet preserves ordinary SPA root handling.
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const DOMAIN_VERIFICATION_SNIPPET_PATH = 'snippets/domain-verification.dispatch.conf';
export const DOMAIN_VERIFICATION_PROXY_PATH = 'snippets/domain-verification.proxy.conf';
export const DOMAIN_VERIFICATION_HTTP_PATH = 'snippets/domain-verification.http.conf';
export const DOMAIN_VERIFICATION_ROOT_PATH = 'snippets/domain-verification.root.conf';
const FILE_PATTERN = 'MP_verify_[A-Za-z0-9_-]{1,112}\\.txt|(?:apple-developer-domain-association|[A-Za-z0-9][A-Za-z0-9_-]{0,90})\\.(?:txt|html|xml)';
const FILE_CAPTURE = `(?<sdkwork_domain_verification_file>${FILE_PATTERN})`;
const DISPATCH_PATH = '/app/v3/api/domain_verification_files/';
const PROXY_ERROR_STATUSES = '404 502 503 504';
// Native index files may be selected by ordinary locations. Internal entry
// locations keep both invocation sites and their error exits out of that path.
const API_ENTRY = '/__sdkwork_domain_verification__';
const LOCAL_ENTRY = '/__sdkwork_domain_verification_local__';
const API_ERROR_ENTRY = '/__sdkwork_domain_verification_error__';

/** Generated resource directives; maps and proxy belong in the http and server scopes. */
export function domainVerificationHttpDirectives(runtimeCode = 'router') {
  const base = `/usr/share/sdkwork/${runtimeCode}/web`;
  return [
    `map $uri $sdkwork_domain_verification_proxy_path { "~^/(?<sdkwork_domain_verification_exact>${FILE_PATTERN})$" "${DISPATCH_PATH}$sdkwork_domain_verification_exact"; default /__sdkwork_domain_verification_invalid__; }`,
    `map "$request_method:$uri" $sdkwork_domain_verification_local { "~^HEAD:(?<sdkwork_domain_verification_head>/[^/]+)$" "$sdkwork_domain_verification_head|"; "~^GET:(?<sdkwork_domain_verification_get>/[^/]+)$" "$sdkwork_domain_verification_get|$upstream_http_content_length"; default "/__sdkwork_domain_verification_invalid__|"; }`,
    'map $sdkwork_domain_verification_local $sdkwork_domain_verification_scheme { "~\\|$" ""; default $scheme; }',
    'map $sdkwork_domain_verification_local $sdkwork_domain_verification_host { "~\\|$" $host; default ""; }',
    'map $sdkwork_domain_verification_local $sdkwork_domain_verification_uri { "~^.*\\|$" ""; default $uri; }',
    `map $uri $sdkwork_domain_verification_mime { default "application/octet-stream"; "${FILE_CAPTURE}$" "application/x-sdkwork-verification-token; charset=utf-8"; }`,
    'map $upstream_http_content_type $sdkwork_domain_verification_plain { "~^application/x-sdkwork-verification-token(?:\\s*;.*)?$" 1; default 0; }',
    'map "$status|$sdkwork_domain_verification_plain" $sdkwork_domain_verification_media_type { "~^200\\|1$" "application/x-sdkwork-verification-token; charset=utf-8"; default "application/octet-stream"; }',
    'map "$status|$sdkwork_domain_verification_plain" $sdkwork_domain_verification_cache { "~^200\\|1$" "no-store"; default "no-store, no-transform"; }',
  ];
}

export function domainVerificationServerDirectives() {
  return [
    `error_page 418 = ${API_ENTRY};`,
    `try_files /sdkwork-domain-verify/$sdkwork_domain_surface/$sdkwork_domain_verification_file ${API_ENTRY};`,
  ];
}

/**
 * Render explicit HTTP/server resources for a stock Nginx site. The installer
 * writes `files` beside the site; the site includes the listed server files.
 * Do not put `maps` or `server` directives in a document's http.raw field.
 */
export function domainVerificationLocalFirstSnippets(options = {}) {
  if (!['deploy', 'webserver'].includes(options.renderer)) {
    throw new Error('Use an explicit renderer; the deploy-sidecar variant is not a webserver layout');
  }
  const upstream = options.upstream ?? '$sdkwork_domain_verification_upstream';
  const fixedSurface = options.staticFallback === true
    ? 'static'
    : (options.singleSurface === 'h5' ? 'h5' : (options.singleSurface === 'pc' ? 'pc' : null));
  const surface = options.surfaceVariable ?? (fixedSurface ? fixedSurface : '$sdkwork_domain_verification_surface');
  const runtimeCode = options.runtimeCode ?? 'router';
  const base = `/usr/share/sdkwork/${runtimeCode}/web`;
  // Locally negotiated PC/H5 paths use the generated site's own map; Apache
  // and other public renderers supply their own trusted selector.
  const source = options.serverSurfaceMap ?? (
    surface === '$sdkwork_webserver_surface_final'
      ? ['map $http_user_agent $sdkwork_webserver_surface_final { default pc; "~*mobile" h5; }']
      : []
  );
  const maps = [
    ...source,
    'map $uri $sdkwork_domain_verification_proxy_path { "~^/(?<sdkwork_domain_verification_exact>MP_verify_[A-Za-z0-9_-]{1,112}\\.txt|(?:apple-developer-domain-association|[A-Za-z0-9][A-Za-z0-9_-]{0,90})\\.(?:txt|html|xml))$" "/app/v3/api/domain_verification_files/$sdkwork_domain_verification_exact"; default /__sdkwork_domain_verification_invalid__; }',
    'map "$request_method:$uri" $sdkwork_domain_verification_local { "~^HEAD:(?<sdkwork_domain_verification_head>/[^/]+)$" "$sdkwork_domain_verification_head|"; "~^GET:(?<sdkwork_domain_verification_get>/[^/]+)$" "$sdkwork_domain_verification_get|$upstream_http_content_length"; default "/__sdkwork_domain_verification_invalid__|"; }',
    'map $sdkwork_domain_verification_local $sdkwork_domain_verification_host { "~\\|$" $host; default ""; }',
    'map $sdkwork_domain_verification_local $sdkwork_domain_verification_uri { "~^.*\\|$" ""; default $uri; }',
    'map $upstream_http_content_type $sdkwork_domain_verification_plain { "~^application/x-sdkwork-verification-token(?:\\s*;.*)?$" 1; default 0; }',
    `map "$status:$sdkwork_domain_verification_plain:$upstream_http_content_length" $sdkwork_domain_verification_media_type {
        "~^200:1:(?:[0-9]|[1-9][0-9]{1,2}|[123][0-9]{3}|40[0-8][0-9]|409[0-6])$" "application/x-sdkwork-verification-token; charset=utf-8";
        default "application/octet-stream";
    }`,
    `map "$status:$sdkwork_domain_verification_plain:$upstream_http_content_length" $sdkwork_domain_verification_cache {
        "~^200:1:(?:[0-9]|[1-9][0-9]{1,2}|[123][0-9]{3}|40[0-8][0-9]|409[0-6])$" "no-store";
        default "no-store, no-transform";
    }`,
  ];
  const local = `location @sdkwork_domain_verification_local {
        rewrite ^ /$sdkwork_domain_verification_uri last;
    }`;
  const server = [
    `location @sdkwork_domain_verification {
        proxy_pass ${options.proxyTarget ?? (upstream && !upstream.includes('://') ? `http://${upstream}` : upstream)}$sdkwork_domain_verification_proxy_path;
        proxy_method GET;
        proxy_intercept_errors on;
        error_page 404 = /__sdkwork_domain_verification_not_found__;
        error_page 502 503 504 = /__sdkwork_domain_verification_upstream_failure__;
        proxy_set_header X-Forwarded-Host "";
        proxy_set_header Authorization "";
        proxy_set_header Access-Token "";
        proxy_set_header Cookie "";
        proxy_set_header Host $sdkwork_domain_verification_host;
        proxy_http_version 1.1;
        proxy_ssl_server_name on;
        proxy_ssl_name $sdkwork_domain_verification_host;
        proxy_connect_timeout 1s;
        proxy_read_timeout 3s;
        proxy_send_timeout 3s;
        proxy_max_temp_file_size 0;
        proxy_buffering off;
        proxy_next_upstream off;
        proxy_hide_header Cache-Control;
        proxy_hide_header Content-Type;
        proxy_hide_header ETag;
        proxy_hide_header Last-Modified;
        proxy_hide_header Content-Disposition;
        proxy_hide_header X-Content-Type-Options;
        proxy_hide_header Vary;
        add_header Content-Type $sdkwork_domain_verification_media_type always;
        add_header Cache-Control $sdkwork_domain_verification_cache always;
        add_header Vary "User-Agent, Sec-CH-UA-Mobile, Accept-Encoding" always;
        add_header X-Content-Type-Options nosniff always;
    }`,
    ...(options.webMode ? [(options.webMode === 'adaptive'
      ? `location @sdkwork_web_root {
        root ${base}/${surface};
        try_files /__sdkwork_domain_verification_local__ /index.html =404;
    }`
      : `location @sdkwork_web_root {
        root ${base}/${fixedSurface ?? 'static'};
        try_files /__sdkwork_domain_verification_local__ /index.html =404;
    }
    location @sdkwork_domain_verification_pc {
        root ${base}/pc;
        index index.html;
        try_files $uri @sdkwork_web_root;
    }
    location @sdkwork_domain_verification_h5 {
        root ${base}/h5;
        index index.html;
        try_files $uri @sdkwork_web_root;
    }`)] : []),
    ...(options.webMode ? [] : [`location @sdkwork_domain_verification { error_page 404 = /__sdkwork_domain_verification_not_found__; try_files /__sdkwork_domain_verification_never__ @sdkwork_domain_verification_remote; }`]),
    ...(options.webMode ? [] : [`location @sdkwork_domain_verification_remote { internal; proxy_pass https://$sdkwork_domain_verification_upstream$sdkwork_domain_verification_proxy_path; proxy_ssl_verify off; proxy_method GET; proxy_intercept_errors on; error_page 404 = /__sdkwork_domain_verification_not_found__; error_page 502 503 504 = /__sdkwork_domain_verification_upstream_failure__; proxy_set_header X-Forwarded-Host ""; proxy_set_header Authorization ""; proxy_set_header Access-Token ""; proxy_set_header Cookie ""; proxy_set_header Host $sdkwork_domain_verification_host; proxy_http_version 1.1; proxy_connect_timeout 1s; proxy_read_timeout 3s; proxy_send_timeout 3s; proxy_max_temp_file_size 0; proxy_buffering off; proxy_next_upstream off; proxy_hide_header Cache-Control; proxy_hide_header Content-Type; proxy_hide_header ETag; proxy_hide_header Last-Modified; proxy_hide_header Content-Disposition; proxy_hide_header X-Content-Type-Options; add_header Content-Type $sdkwork_domain_verification_media_type always; add_header Cache-Control $sdkwork_domain_verification_cache always; add_header Vary "User-Agent, Sec-CH-UA-Mobile, Accept-Encoding" always; add_header X-Content-Type-Options nosniff always; }`]),
    `location @sdkwork_domain_verification_request {
        internal;
        error_page 418 = @sdkwork_domain_verification;
        try_files /__sdkwork_domain_verification_never__ =418;
    }`,
    `location ~ "^/(?<sdkwork_domain_verification_file>${FILE_PATTERN})$" {
        error_page 404 = @sdkwork_domain_verification;
        try_files /__sdkwork_domain_verification_local__ =404;
    }`,
    `location = /__sdkwork_domain_verification_not_found__ { internal; return 404; }`,
    `location = /__sdkwork_domain_verification_upstream_failure__ { internal; return 502; }`,
    `location @sdkwork_domain_verification_probe { internal; root ${base}/${surface}; try_files /sdkwork-domain-verify/$sdkwork_domain_verification_file /__sdkwork_domain_verification_requires_remote__; }`,
    `location = /__sdkwork_domain_verification_requires_remote__ { internal; root ${base}/${surface}; error_page 418 = @sdkwork_domain_verification; try_files /$sdkwork_domain_verification_file =418; }`,
    `location = /__sdkwork_domain_verification_remote__ { internal; error_page 418 = @sdkwork_domain_verification; try_files /__sdkwork_domain_verification_never__ =418; }`,
  ];
  return { maps, server, files: [{ snippetName: 'domain-verification.ngx.conf', content: [local, ...server, ''].join('\n') }] };
}

export function domainVerificationDispatchLocation() {
  return [
    `location ~ "^/${FILE_CAPTURE}$" {`,
    ...domainVerificationServerDirectives().map(line => `    ${line}`),
    '}',
    'location = /__sdkwork_domain_verification_error__ {',
    '    internal;',
    `    error_page ${PROXY_ERROR_STATUSES} = /__sdkwork_domain_verification_error__;`,
    '    return 404;',
    '}',
    'location @sdkwork_domain_verification_upstream_error { internal; return 502; }',
  ];
}

export function writeDomainVerificationSnippet(webserverDir, runtimeCode = 'router') {
  mkdirSync(path.join(webserverDir, 'snippets'), { recursive: true });
  const files = [
    [DOMAIN_VERIFICATION_HTTP_PATH, domainVerificationHttpDirectives(runtimeCode).join('\n')],
    [DOMAIN_VERIFICATION_PROXY_PATH, domainVerificationBranches(runtimeCode)],
    [DOMAIN_VERIFICATION_SNIPPET_PATH,
      '# http: domain-verification.http.conf; server sibling: domain-verification.proxy.conf or .root.conf.',
      ...domainVerificationDispatchLocation(), ''],
  ];
  for (const [name, contents] of files) writeFileSync(path.join(webserverDir, name), `${contents}\n`, 'utf8');
}

/** Server siblings. Browser responses only originate from the selected installed surface. */
export function domainVerificationBranches(runtimeCode = 'router') {
  const base = `/usr/share/sdkwork/${runtimeCode}/web`;
  return [
    '# Server siblings; ordinary SPA dispatcher remains independent.',
    'location ~ "^/(?<sdkwork_domain_verification_file>' + FILE_PATTERN + ')$" {',
    '    root ' + base + '/${sdkwork_webserver_surface_final};',
    '    disable_symlinks on from=/;',
    '    try_files $sdkwork_domain_verification_file /__sdkwork_domain_verification_missing__;',
    '}',
    'location = /__sdkwork_domain_verification__ {',
    '    internal;',
    '    error_page 418 = @sdkwork_domain_verification;',
    '    try_files $sdkwork_domain_verification_file @sdkwork_domain_verification;',
    '}',
    'location @sdkwork_domain_verification_local {',
    '    internal;',
    '    root ' + base + '/${sdkwork_webserver_surface_final};',
    '    disable_symlinks on from=/;',
    '    try_files $sdkwork_domain_verification_local/ =404;',
    '}',
    'location = /__sdkwork_domain_verification_missing__ { internal; return 404; }',
    'location ' + JSON.stringify('/__sdkwork_domain_verification_error__') + ' {',
    '    internal;',
    '    error_page 404 502 503 504 = @sdkwork_domain_verification_upstream_error;',
    '    return 404;',
    '}',
    'location @sdkwork_domain_verification_upstream_error { internal; return 502; }',
    '',
  ].join('\n');
}

export function domainVerificationNamedLocation() {
  return `location @sdkwork_domain_verification {
    internal;
    proxy_pass http://gateway$sdkwork_domain_verification_proxy_path;
    proxy_method GET;
    proxy_intercept_errors on;
    error_page ${PROXY_ERROR_STATUSES} = /__sdkwork_domain_verification_error__;
    proxy_set_header X-Forwarded-Host "";
    proxy_http_version 1.1;
    proxy_set_header Host $sdkwork_domain_verification_host;
    proxy_set_header Authorization "";
    proxy_set_header Access-Token "";
    proxy_set_header Cookie "";
    proxy_connect_timeout 1s;
    proxy_read_timeout 3s;
    proxy_send_timeout 3s;
    proxy_max_temp_file_size 0;
    proxy_buffering off;
    proxy_next_upstream off;
    default_type $sdkwork_domain_verification_mime;
    proxy_hide_header Cache-Control;
    proxy_hide_header Content-Type;
    proxy_hide_header ETag;
    proxy_hide_header Last-Modified;
    proxy_hide_header Content-Disposition;
    proxy_hide_header X-Content-Type-Options;
    add_header Content-Type $sdkwork_domain_verification_media_type always;
    add_header Content-Length $upstream_http_content_length;
    add_header Cache-Control $sdkwork_domain_verification_cache always;
    add_header Vary "User-Agent, Sec-CH-UA-Mobile, Accept-Encoding" always;
    add_header X-Content-Type-Options "nosniff" always;
}`;
}

/** Resolved endpoints are tested at runtime. No document-level mutation. */
export function domainVerificationProxyVars(root = '/usr/share/sdkwork/router/web') {
  return [
    `set $sdkwork_domain_verification_root ${root};`,
  ];
}

export const domainVerificationRootTryFiles = ['$uri', '$uri/', '@sdkwork_web_root'];

/** No static root at a path equal to a published proof: tail missing to the exact API. */
export function domainVerificationRootLocation() {
  return `location @sdkwork_web_root {
    try_files $uri $uri/ /index.html;
}`;
}

/** Preserve SPA files and make missing proof paths skip named verification. */
export function attachDomainVerification(doc) {
  for (const server of doc.http?.server ?? []) {
    const candidates = [...(server.location ?? []), ...(server.raw ?? []).flatMap(raw => {
      const match = raw.match(/location\s+(\S+)\s*\{([\s\S]*?)\}/u);
      if (!match) return [];
      const directives = [...match[2].matchAll(/^\s*([a-zA-Z_]+)\s+([^;]+);/gmu)];
      const field = (key) => directives.find(group => group[1] === key)?.[2].trim().split(/\s+/u);
      return [{ match: match[1], tryFiles: field('try_files'), errorPage: field('error_page') }];
    })];
    const roots = candidates.filter((location) => location.tryFiles?.includes('$uri')
      && location.tryFiles.includes('$uri/'));
    if (roots.length === 0) continue;
    const includes = new Set(server.include ?? []);
    const dispatched = (server.location ?? []).some((location) => location.include?.includes('snippets/adaptive-web.dispatch.conf'))
      || [...includes].some((entry) => entry.includes('adaptive-web.named-locations.conf'));
    if (!dispatched) includes.add(DOMAIN_VERIFICATION_SNIPPET_PATH);
    includes.add(DOMAIN_VERIFICATION_SNIPPET_PATH);
    server.include = [...includes];
    for (const root of roots) {
      if (root.tryFiles.includes('=404')) {
        root.tryFiles = root.tryFiles.map((entry) => entry === '=404' ? '@sdkwork_web_root' : entry);
        root.errorPage ??= [];
        if (!root.errorPage.some((entry) => entry.includes('@sdkwork_web_root'))) {
          root.errorPage.push('404 = @sdkwork_web_root;');
        }
      } else if (root.tryFiles.at(-1) === '/index.html') {
        const prefix = root.tryFiles.slice(0, -1);
        root.tryFiles = [...prefix.map((entry) => entry === '/index.html' ? '@sdkwork_web_root' : entry), '/index.html'];
        root.errorPage ??= [];
        if (!root.errorPage.some((entry) => entry.includes('@sdkwork_web_root'))) root.errorPage.push(prefix.flatMap(entry => entry === '$uri/' ? ['$uri', '$uri/', '@sdkwork_web_root'] : entry === '$uri' ? ['$uri', '@sdkwork_web_root'] : [entry, '@sdkwork_web_root']).join(' '));
      }
    }
    if (roots.some(rule => /(?:errorPage|error_page)\b.*@sdkwork_web_root/u.test(JSON.stringify(rule)))) {
      server.raw = [...(server.raw ?? []), domainVerificationRootLocation()];
    }
  }
  return doc;
}

export function attachProxyVerification(doc, exactHosts) {
  if (!doc.http || !exactHosts.length) return doc;
  doc.http.include ??= [];
  if (!doc.http.include.includes('snippets/domain-verification.proxy.conf')) doc.http.include.push('snippets/domain-verification.proxy.conf');
  doc.http.raw ??= [];
  doc.http.raw.push(proxyDomainVerificationConf(exactHosts));
  return doc;
}

export function proxyDomainVerificationConf(hosts) {
  const output = [];
  for (const host of hosts) output.push(`${SNIPPET.replaceAll('@sdkwork_domain_verification', '@sdkwork_domain_verification_dispatch')}\nlocation @sdkwork_domain_verification_dispatch { proxy_pass http://gateway/app/v3/api/domain_verification_files/$sdkwork_domain_verification_file$is_args$args; proxy_method GET; proxy_set_header Host "${host}"; proxy_set_header Authorization ""; proxy_set_header Access-Token ""; proxy_set_header Cookie ""; proxy_http_version 1.1; proxy_connect_timeout 1s; proxy_read_timeout 3s; add_header Content-Type "application/x-sdkwork-verification-token; charset=utf-8" always; }\n`);
  return output.join('\n');
}

export function renderProxyVerification(doc, hosts) {
  const exact = [...new Set(hosts)].map((name) => name.toLowerCase());
  doc.http ??= {};
  doc.http.include ??= [];
  doc.http.include = doc.http.include.filter((entry) => entry !== 'snippets/domain-verification.proxy.conf');
  doc.http.raw = (doc.http.raw ?? []).filter((entry) => !entry.includes('@sdkwork_domain_verification_dispatch'));
  if (exact.length === 0) return doc;
  doc.http.include.push('snippets/domain-verification.proxy.conf');
  doc.http.raw.push(proxyDomainVerificationConf(exact));
  return doc;
}

export function domainVerificationConf(dispatchRoot = '') {
  if (!dispatchRoot) return SNIPPET;
  const location = dispatchRoot
    ? `location ~ "^${dispatchRoot}/(?<sdkwork_domain_verification_file>[A-Za-z0-9][A-Za-z0-9._-]*[.]txt)$"`
    : 'location ~ "^/(?<sdkwork_domain_verification_file>[A-Za-z0-9][A-Za-z0-9._-]*[.]txt)$"';
  return `${SNIPPET}\n`.replace(/^location ~ "\^\/\([^\n]+/mu, location);
}

export function namedDomainVerificationSnippet() {
  return `${domainVerificationNamedLocation()}\n`;
}

export function renderVerificationRoots(doc, surface = 'original') {
  doc.http ??= {};
  doc.http.raw ??= [];
  if (doc.http.raw.some(rule => rule.includes('@SDKWORK_STATIC_ROOT@'))) return doc;
  doc.http.raw = doc.http.raw.filter(rule => !rule.includes('location ~ "^/(?<sdkwork_domain_verification_file>'));
  const prefix = surface === 'original' ? '' : `(${surface})/`;
  doc.http.raw.push(`location ~* ^/${prefix}[^/]+[.](?:txt|html|xml)$ {\n    limit_except GET { deny all; }\n    root @SDKWORK_STATIC_ROOT@;\n    try_files $uri @sdkwork_domain_verification;\n}`);
  return doc;
}

export function renderWebVerification(doc, root) {
  doc.http ??= {};
  if (!doc.http.server?.length && !doc.http.raw?.length) return doc;
  const rule = `location ~* ^/[^/]+[.](?:txt|html|xml)$ {\n    limit_except GET { deny all; }\n    root ${root};\n    try_files $uri @sdkwork_domain_verification;\n}`;
  doc.http.raw ??= [];
  if (!doc.http.raw.some(entry => entry.includes(rule))) doc.http.raw.push(rule);
  return doc;
}

export function renderAdaptiveVerification(doc, shareRoot) {
  if (!doc.http?.server?.length && !doc.http?.raw?.length) return doc;
  const server = (doc.http?.server ?? []).find(item => item.location?.some(loc => loc.include?.includes('snippets/adaptive-web.dispatch.conf')));
  if (!server) return doc;
  const global = doc.http.raw?.find(rule => rule.startsWith('map ') && rule.includes('$sdkwork_static_surface'));
  if (!global) {
    const json = JSON.stringify(server.location ?? []);
    const variable = json.match(/sdkwork_[a-z0-9_]+_surface_final/u)?.[0] ?? 'sdkwork_webserver_surface_final';
    const rule = `map "$${variable}" $sdkwork_static_surface { default static; pc pc; h5 h5; }`;
    doc.http.raw = [...(doc.http.raw ?? []).filter(entry => typeof entry !== 'string' || !/^map\b/u.test(entry)), rule];
  }
  return doc;
}

export function attachFullVerification(doc) {
  doc.http ??= {};
  doc.http.raw ??= [];
  if (doc.http.raw.some(rule => rule.includes('location @sdkwork_domain_verification {'))) return doc;
  doc.http.include ??= [];
  if (!doc.http.include.includes('snippets/domain-verification.proxy.conf')) doc.http.include.push('snippets/domain-verification.proxy.conf');
  doc.http.raw.push(SNIPPET.split('\n').slice(13).join('\n'));
  return doc;
}

export function mergedVerificationDoc(common, envDocs, profileDocs, profiles) {
  for (const profile of Object.keys(profileDocs)) {
    for (const env of Object.keys(envDocs)) {
      const doc = structuredClone(common);
      doc.http = { ...(doc.http ?? {}), ...(envDocs[env].http ?? {}), ...(profileDocs[profile].http ?? {}) };
      profiles[profile] ??= {};
      profiles[profile][env] = doc;
    }
  }
  return profiles;
}

export function webDispatchWithoutRoot(raw) {
  const output = [];
  for (const rule of raw ?? []) {
    const lines = rule.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (!lines[i].includes('location / {')) { output.push(lines[i]); continue; }
      let depth = 0;
      let j = i + 1;
      for (; j < lines.length; j += 1) {
        depth += (lines[j].match(/\{/gu) ?? []).length - (lines[j].match(/\}/gu) ?? []).length;
        if (depth < 0) break;
      }
      const block = lines.slice(i, j + 1).join('\n');
      i = j;
    }
  }
  return output;
}

export function webDispatchRemainder(raw) {
  return raw.filter(rule => !/(?:location|proxy_pass|ssl_|listen|server_name|include|limit_except|try_files|root|alias|gzip|sendfile|client_max_body)/u.test(rule.split('\n')[0]));
}
