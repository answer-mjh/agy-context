import { createHash, randomBytes } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { PLUGIN_ROOT, resolveDataDir } from './env.mjs';
import { loadPrefs, savePrefs } from './prefs.mjs';

export const UPDATE_OWNER = 'answer-mjh';
export const UPDATE_REPO = 'agy-context';

const API_LATEST = `https://api.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPO}/releases/latest`;
const RELEASES_LATEST = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/latest`;
const RELEASES_TAG = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/tag`;
const RELEASES_DOWNLOAD = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/download`;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_METADATA_BYTES = 2 * 1024 * 1024;
const MAX_CHECKSUMS_BYTES = 512 * 1024;
const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 120 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;
const ALLOWED_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

const SEMVER_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;

export function parseSemver(raw) {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(SEMVER_RE);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (![major, minor, patch].every(Number.isSafeInteger)) return null;
  const prerelease = match[4] ? match[4].split('.') : [];
  if (prerelease.some(part => !part || /^0\d+$/.test(part))) return null;
  return {
    major,
    minor,
    patch,
    prerelease,
    normalized: `${major}.${minor}.${patch}${prerelease.length ? `-${prerelease.join('.')}` : ''}`,
  };
}

export function compareSemver(left, right) {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) throw new Error(`Invalid semantic version comparison: "${left}" vs "${right}"`);
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.prerelease.length && !b.prerelease.length) return 0;
  if (!a.prerelease.length) return 1;
  if (!b.prerelease.length) return -1;
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < length; i++) {
    if (i >= a.prerelease.length) return -1;
    if (i >= b.prerelease.length) return 1;
    const x = a.prerelease[i];
    const y = b.prerelease[i];
    if (x === y) continue;
    const xNumeric = /^\d+$/.test(x);
    const yNumeric = /^\d+$/.test(y);
    if (xNumeric && yNumeric) return Number(x) - Number(y);
    if (xNumeric) return -1;
    if (yNumeric) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

function isAllowedHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (ALLOWED_HOSTS.has(host)) return true;
  for (const allowed of ALLOWED_HOSTS) {
    if (host.endsWith(`.${allowed}`)) return true;
  }
  return false;
}

function withProxyScheme(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`;
}

function matchesNoProxy(hostname, port, noProxy) {
  if (!noProxy) return false;
  const host = hostname.toLowerCase();
  for (const raw of String(noProxy).split(',')) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    let pattern = entry;
    let entryPort = '';
    if (!entry.endsWith(']')) {
      const index = entry.lastIndexOf(':');
      if (index > 0 && /^\d+$/.test(entry.slice(index + 1))) {
        pattern = entry.slice(0, index);
        entryPort = entry.slice(index + 1);
      }
    }
    if (entryPort && entryPort !== String(port)) continue;
    if (pattern.startsWith('.')) {
      const suffix = pattern.slice(1);
      if (host === suffix || host.endsWith(pattern)) return true;
    } else if (host === pattern || host.endsWith(`.${pattern}`)) {
      return true;
    }
  }
  return false;
}

function resolveProxy(target, explicitProxy) {
  const port = target.port || '443';
  const env = process.env;
  if (matchesNoProxy(target.hostname, port, env.NO_PROXY || env.no_proxy)) return null;
  const raw = explicitProxy || env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy;
  if (!raw) return null;
  try {
    const proxy = new URL(withProxyScheme(raw));
    if (proxy.protocol !== 'http:' && proxy.protocol !== 'https:') return null;
    return proxy;
  } catch {
    return null;
  }
}

function proxyAuthHeader(proxy) {
  if (!proxy.username && !proxy.password) return {};
  const decoded = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
  return { 'Proxy-Authorization': `Basic ${Buffer.from(decoded, 'utf8').toString('base64')}` };
}

function requestOnce(targetUrl, options) {
  const {
    headers = {},
    timeoutMs = REQUEST_TIMEOUT_MS,
    maxBytes = MAX_METADATA_BYTES,
    explicitProxy = '',
  } = options || {};
  const target = targetUrl instanceof URL ? targetUrl : new URL(targetUrl);
  if (target.protocol !== 'https:') throw new Error(`Refusing non-HTTPS update URL: ${target.href}`);
  if (!isAllowedHost(target.hostname)) throw new Error(`Refusing update host: ${target.hostname}`);
  const proxy = resolveProxy(target, explicitProxy);

  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const finishReject = (error) => {
      if (settled) return;
      settled = true;
      rejectPromise(error);
    };
    const finishResolve = (value) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };

    const onResponse = (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          res.destroy();
          finishReject(new Error(`Response exceeds ${maxBytes} bytes`));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => finishResolve({
        statusCode: res.statusCode || 0,
        headers: res.headers || {},
        body: Buffer.concat(chunks),
      }));
      res.on('error', finishReject);
    };

    const targetOptions = {
      protocol: 'https:',
      hostname: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method: options?.method || 'GET',
      headers: {
        Host: target.host,
        ...headers,
      },
      agent: false,
    };

    if (!proxy) {
      const req = https.request(targetOptions, onResponse);
      req.setTimeout(timeoutMs, () => req.destroy(new Error(`Request timed out after ${timeoutMs}ms`)));
      req.on('error', finishReject);
      req.end();
      return;
    }

    const connectPath = `${target.hostname}:${target.port || 443}`;
    const connectHeaders = { Host: connectPath, ...proxyAuthHeader(proxy) };
    const connectModule = proxy.protocol === 'https:' ? https : http;
    const connectReq = connectModule.request({
      hostname: proxy.hostname,
      port: proxy.port || (proxy.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: connectPath,
      headers: connectHeaders,
      agent: false,
    });
    connectReq.setTimeout(timeoutMs, () => connectReq.destroy(new Error(`Proxy CONNECT timed out after ${timeoutMs}ms`)));
    connectReq.once('error', finishReject);
    connectReq.once('connect', (res, socket, head) => {
      if ((res.statusCode || 0) !== 200) {
        socket.destroy();
        finishReject(new Error(`Proxy CONNECT failed (HTTP ${res.statusCode || 0})`));
        return;
      }
      if (head && head.length) socket.unshift(head);
      const tlsSocket = tls.connect({ socket, servername: target.hostname });
      tlsSocket.once('error', finishReject);
      const req = https.request({ ...targetOptions, createConnection: () => tlsSocket }, onResponse);
      req.setTimeout(timeoutMs, () => req.destroy(new Error(`Request timed out after ${timeoutMs}ms`)));
      req.on('error', finishReject);
      req.end();
    });
    connectReq.end();
  });
}

async function httpGet(rawUrl, options = {}) {
  let current = new URL(rawUrl);
  const maxRedirects = options.maxRedirects ?? 5;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const response = await requestOnce(current, options);
    const status = response.statusCode;
    if (options.followRedirects !== false && [301, 302, 303, 307, 308].includes(status)) {
      const location = response.headers.location;
      if (!location) throw new Error(`Redirect ${status} without Location from ${current.href}`);
      const next = new URL(String(location), current);
      if (next.protocol !== 'https:' || !isAllowedHost(next.hostname)) {
        throw new Error(`Refusing redirect to ${next.href}`);
      }
      current = next;
      continue;
    }
    return { ...response, finalUrl: current.href };
  }
  throw new Error(`Too many redirects while fetching ${rawUrl}`);
}

function stripBom(text) {
  return String(text || '').replace(/^\uFEFF/, '');
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function parseChecksums(text) {
  const map = new Map();
  for (const line of stripBom(text).replace(/\r\n/g, '\n').split('\n')) {
    const match = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const name = match[2].trim().replace(/\\/g, '/').split('/').pop();
    if (name) map.set(name, match[1].toLowerCase());
  }
  return map;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let value = i;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buffer) >>> 0;
  let value = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    value = CRC_TABLE[(value ^ buffer[i]) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function safeZipPath(rawName) {
  const name = String(rawName || '').replace(/\\/g, '/');
  if (!name) return { relPath: '', isDir: false };
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.includes('\0')) {
    throw new Error(`Unsafe ZIP entry: ${rawName}`);
  }
  const parts = name.split('/');
  const clean = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..' || part.includes(':') || part.includes('\0')) {
      throw new Error(`Unsafe ZIP entry: ${rawName}`);
    }
    clean.push(part);
  }
  const relPath = clean.join('/');
  return { relPath, isDir: name.endsWith('/') };
}

function findEocd(buffer) {
  const start = Math.max(0, buffer.length - 65_557);
  for (let offset = buffer.length - 22; offset >= start; offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  return -1;
}

export function extractZip(buffer, destination, options = {}) {
  const maxEntries = options.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_EXTRACTED_BYTES;
  const eocd = findEocd(buffer);
  if (eocd < 0) throw new Error('Invalid ZIP archive: end of central directory not found');
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (!entryCount) throw new Error('Invalid ZIP archive: archive contains 0 entries');
  if (entryCount > maxEntries) throw new Error(`ZIP archive exceeds ${maxEntries} entries`);
  if (centralOffset + centralSize > eocd) throw new Error('Invalid ZIP archive: central directory out of bounds');
  if (entryCount === 0xffff || centralOffset === 0xffffffff || centralSize === 0xffffffff) {
    throw new Error('ZIP64 archives are not supported');
  }

  const root = resolve(destination);
  mkdirSync(root, { recursive: true });
  const seen = new Set();
  const lowerCasePaths = new Map();
  let cursor = centralOffset;
  let totalBytes = 0;
  const entries = [];

  for (let index = 0; index < entryCount; index++) {
    if (cursor + 46 > centralOffset + centralSize) {
      throw new Error('Invalid ZIP archive: truncated central directory');
    }
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`Invalid ZIP archive: bad central directory signature at ${cursor}`);
    }
    const madeBy = buffer.readUInt16LE(cursor + 4);
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const checksum = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const externalAttributes = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd + extraLength + commentLength > centralOffset + centralSize) {
      throw new Error('Invalid ZIP archive: central directory entry overflow');
    }
    const rawName = buffer.subarray(nameStart, nameEnd).toString('utf8');
    cursor = nameEnd + extraLength + commentLength;
    if (flags & 1) throw new Error(`Encrypted ZIP entries are not supported: ${rawName}`);
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('ZIP64 archives are not supported');
    }

    const madeByOs = madeBy >>> 8;
    const mode = externalAttributes >>> 16;
    const fileType = mode & 0o170000;
    if (fileType === 0o120000) throw new Error(`Symlink ZIP entry rejected: ${rawName}`);
    if (madeByOs === 3 && fileType && fileType !== 0o100000 && fileType !== 0o040000) {
      throw new Error(`Special file ZIP entry rejected: ${rawName}`);
    }

    const { relPath, isDir } = safeZipPath(rawName);
    if (!relPath) continue;
    if (seen.has(relPath)) throw new Error(`Duplicate ZIP entry: ${rawName}`);
    const lower = relPath.normalize('NFC').toLowerCase();
    if (lowerCasePaths.has(lower) && lowerCasePaths.get(lower) !== relPath) {
      throw new Error(`Ambiguous ZIP entry path: ${rawName}`);
    }
    seen.add(relPath);
    lowerCasePaths.set(lower, relPath);

    const target = resolve(root, relPath);
    const rel = relative(root, target);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`ZIP entry escapes destination: ${rawName}`);
    }
    if (isDir || fileType === 0o040000) {
      mkdirSync(target, { recursive: true });
      continue;
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported ZIP compression method ${method}: ${rawName}`);
    }
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header: ${rawName}`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) throw new Error(`ZIP entry payload out of bounds: ${rawName}`);
    if (totalBytes + uncompressedSize > maxTotalBytes) {
      throw new Error(`ZIP archive exceeds extracted size limit (${maxTotalBytes} bytes)`);
    }
    const payload = buffer.subarray(dataStart, dataEnd);
    let content;
    if (method === 0) {
      content = Buffer.from(payload);
    } else {
      content = zlib.inflateRawSync(payload, { maxOutputLength: Math.max(1, maxTotalBytes - totalBytes) });
    }
    if (content.length !== uncompressedSize) {
      throw new Error(`ZIP entry size mismatch: ${rawName}`);
    }
    if (crc32(content) !== checksum) {
      throw new Error(`ZIP entry CRC-32 mismatch: ${rawName}`);
    }
    totalBytes += content.length;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, { flag: 'wx' });
    entries.push(relPath);
  }

  return { entries, totalBytes };
}

function copyTree(source, destination) {
  const stats = lstatSync(source);
  if (stats.isSymbolicLink()) throw new Error(`Refusing to copy symlink: ${source}`);
  if (stats.isDirectory()) {
    mkdirSync(destination, { recursive: true });
    for (const name of readdirSync(source)) {
      copyTree(join(source, name), join(destination, name));
    }
    return;
  }
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination);
}

function isLockError(error) {
  return ['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY', 'EEXIST'].includes(error?.code);
}

function isInstalledPluginRoot(pluginRoot) {
  if (process.env.AGY_CONTEXT_ALLOW_SELF_UPDATE === '1') return true;
  const target = resolve(pluginRoot);
  const root = resolve(homedir(), '.gemini', 'config', 'plugins');
  return target === join(root, UPDATE_REPO) && relative(root, target) === UPDATE_REPO;
}

function validateBundle(pluginDir, expectedVersion) {
  const manifestPath = join(pluginDir, 'plugin.json');
  if (!existsSync(manifestPath)) throw new Error('Update bundle is missing plugin.json');
  let manifest;
  try {
    manifest = JSON.parse(stripBom(readFileSync(manifestPath, 'utf8')));
  } catch (error) {
    throw new Error(`Update bundle has invalid plugin.json: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (manifest?.name !== UPDATE_REPO) {
    throw new Error(`Update bundle has unexpected plugin name "${String(manifest?.name || '')}"`);
  }
  const parsed = parseSemver(manifest?.version);
  if (!parsed) throw new Error(`Update bundle has invalid version "${String(manifest?.version || '')}"`);
  if (expectedVersion && parsed.normalized !== parseSemver(expectedVersion)?.normalized) {
    throw new Error(`Update bundle version ${parsed.normalized} does not match release ${expectedVersion}`);
  }
  for (const required of ['sidecars/context_panel/main.mjs', 'sidecars/context_panel/sidecar.json']) {
    const file = join(pluginDir, ...required.split('/'));
    if (!existsSync(file) || !statSync(file).isFile()) {
      throw new Error(`Update bundle is missing ${required}`);
    }
  }
  return { manifest, version: parsed.normalized };
}

function findBundleRoot(extractDir) {
  if (existsSync(join(extractDir, 'plugin.json'))) return extractDir;
  const nested = join(extractDir, UPDATE_REPO);
  if (existsSync(join(nested, 'plugin.json'))) return nested;
  const children = readdirSync(extractDir).filter(name => !name.startsWith('.') && name !== '__MACOSX');
  if (children.length === 1) {
    const candidate = join(extractDir, children[0]);
    if (existsSync(join(candidate, 'plugin.json'))) return candidate;
  }
  throw new Error('Update bundle does not contain plugin.json');
}

function readInstalledVersion(pluginDir) {
  try {
    const manifest = JSON.parse(stripBom(readFileSync(join(pluginDir, 'plugin.json'), 'utf8')));
    return typeof manifest?.version === 'string' ? manifest.version.trim() : '';
  } catch {
    return '';
  }
}

function replaceTreeInPlace(source, destination) {
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(destination, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Refusing to install symlink: ${entry.name}`);
    if (entry.isDirectory()) {
      replaceTreeInPlace(from, to);
    } else if (entry.isFile()) {
      mkdirSync(dirname(to), { recursive: true });
      const temp = `${to}.update-${process.pid}-${randomBytes(3).toString('hex')}`;
      copyFileSync(from, temp);
      try {
        renameSync(temp, to);
      } catch (error) {
        try { rmSync(temp, { force: true }); } catch { /* ignore */ }
        throw error;
      }
    }
  }
}

export function installBundle(stageDir, targetDir) {
  if (!isInstalledPluginRoot(targetDir)) {
    throw new Error('Self-update is only available in the installed Antigravity plugin directory');
  }
  const parent = dirname(targetDir);
  const stamp = `${Date.now()}-${randomBytes(4).toString('hex')}`;
  const stageSibling = join(parent, `.${UPDATE_REPO}.stage-${stamp}`);
  const backupSibling = join(parent, `.${UPDATE_REPO}.bak-${stamp}`);
  const previousVersion = readInstalledVersion(targetDir) || 'unknown';
  const dataBackup = join(resolveDataDir(), 'updates', `backup-${previousVersion}-${stamp}`);

  copyTree(targetDir, dataBackup);
  copyTree(stageDir, stageSibling);

  let inPlace = false;
  let success = false;
  try {
    try {
      renameSync(targetDir, backupSibling);
    } catch (error) {
      if (!isLockError(error)) throw error;
      inPlace = true;
    }

    if (inPlace) {
      try {
        replaceTreeInPlace(stageSibling, targetDir);
      } catch (error) {
        try { replaceTreeInPlace(dataBackup, targetDir); } catch { /* keep original error */ }
        throw error;
      }
    } else {
      try {
        renameSync(stageSibling, targetDir);
      } catch (error) {
        try { renameSync(backupSibling, targetDir); } catch { /* keep original error */ }
        throw error;
      }
    }

    validateBundle(targetDir, readInstalledVersion(stageDir));
    success = true;
    return { backupDir: dataBackup, previousVersion };
  } finally {
    try { rmSync(stageSibling, { recursive: true, force: true }); } catch { /* ignore */ }
    if (success && !inPlace) {
      try { rmSync(backupSibling, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}

export function normalizeRelease(release, currentVersion) {
  const tagName = String(release?.tag_name || release?.tagName || '').trim();
  const version = parseSemver(tagName)?.normalized || parseSemver(release?.version)?.normalized || '';
  if (!version || !tagName) return null;
  const assets = Array.isArray(release?.assets) ? release.assets : null;
  const expectedZip = `${UPDATE_REPO}-${version}.zip`;
  const zipAsset = assets
    ? assets.find(asset => String(asset?.name || '').toLowerCase() === expectedZip.toLowerCase())
      || assets.find(asset => /^agy-context-[0-9A-Za-z.-]+\.zip$/i.test(String(asset?.name || '')))
    : null;
  const sumsAsset = assets
    ? assets.find(asset => String(asset?.name || '') === 'SHA256SUMS.txt')
    : null;
  const assetName = String(zipAsset?.name || expectedZip);
  const assetUrl = String(zipAsset?.browser_download_url || `${RELEASES_DOWNLOAD}/${encodeURIComponent(tagName)}/${encodeURIComponent(assetName)}`);
  const checksumsUrl = String(sumsAsset?.browser_download_url || `${RELEASES_DOWNLOAD}/${encodeURIComponent(tagName)}/SHA256SUMS.txt`);
  const installable = assets ? Boolean(zipAsset && sumsAsset) : true;
  const comparison = compareSemver(version, currentVersion);
  const status = comparison > 0 ? 'update_available' : comparison < 0 ? 'ahead' : 'up_to_date';
  return {
    tagName,
    latestVersion: version,
    releaseUrl: String(release?.html_url || `${RELEASES_TAG}/${encodeURIComponent(tagName)}`),
    assetName,
    assetUrl,
    checksumsUrl,
    installable,
    status,
    updateAvailable: comparison > 0,
  };
}

function reconcileCachedRelease(last, currentVersion) {
  if (!last || typeof last !== 'object') return null;
  const latest = parseSemver(last.latestVersion)?.normalized || '';
  const current = parseSemver(currentVersion)?.normalized || '';
  if (!latest || !current || last.status === 'error') {
    return { ...last, currentVersion: current || currentVersion };
  }
  const cmp = compareSemver(latest, current);
  const status = cmp > 0 ? 'update_available' : cmp < 0 ? 'ahead' : 'up_to_date';
  return {
    ...last,
    currentVersion: current,
    latestVersion: latest,
    status,
    updateAvailable: cmp > 0,
  };
}

async function fetchLatestRelease({ currentVersion, etag, explicitProxy }) {
  const headers = {
    'User-Agent': `agy-context/${currentVersion}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (etag) headers['If-None-Match'] = etag;
  try {
    const response = await httpGet(API_LATEST, {
      headers,
      maxBytes: MAX_METADATA_BYTES,
      explicitProxy,
    });
    if (response.statusCode === 304) {
      return { notModified: true, etag: String(response.headers.etag || etag || '') };
    }
    if (response.statusCode >= 200 && response.statusCode < 300) {
      const release = JSON.parse(response.body.toString('utf8'));
      const normalized = normalizeRelease(release, currentVersion);
      if (!normalized) throw new Error('GitHub Release has no valid version tag');
      return { ...normalized, etag: String(response.headers.etag || '') };
    }
  } catch {
    // Fall through to the public release-page redirect. It works when the API is
    // rate-limited or blocked but github.com itself is reachable.
  }

  const page = await httpGet(RELEASES_LATEST, {
    headers: { 'User-Agent': `agy-context/${currentVersion}`, Accept: 'text/html' },
    maxBytes: MAX_METADATA_BYTES,
    explicitProxy,
    followRedirects: false,
  });
  const location = String(page.headers.location || '');
  const tagMatch = location.match(/\/releases\/tag\/([^/?#]+)/i);
  const bodyMatch = page.body.toString('utf8').match(/\/releases\/tag\/(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/i);
  const tagName = decodeURIComponent(tagMatch?.[1] || bodyMatch?.[1] || '');
  const normalized = normalizeRelease({ tag_name: tagName }, currentVersion);
  if (!normalized) throw new Error('Unable to resolve the latest GitHub Release');
  return { ...normalized, etag: '' };
}

function persistLastCheck(info) {
  try {
    savePrefs({
      lastUpdateCheck: {
        checkedAt: info.checkedAt,
        status: info.status,
        currentVersion: info.currentVersion,
        latestVersion: info.latestVersion || '',
        tagName: info.tagName || '',
        updateAvailable: info.updateAvailable === true,
        installable: info.installable === true,
        releaseUrl: info.releaseUrl || '',
        assetName: info.assetName || '',
        assetUrl: info.assetUrl || '',
        checksumsUrl: info.checksumsUrl || '',
        etag: info.etag || '',
        error: info.error || '',
      },
    });
  } catch {
    // Update checks must never break the dashboard.
  }
}

export function createUpdater({ currentVersion, pluginRoot = PLUGIN_ROOT } = {}) {
  const version = parseSemver(currentVersion)?.normalized || String(currentVersion || '0.0.0');
  let inFlightCheck = null;

  function getStatus() {
    const prefs = loadPrefs();
    const last = reconcileCachedRelease(prefs.lastUpdateCheck, version);
    const checkedAt = Number(last?.checkedAt) || 0;
    return {
      ...(last || { status: 'unknown' }),
      currentVersion: version,
      autoCheckUpdates: prefs.autoCheckUpdates !== false,
      updateProxy: prefs.updateProxy || '',
      checkedAt,
      stale: !checkedAt || Date.now() - checkedAt >= CHECK_INTERVAL_MS,
    };
  }

  async function _runCheck(force) {
    const prefs = loadPrefs();
    const last = reconcileCachedRelease(prefs.lastUpdateCheck, version);
    const now = Date.now();
    if (!force && last?.checkedAt && now - last.checkedAt < CHECK_INTERVAL_MS) {
      const current = getStatus();
      if (current.checkedAt && current.status && current.status !== 'error') {
        return { ...current, throttled: true };
      }
    }

    let result;
    try {
      const release = await fetchLatestRelease({
        currentVersion: version,
        etag: last?.etag || '',
        explicitProxy: prefs.updateProxy || '',
      });
      if (release.notModified) {
        const reconciled = reconcileCachedRelease(last || {}, version) || {};
        result = {
          ...reconciled,
          currentVersion: version,
          checkedAt: now,
          status: reconciled.status || 'up_to_date',
          updateAvailable: reconciled.updateAvailable === true,
          installable: reconciled.installable === true,
          etag: release.etag || reconciled.etag || '',
          error: '',
        };
      } else {
        result = {
          ...release,
          currentVersion: version,
          checkedAt: now,
          error: '',
        };
      }
    } catch (error) {
      result = {
        currentVersion: version,
        checkedAt: now,
        status: 'error',
        updateAvailable: false,
        installable: false,
        latestVersion: '',
        tagName: '',
        releaseUrl: '',
        assetName: '',
        assetUrl: '',
        checksumsUrl: '',
        etag: '',
        error: error instanceof Error ? error.message : String(error),
      };
    }
    persistLastCheck(result);
    return {
      ...result,
      autoCheckUpdates: prefs.autoCheckUpdates !== false,
      updateProxy: prefs.updateProxy || '',
    };
  }

  async function checkForUpdate({ force = false } = {}) {
    if (!force && inFlightCheck) return inFlightCheck;
    const promise = _runCheck(Boolean(force)).finally(() => {
      if (inFlightCheck === promise) inFlightCheck = null;
    });
    inFlightCheck = promise;
    return promise;
  }

  async function applyUpdate() {
    if (!isInstalledPluginRoot(pluginRoot)) {
      throw new Error('Self-update is only available in the installed Antigravity plugin directory');
    }
    const info = await checkForUpdate({ force: true });
    if (!info.updateAvailable) throw new Error(info.error || 'Already up to date');
    if (!info.installable) throw new Error('The latest Release does not provide an installable zip and SHA256SUMS.txt');
    const prefs = loadPrefs();

    const [archive, checksums] = await Promise.all([
      httpGet(info.assetUrl, {
        headers: { 'User-Agent': `agy-context/${version}`, Accept: 'application/octet-stream' },
        maxBytes: MAX_ARCHIVE_BYTES,
        explicitProxy: prefs.updateProxy || '',
      }),
      httpGet(info.checksumsUrl, {
        headers: { 'User-Agent': `agy-context/${version}`, Accept: 'text/plain' },
        maxBytes: MAX_CHECKSUMS_BYTES,
        explicitProxy: prefs.updateProxy || '',
      }),
    ]);
    if (archive.statusCode < 200 || archive.statusCode >= 300) {
      throw new Error(`Failed to download update archive (HTTP ${archive.statusCode})`);
    }
    if (checksums.statusCode < 200 || checksums.statusCode >= 300) {
      throw new Error(`Failed to download SHA256SUMS.txt (HTTP ${checksums.statusCode})`);
    }
    const expected = parseChecksums(checksums.body.toString('utf8')).get(info.assetName);
    if (!expected) throw new Error(`SHA256SUMS.txt has no entry for ${info.assetName}`);
    if (sha256(archive.body) !== expected) {
      throw new Error(`SHA-256 checksum mismatch for ${info.assetName}`);
    }

    const workspace = join(resolveDataDir(), 'updates', `apply-${Date.now()}-${randomBytes(4).toString('hex')}`);
    const extractDir = join(workspace, 'extract');
    mkdirSync(extractDir, { recursive: true });
    try {
      extractZip(archive.body, extractDir);
      const bundleRoot = findBundleRoot(extractDir);
      const bundle = validateBundle(bundleRoot, info.latestVersion);
      const installed = installBundle(bundleRoot, pluginRoot);
      return {
        ok: true,
        previousVersion: installed.previousVersion,
        installedVersion: bundle.version,
        requiresReload: true,
        backupDir: installed.backupDir,
        message: `Updated agy-context from v${installed.previousVersion} to v${bundle.version}`,
      };
    } finally {
      try { rmSync(workspace, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }

  return { getStatus, checkForUpdate, applyUpdate, currentVersion: version, pluginRoot };
}
