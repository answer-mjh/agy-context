import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const MAX_WALK_DEPTH = 10;
const MAX_CACHE_ENTRIES = 64;

const EMPTY_RESULT = Object.freeze({
  available: false,
  branch: '',
  detached: false,
  repoRoot: '',
});

const branchCache = new Map();

function setCache(key, value, ts) {
  if (!branchCache.has(key) && branchCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = branchCache.keys().next().value;
    if (oldestKey !== undefined) branchCache.delete(oldestKey);
  }
  branchCache.set(key, { value, ts });
}

function parseHeadContent(raw, repoRoot) {
  if (typeof raw !== 'string') return { ...EMPTY_RESULT };
  const firstLine = (raw.split(/\r?\n/)[0] || '').trim();
  if (!firstLine) return { ...EMPTY_RESULT };

  if (firstLine.startsWith('ref: refs/heads/')) {
    const branch = firstLine.slice('ref: refs/heads/'.length).trim();
    if (!branch) return { ...EMPTY_RESULT };
    return {
      available: true,
      branch,
      detached: false,
      repoRoot,
    };
  }

  if (firstLine.startsWith('ref: ')) {
    const refPath = firstLine.slice('ref: '.length).trim();
    if (!refPath) return { ...EMPTY_RESULT };
    const shortName = refPath
      .replace(/^refs\/tags\//, '')
      .replace(/^refs\/remotes\//, '')
      .replace(/^refs\/[^/]+\//, '');
    return {
      available: true,
      branch: shortName || refPath,
      detached: true,
      repoRoot,
    };
  }

  if (/^[0-9a-f]{7,40}$/i.test(firstLine)) {
    return {
      available: true,
      branch: firstLine.slice(0, 7).toLowerCase(),
      detached: true,
      repoRoot,
    };
  }

  return { ...EMPTY_RESULT };
}

function resolveGitDirFromEntry(dir, gitEntry) {
  let st;
  try {
    st = statSync(gitEntry);
  } catch {
    return null;
  }

  if (st.isDirectory()) {
    return gitEntry;
  }

  if (st.isFile()) {
    try {
      const content = readFileSync(gitEntry, 'utf8');
      const firstLine = (content.split(/\r?\n/)[0] || '').trim();
      const match = /^gitdir:\s*(.+)$/i.exec(firstLine);
      if (!match || !match[1]) return null;
      return resolve(dir, match[1].trim());
    } catch {
      return null;
    }
  }

  return null;
}

function computeGitBranch(startPath) {
  let currentDir = startPath;
  try {
    const st = statSync(currentDir);
    if (!st.isDirectory()) {
      currentDir = dirname(currentDir);
    }
  } catch {
    return { ...EMPTY_RESULT };
  }

  for (let depth = 0; depth <= MAX_WALK_DEPTH; depth++) {
    const gitEntry = join(currentDir, '.git');
    if (existsSync(gitEntry)) {
      const gitDir = resolveGitDirFromEntry(currentDir, gitEntry);
      if (gitDir) {
        const headPath = join(gitDir, 'HEAD');
        try {
          if (existsSync(headPath)) {
            const headContent = readFileSync(headPath, 'utf8');
            return parseHeadContent(headContent, currentDir);
          }
        } catch {
          return { ...EMPTY_RESULT };
        }
      }
      return { ...EMPTY_RESULT };
    }

    const parent = dirname(currentDir);
    if (!parent || parent === currentDir) break;
    currentDir = parent;
  }

  return { ...EMPTY_RESULT };
}

export function resolveGitBranch(workspacePath, { ttlMs = 5000, nowMs = Date.now(), force = false } = {}) {
  if (typeof workspacePath !== 'string' || !workspacePath.trim()) {
    return { ...EMPTY_RESULT };
  }

  const normalized = resolve(workspacePath.trim());
  const effectiveTtl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) >= 0 ? Number(ttlMs) : 5000;

  if (!force) {
    const cached = branchCache.get(normalized);
    if (cached && nowMs - cached.ts < effectiveTtl) {
      return { ...cached.value };
    }
  }

  if (!existsSync(normalized)) {
    const empty = { ...EMPTY_RESULT };
    setCache(normalized, empty, nowMs);
    return { ...empty };
  }

  const result = computeGitBranch(normalized);
  setCache(normalized, result, nowMs);
  return { ...result };
}

export function clearGitBranchCache() {
  branchCache.clear();
}