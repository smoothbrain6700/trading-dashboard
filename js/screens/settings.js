// Sleeve settings. Three ways in, same rules (papertrade/settings.py is the source of truth):
//  1. Opened from the box's settings server (scripts/settings_server.sh): edits go to ./api/settings.
//  2. Anywhere else (GitHub Pages on a phone): edits are committed to the dashboard repo through the GitHub API
//     with a fine-grained access key kept in this browser's localStorage; the box applies them at the next run.
//  3. Without either: read-only view of the values in data.json.
import { CONFIG } from '../config.js';
import { el, clear } from '../ui/el.js';
import { banner } from '../ui/banner.js';
import * as gh from '../settings/github.js';
import { checkValue, validateAll } from '../settings/validate.js';

const GROUPS = ['General', 'Earnings drift', 'Sector rotation', 'Crypto trend'];
const APPLIES = 'Applies at the next scheduled run (about 1:30 PM PT, weekdays).';
const st = { mode: null, loading: false, snap: null, edits: {}, resets: new Set(), errors: {}, msg: null, remote: null, showKey: false };
let rerenderFn = () => {};

const sessionKey = 'paperbot:settings-key';
function localKey() {
  const m = /[?&]token=([0-9a-f]{64})/.exec(location.hash || '');
  if (m) {
    try { sessionStorage.setItem(sessionKey, m[1]); } catch { /* ignore */ }
    history.replaceState(null, '', location.pathname + location.search + '#settings'); // keep it out of the address bar
  }
  try { return sessionStorage.getItem(sessionKey) || ''; } catch { return ''; }
}

async function tryLocal() {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const res = await fetch(CONFIG.settingsApiUrl, { headers: { 'X-Settings-Token': localKey() }, cache: 'no-store', signal: ctl.signal });
    if (res.status === 401) return { mode: 'local-key' };
    if (!res.ok || !(res.headers.get('content-type') || '').includes('application/json')) return null;
    return { mode: 'local', snap: await res.json() };
  } catch { return null; } finally { clearTimeout(timer); }
}

function snapFromData(d) {
  const s = d.settings;
  if (s && s.schema && s.values) return { ...s, overridden: s.overridden || [], overrides: s.overrides || {} };
  const values = {};
  for (const sl of d.sleeves || []) Object.assign(values, (sl.settings && sl.settings.values) || {});
  return { values, defaults: {}, schema: null, overridden: [], overrides: {}, remote: { enabled: false } };
}

async function loadAll(d) {
  st.loading = true; st.msg = null; st.edits = {}; st.resets = new Set(); st.errors = {};
  rerenderFn();
  const local = await tryLocal();
  if (local && local.mode === 'local') { st.mode = 'local'; st.snap = local.snap; }
  else if (local && local.mode === 'local-key') { st.mode = 'local-key'; st.snap = snapFromData(d); }
  else {
    st.snap = snapFromData(d);
    const remote = st.snap.remote || {};
    const creds = gh.loadCreds();
    st.mode = remote.enabled && st.snap.schema ? (creds ? 'github' : 'github-setup') : 'readonly';
    if (st.mode === 'github') {
      try {
        const r = await gh.readRemote({ key: creds.key, repo: remote.repo, branch: remote.branch, path: remote.file });
        st.remote = r;
        // a saved-but-not-yet-applied file is the newest intent: show it
        if (r.sha) st.snap = withOverrides(st.snap, r.overrides);
      } catch (e) {
        st.msg = { tone: 'err', text: e.message || 'Could not reach GitHub.' };
        if (e.kind === 'auth' || e.kind === 'not_found') st.mode = 'github-setup';
      }
    }
  }
  st.loading = false;
  rerenderFn();
}

function withOverrides(snap, overrides) {
  const values = { ...snap.defaults };
  for (const [p, v] of Object.entries(overrides)) if (p in snap.schema) values[p] = v;
  return { ...snap, values, overridden: Object.keys(overrides).filter((p) => p in snap.schema), overrides: { ...overrides } };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const current = (p) => (p in st.edits ? st.edits[p] : st.resets.has(p) ? st.snap.defaults[p] : st.snap.values[p]);
const editable = () => st.mode === 'local' || st.mode === 'github';

function parseInput(s, raw) {
  if (s.type === 'float' || s.type === 'int') {
    if (raw === '' && s.nullable) return null;
    const n = Number(raw);
    return raw === '' || Number.isNaN(n) ? raw : n;
  }
  if (s.type === 'tickers') return raw.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
  if (s.type === 'enum') { const n = Number(raw); return s.enum.includes(n) ? n : raw; }
  return raw;
}

function setValue(p, v) {
  const s = st.snap.schema[p];
  st.resets.delete(p);
  if (same(v, st.snap.values[p])) delete st.edits[p]; else st.edits[p] = v;
  const err = checkValue(s, v);
  if (err) st.errors[p] = err; else delete st.errors[p];
  st.msg = null;
}

function control(p, s) {
  const v = current(p);
  const id = 'f-' + p.replace(/[^a-z0-9]/gi, '-');
  const dis = !editable() || s.editable === false;
  const on = (fn) => (e) => { setValue(p, fn(e)); rerenderFn(); };
  switch (s.type) {
    case 'bool':
      return el('label', { class: 'switch' }, el('input', { id, type: 'checkbox', checked: v === true, disabled: dis, onchange: on((e) => e.target.checked) }), el('span', null, v ? 'On' : 'Off'));
    case 'fixed':
      return el('span', { class: 'muted' }, `${v === false ? 'Off' : String(v)} (fixed)`);
    case 'enum':
      return el('select', { id, disabled: dis, onchange: on((e) => parseInput(s, e.target.value)) },
        s.enum.map((x) => el('option', { value: String(x), selected: x === v }, String(x))));
    case 'subset':
      return el('div', { class: 'chips', role: 'group', 'aria-label': s.label }, s.choices.map((c) => {
        const sel = Array.isArray(v) && v.includes(c);
        return el('button', { type: 'button', class: 'chip', 'aria-pressed': String(sel), disabled: dis,
          onclick: () => { const cur = Array.isArray(current(p)) ? [...current(p)] : []; setValue(p, sel ? cur.filter((x) => x !== c) : s.choices.filter((x) => cur.includes(x) || x === c)); rerenderFn(); } }, c);
      }));
    case 'lookbacks':
      return el('div', { class: 'triple' }, [0, 1, 2].map((i) => el('input', { type: 'number', inputmode: 'numeric', min: s.min, max: s.max, step: 1,
        value: Array.isArray(v) ? String(v[i]) : '', 'aria-label': `${s.label} ${i + 1}`, disabled: dis,
        onchange: (e) => { const cur = Array.isArray(current(p)) ? [...current(p)] : [0, 0, 0]; cur[i] = Number(e.target.value); setValue(p, cur); rerenderFn(); } })));
    case 'tickers':
      return el('textarea', { id, rows: 5, disabled: dis, spellcheck: 'false', autocapitalize: 'characters',
        onchange: on((e) => parseInput(s, e.target.value)) }, Array.isArray(v) ? v.join(', ') : '');
    default:
      return el('input', { id, type: 'number', inputmode: 'decimal', min: s.min, max: s.max, step: s.step || 'any', disabled: dis,
        placeholder: s.nullable ? 'none' : '', value: v === null || v === undefined ? '' : String(v), onchange: on((e) => parseInput(s, e.target.value)) });
  }
}

function field(p, s) {
  const over = (st.snap.overridden || []).includes(p) && !st.resets.has(p);
  const changed = p in st.edits || st.resets.has(p);
  const err = st.errors[p];
  return el('div', { class: 'field' + (err ? ' bad' : '') },
    el('div', { class: 'row' },
      el('label', { for: 'f-' + p.replace(/[^a-z0-9]/gi, '-') }, s.label,
        over ? el('span', { class: 'mod-dot', title: 'Modified from default', 'aria-label': 'modified from default' }) : null,
        changed ? el('span', { class: 'tag' }, 'unsaved') : null),
      editable() && over && s.editable !== false
        ? el('button', { type: 'button', class: 'link-btn', onclick: () => { delete st.edits[p]; st.resets.add(p); delete st.errors[p]; rerenderFn(); } }, 'Reset to default') : null),
    control(p, s),
    s.help ? el('p', { class: 'reason' }, s.help) : null,
    err ? el('p', { class: 'neg reason', role: 'alert' }, err) : null);
}

function readonlyList() {
  const rows = Object.entries(st.snap.values || {});
  if (!rows.length) return el('p', { class: 'muted' }, 'No sleeve settings in this data yet.');
  return el('ul', { class: 'list' }, rows.map(([p, v]) => el('li', { class: 'item' },
    el('div', { class: 'row' }, el('span', null, p.replace(/^sleeves\./, '')), el('span', { class: 'muted' }, Array.isArray(v) && v.length > 8 ? `${v.length} items` : JSON.stringify(v))))));
}

async function save() {
  const schema = st.snap.schema;
  const changed = Object.keys(st.edits);
  const values = { ...st.snap.values };
  for (const p of st.resets) values[p] = st.snap.defaults[p];
  Object.assign(values, st.edits);
  const errs = validateAll(schema, values, changed);
  if (errs.length) { st.errors = Object.fromEntries(errs.map((e) => [e.path, e.message])); st.msg = { tone: 'err', text: 'Fix the highlighted fields.' }; rerenderFn(); return; }
  st.msg = { tone: 'warn', text: 'Saving…' }; rerenderFn();
  try {
    if (st.mode === 'local') {
      const res = await fetch(CONFIG.settingsApiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Settings-Token': localKey() },
        body: JSON.stringify({ base_version: st.snap.version, changes: st.edits, reset: [...st.resets] }) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 422) { st.errors = Object.fromEntries((body.errors || []).map((e) => [e.path, e.message])); st.msg = { tone: 'err', text: 'The server rejected some values.' }; }
      else if (res.status === 409) st.msg = { tone: 'err', text: 'Settings changed somewhere else. Reload to see them.' };
      else if (!res.ok) st.msg = { tone: 'err', text: body.error || `Save failed (HTTP ${res.status}).` };
      else { await loadAll(window.__data); st.msg = { tone: 'ok', text: `Saved. ${APPLIES}` }; }
    } else {
      const remote = st.snap.remote, creds = gh.loadCreds();
      const fresh = await gh.readRemote({ key: creds.key, repo: remote.repo, branch: remote.branch, path: remote.file });
      if (st.remote && fresh.sha !== st.remote.sha) throw new gh.GhError('conflict', 'Settings were saved from somewhere else. Reload and try again.');
      const base = fresh.sha ? { ...fresh.overrides } : { ...(st.snap.overrides || {}) };
      for (const p of st.resets) delete base[p];
      for (const [p, v] of Object.entries(st.edits)) { if (same(v, st.snap.defaults[p])) delete base[p]; else base[p] = v; }
      const r = await gh.saveRemote({ key: creds.key, repo: remote.repo, branch: remote.branch, path: remote.file, overrides: base, sha: fresh.sha,
        message: `settings: ${[...changed, ...st.resets].join(', ').slice(0, 200)}` });
      st.remote = { sha: r.sha, overrides: base };
      st.snap = withOverrides(st.snap, base);
      st.edits = {}; st.resets = new Set(); st.errors = {};
      st.msg = { tone: 'ok', text: `Saved to GitHub. The box checks it before the next run; invalid values are rejected and the last good settings stay. ${APPLIES}` };
    }
  } catch (e) {
    st.msg = { tone: 'err', text: e && e.message ? e.message : 'Save failed.' };
  }
  rerenderFn();
}

function keySetup() {
  const input = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'github_pat_…', 'aria-label': 'GitHub access key' });
  return el('section', { class: 'card' },
    el('h3', null, 'Edit from this device'),
    el('p', { class: 'reason' }, 'Create a fine-grained GitHub access key limited to the ', el('b', null, (st.snap.remote && st.snap.remote.repo) || 'dashboard'),
      ' repo with Contents: read and write, then paste it here. It stays in this browser only and is sent only to api.github.com.'),
    input,
    el('div', { class: 'row', style: { marginTop: '8px' } },
      el('button', { type: 'button', class: 'btn', onclick: () => { try { gh.saveCreds(input.value); input.value = ''; loadAll(window.__data); } catch (e) { st.msg = { tone: 'err', text: e.message }; rerenderFn(); } } }, 'Save key on this device')));
}

function localKeySetup() {
  const input = el('input', { type: 'password', autocomplete: 'off', placeholder: 'access key from state/.settings_token', 'aria-label': 'Settings server access key' });
  return el('section', { class: 'card' }, el('h3', null, 'Settings server'),
    el('p', { class: 'reason' }, 'Paste the access key from state/.settings_token on the box (kept for this tab only).'), input,
    el('button', { type: 'button', class: 'btn', onclick: () => { try { sessionStorage.setItem(sessionKey, input.value.trim()); } catch { /* ignore */ } loadAll(window.__data); } }, 'Continue'));
}

export function render(d, rerender) {
  rerenderFn = rerender;
  window.__data = d;
  if (st.mode === null && !st.loading) { loadAll(d); }
  if (st.loading || !st.snap) return el('p', { class: 'muted pad' }, 'Loading settings…');
  const root = el('div', null);
  const where = st.mode === 'local' ? 'Editing on the box (settings server).'
    : st.mode === 'github' ? `Editing through GitHub (${(st.snap.remote || {}).repo || 'dashboard repo'}).` : '';
  if (st.mode === 'readonly') root.append(banner('Read-only. Editing is available from the box\u2019s settings server (scripts/settings_server.sh) or after GitHub editing is set up.', 'warn'));
  if (st.mode === 'github-setup') root.append(banner('Read-only on this device until a GitHub access key is added below.', 'warn'));
  if (st.snap.overlay_problem) root.append(banner(`Saved settings file is invalid and ignored (${st.snap.overlay_problem}); the defaults below are in effect.`, 'err'));
  if (st.msg) root.append(banner(st.msg.text, st.msg.tone === 'ok' ? 'ok' : st.msg.tone));
  root.append(el('section', { class: 'card' },
    el('div', { class: 'row' }, el('h3', null, 'Sleeve settings'), el('span', { class: 'muted' }, where || '')),
    el('p', { class: 'reason' }, APPLIES, ' Stop and max-hold changes apply to new positions only; open positions keep the values they were opened with.'),
    st.snap.next_run ? el('p', { class: 'reason' }, `Next run: ${st.snap.next_run}`) : null));
  if (st.mode === 'github-setup') root.append(keySetup());
  if (st.mode === 'local-key') root.append(localKeySetup());
  if (!st.snap.schema) { root.append(el('section', { class: 'card' }, readonlyList())); return root; }
  const byGroup = {};
  for (const [p, s] of Object.entries(st.snap.schema)) (byGroup[s.group] = byGroup[s.group] || []).push([p, s]);
  for (const g of [...GROUPS, ...Object.keys(byGroup).filter((x) => !GROUPS.includes(x))]) {
    if (!byGroup[g]) continue;
    root.append(el('section', { class: 'card settings-group', 'aria-label': g }, el('h3', null, g), byGroup[g].map(([p, s]) => field(p, s))));
  }
  const dirty = Object.keys(st.edits).length + st.resets.size;
  if (editable()) {
    root.append(el('div', { class: 'savebar' },
      el('span', { class: 'muted' }, dirty ? `${dirty} unsaved change${dirty > 1 ? 's' : ''}` : 'No changes'),
      el('button', { type: 'button', class: 'btn', disabled: !dirty, onclick: () => { st.edits = {}; st.resets = new Set(); st.errors = {}; rerenderFn(); } }, 'Discard'),
      el('button', { type: 'button', class: 'btn primary', disabled: !dirty || Object.keys(st.errors).length > 0, onclick: save }, 'Save')));
  }
  if (st.mode === 'github') {
    root.append(el('p', { class: 'reason pad' }, el('button', { type: 'button', class: 'link-btn', onclick: () => { gh.clearCreds(); loadAll(d); } }, 'Forget the GitHub key on this device')));
  }
  return root;
}

export function _state() { return st; } // tests
