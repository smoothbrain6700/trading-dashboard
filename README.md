# Paper Bot dashboard

Static site (vanilla HTML/CSS/ES modules, no build step) showing what the paper-trading bot did and why.
Served by GitHub Pages from `main` at the repo root, under `/trading-dashboard/`. All paths are relative.

- `data.json` is written by `/workspace/trading` (`run.py`, via `papertrade/export`) and pushed by `papertrade/publish.py`. Don't hand-edit it.
- `sample-data.json` is a fixture covering every badge, both position kinds, an unknown kind and a no-ledger account. Open `?sample=1` to view it (never cached).
- Tunables (stale thresholds, run schedule, holidays, sort order, number formats) live in `js/config.js` only.
- New position kind: add `js/renderers/positions/<kind>.js` and one line in `js/renderers/positions/index.js`. Unknown kinds use `generic.js`.

Run locally: `python3 -m http.server 8000` in this folder, then open http://localhost:8000/ (or `/?sample=1`).
- `history.json` (Trends tab, `#trends`) is written by the same export from `logs/snapshots.jsonl` + `trades.csv`, and is fetched only when you open Trends. `sample-history.json` is synthetic (`?sample=1`).

## Sleeves and Settings screens

- `#sleeves` (`js/screens/sleeves.js`): one card per strategy sleeve from `data.json` → `sleeves[]` (KPIs, equity vs
  buy-and-hold chart, open positions, watch panel, paged trades). The overview adds a compact
  "Sleeves vs buy-and-hold" card. Older payloads without `sleeves` still render (normalized to `[]`).
- `#settings` (`js/screens/settings.js`), driven by `data.json` → `settings` (values, defaults, schema):
  1. served by the box's `scripts/settings_server.sh` → edits go to `./api/settings` (header `X-Settings-Token`,
     key kept in sessionStorage);
  2. on GitHub Pages → edits are committed as `user-settings.json` via the GitHub contents API
     (`js/settings/github.js`) with a fine-grained key stored only in this browser's localStorage; the box pulls,
     validates and applies the file before the next run;
  3. otherwise read-only.
  Client checks (`js/settings/validate.js`) mirror the server rules; the box re-validates everything.
- CSP `connect-src` allows `https://api.github.com` for (2).
- `sample-data.json` sleeves/settings are regenerated offline by `tools/make_sample_sleeves.py`.

