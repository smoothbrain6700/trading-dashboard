// Save sleeve settings from any browser (e.g. an iPhone on the Pages site) through the GitHub contents API.
// The user pastes a fine-grained GitHub access key limited to the dashboard repo (Contents: read & write) once;
// it lives only in this browser's localStorage, is sent only to api.github.com, and is never logged or committed.
// The committed file ({schema_version: 1, overrides: {path: value}}) is pulled, validated and applied on the box
// by scripts/run_daily.sh before each run; anything invalid is rejected there and the last good settings stay.
export const CREDS_KEY = 'paperbot:gh-settings:v1';
export const API = 'https://api.github.com';

export function loadCreds(storage = globalThis.localStorage) {
  try {
    const c = JSON.parse(storage.getItem(CREDS_KEY) || 'null');
    return c && typeof c.key === 'string' && c.key ? c : null;
  } catch { return null; }
}
export function saveCreds(key, storage = globalThis.localStorage) {
  const k = String(key || '').trim();
  if (!/^github_pat_[A-Za-z0-9_]{20,}$/.test(k)) throw new GhError('format', 'That does not look like a fine-grained GitHub access key (it starts with github_pat_).');
  storage.setItem(CREDS_KEY, JSON.stringify({ key: k, saved: new Date().toISOString() }));
}
export function clearCreds(storage = globalThis.localStorage) { try { storage.removeItem(CREDS_KEY); } catch { /* ignore */ } }

export class GhError extends Error {
  constructor(kind, message, status = null) { super(message); this.kind = kind; this.status = status; }
}

const b64encode = (s) => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};
const b64decode = (s) => new TextDecoder().decode(Uint8Array.from(atob(String(s).replace(/\s/g, '')), (c) => c.charCodeAt(0)));

function url(repo, path) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new GhError('config', 'Dashboard repo is not configured.');
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(path || '')) throw new GhError('config', 'Settings file path is not valid.');
  return `${API}/repos/${repo}/contents/${path}`;
}
function headers(key) {
  return { Authorization: `Bearer ${key}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
}
function fail(status, what) {
  if (status === 401) return new GhError('auth', 'GitHub rejected the access key (expired or revoked?).', status);
  if (status === 403) return new GhError('auth', 'The access key cannot write to the dashboard repo (needs Contents: read & write).', status);
  if (status === 404) return new GhError('not_found', 'Repo not found with this access key (is it limited to the dashboard repo?).', status);
  if (status === 409 || status === 422) return new GhError('conflict', 'Someone saved settings in the meantime. Reload and try again.', status);
  return new GhError('http', `GitHub ${what} failed (HTTP ${status}).`, status);
}

// -> {sha: string|null, overrides: {}}; a missing file is not an error (nothing saved yet)
export async function readRemote({ fetchFn = globalThis.fetch, key, repo, branch, path }) {
  const res = await fetchFn(`${url(repo, path)}?ref=${encodeURIComponent(branch)}`, { headers: headers(key), cache: 'no-store' });
  if (res.status === 404) {
    // 404 is also what GitHub returns for a repo the key cannot see; check the repo itself
    const r2 = await fetchFn(`${API}/repos/${repo}`, { headers: headers(key), cache: 'no-store' });
    if (!r2.ok) throw fail(r2.status, 'read');
    return { sha: null, overrides: {} };
  }
  if (!res.ok) throw fail(res.status, 'read');
  const body = await res.json();
  let doc;
  try { doc = JSON.parse(b64decode(body.content || '')); } catch { doc = null; }
  const overrides = doc && doc.schema_version === 1 && doc.overrides && typeof doc.overrides === 'object' && !Array.isArray(doc.overrides) ? doc.overrides : {};
  return { sha: body.sha || null, overrides };
}

export function buildDoc(overrides, now = new Date()) {
  const sorted = Object.fromEntries(Object.keys(overrides).sort().map((k) => [k, overrides[k]]));
  return { schema_version: 1, source: 'dashboard', updated_at: now.toISOString(), overrides: sorted };
}

// PUT the whole overrides map. `sha` = the blob sha read just before (null when the file does not exist yet).
export async function saveRemote({ fetchFn = globalThis.fetch, key, repo, branch, path, overrides, sha, message, now }) {
  const body = { message: message || 'settings: update sleeve settings from the dashboard', branch,
    content: b64encode(JSON.stringify(buildDoc(overrides, now), null, 2) + '\n') };
  if (sha) body.sha = sha;
  const res = await fetchFn(url(repo, path), { method: 'PUT', headers: { ...headers(key), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw fail(res.status, 'save');
  const out = await res.json();
  return { sha: out.content && out.content.sha, commit: out.commit && out.commit.sha };
}
