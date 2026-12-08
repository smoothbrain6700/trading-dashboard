// Strategy sleeves vs buy-and-hold: one card per sleeve (KPIs, equity vs benchmark chart, open positions,
// trades, watch panel). Data: data.json `sleeves` (papertrade/export/sleeves.py).
import { CONFIG } from '../config.js';
import { el } from '../ui/el.js';
import { badge } from '../ui/badge.js';
import { table } from '../ui/table.js';
import { lineChart } from '../ui/linechart.js';
import * as f from '../format.js';

const TONES = ['blue', 'yellow', 'green', 'red'];
const shown = {};
const pts = (rows) => rows.map(([d, v]) => [Date.parse(d + 'T12:00:00Z'), v]).filter(([t, v]) => Number.isFinite(t) && f.isNum(v));
const kv = (k, v, cls) => el('div', null, el('span', null, k), el('span', { class: cls || null }, v));
const pp = (v) => (f.isNum(v) ? `${v > 0 ? '+' : v < 0 ? f.MINUS : ''}${Math.abs(v).toFixed(2)} pp` : f.DASH);

function chart(s) {
  const series = [{ points: pts(s.equity_history.map((h) => [h.date, h.equity])), tone: TONES[0], c: '' },
    ...s.benchmarks.map((b, i) => ({ points: pts(b.series), tone: TONES[(i + 1) % TONES.length], c: '' }))];
  const svg = lineChart({ series, height: 170, width: Math.max(300, Math.min(720, ((globalThis.document && document.documentElement.clientWidth) || 600) - 62)), maxPoints: 300, label: `${s.label} equity vs buy-and-hold`,
    xFormat: (t) => new Date(t).toISOString().slice(0, 10) });
  if (!svg) return el('p', { class: 'muted' }, 'Chart appears after the first run.');
  const legend = el('div', { class: 'legend' }, el('span', { class: 'tone-blue' }, '\u25CF ', 'Sleeve'),
    s.benchmarks.map((b, i) => el('span', { class: `tone-${TONES[(i + 1) % TONES.length]}` }, '\u25CF ', `${b.name} buy-and-hold`)));
  return el('div', null, svg, legend, el('p', { class: 'reason' }, 'Benchmarks: price only, no costs, $10,000 at the sleeve\u2019s first bar.'));
}

function positions(s) {
  if (!s.positions.length) return el('p', { class: 'muted' }, 'No open positions.');
  const cols = [{ label: 'Symbol' }, { label: 'Qty' }, { label: 'Entry' }, { label: 'Last' }, { label: 'Stop' }, { label: 'Held' }, { label: 'Unrealized' }];
  return table(cols, s.positions.map((p) => ({ cells: [
    el('span', null, p.symbol, el('div', { class: 'reason' }, p.entry_date)), f.qty(p.qty), f.price(p.entry_price), f.price(p.last_price),
    p.stop_price === null ? f.DASH : f.price(p.stop_price), `${p.bars_held ?? f.DASH} / ${p.max_hold_bars ?? f.DASH}`,
    el('span', { class: f.tone(p.unrealized) }, `${f.signedMoney(p.unrealized)} (${f.pct(p.unrealized_pct)})`)] })));
}

function trades(s, rerender) {
  if (!s.trades.length) return el('p', { class: 'muted' }, 'No trades yet.');
  const n = shown[s.id] || CONFIG.tradesPageSize;
  return el('div', null, el('ul', { class: 'list' }, s.trades.slice(0, n).map((t) => {
    const sell = t.side === 'sell';
    return el('li', { class: 'item' },
      el('div', { class: 'row' }, el('span', null, `${t.date} `, el('b', null, t.side.toUpperCase()), ` ${t.symbol}`),
        el('span', { class: 'muted' }, `${f.qty(t.qty)} @ ${f.price(t.price)} · fee ${f.money(t.fee)}`)),
      sell ? el('div', { class: 'row' }, el('span', { class: f.tone(t.pnl) }, `${f.signedMoney(t.pnl)} (${f.pct(t.pnl_pct)})`),
        t.exit_kind ? badge(CONFIG.exitKindLabels[t.exit_kind] || t.exit_kind, t.exit_kind === 'signal' ? 'green' : t.exit_kind === 'max_hold' ? 'muted' : 'red') : null) : null,
      el('div', { class: 'reason' }, t.reason));
  })), s.trades.length > n ? el('button', { type: 'button', class: 'btn', onclick: () => { shown[s.id] = n + CONFIG.tradesPageSize; rerender(); } },
    `Show more (${s.trades.length - n} left)`) : null);
}

const CODE = { below_return: 'move too small', volume_low: 'volume too low', close_weak: 'weak close', market_filter: 'SPY below SMA',
  eps_not_beat: 'no EPS beat', eps_missing: 'EPS missing', not_earnings_day: 'not an earnings day', earnings_fetch_failed: 'earnings data failed',
  max_positions: 'max positions', already_holding: 'already holding', insufficient_history: 'not enough history', below_min_order: 'below min order',
  insufficient_cash: 'not enough cash', no_data: 'no data' };

function watch(s) {
  const w = s.watch;
  if (s.strategy === 'sector_rotation') {
    const rows = w.filter((r) => !r.safe_asset);
    const safe = w.find((r) => r.safe_asset) || {};
    if (!rows.length) return el('p', { class: 'muted' }, 'Ranking appears after the first run.');
    return el('div', null,
      el('p', { class: 'reason' }, `Signal month ${rows[0].signal_month || f.DASH} · T-bills (SHY) 12m ${f.pct(safe.tbill12, 1)} · next rebalance ${(s.rebalance && s.rebalance.next_due) || rows[0].next_rebalance || f.DASH}`),
      table([{ label: '#' }, { label: 'Sector' }, { label: '12m' }, { label: 'vs SHY' }, { label: 'Picked' }, { label: 'Held' }],
        rows.map((r) => ({ cells: [r.rank ?? f.DASH, r.symbol, f.pct(r.mom12, 1), f.pct(r.vs_tbill, 1),
          r.picked ? 'yes' : r.to_safe ? `\u2192 ${safe.symbol || 'safe'}` : 'no', r.held ? 'yes' : 'no'] }))));
  }
  if (s.strategy === 'crypto_trend') {
    if (!w.length) return el('p', { class: 'muted' }, 'No coins checked yet.');
    return table([{ label: 'Coin' }, { label: 'Score' }, { label: 'Position' }, { label: 'Today' }],
      w.map((r) => ({ cells: [r.symbol, f.isNum(r.score) ? (r.score > 0 ? '+' : '') + r.score.toFixed(2) : CODE[r.code] || f.DASH, r.position || f.DASH, r.action || f.DASH] })));
  }
  if (!w.length) return el('p', { class: 'muted' }, `No candidates moved 5% or more on the last bar.${s.universe_note ? ` Universe: ${s.universe_note}.` : ''}`);
  return el('div', null, s.universe_note ? el('p', { class: 'reason' }, `Universe: ${s.universe_note}`) : null,
    table([{ label: 'Symbol' }, { label: 'Day' }, { label: 'Volume' }, { label: 'Result' }],
      w.slice(0, 25).map((r) => ({ cells: [r.symbol, f.pct(r.ret1, 1), f.isNum(r.vol_ratio) ? `${r.vol_ratio.toFixed(1)}x` : f.DASH,
        r.action === 'bought' ? badge('BOUGHT', 'green') : CODE[r.code] || r.code || r.action] }))));
}

function card(s, rerender) {
  const head = el('div', { class: 'row' }, el('h3', null, s.label), el('span', { class: 'muted' }, s.as_of ? `as of ${s.as_of}` : ''));
  if (s.status !== 'ok') {
    return el('section', { class: 'card', id: `sleeve-${s.id}` }, head,
      el('p', { class: s.status === 'error' ? 'neg' : 'muted' }, s.status === 'error' ? "Ledger couldn't be read this run." : 'Starts at the next run ($10,000).'));
  }
  const st = s.stats || {};
  const pb = s.benchmarks.find((b) => b.name === s.primary_benchmark) || s.benchmarks[0];
  return el('section', { class: 'card', id: `sleeve-${s.id}`, 'aria-label': s.label }, head,
    el('div', { class: 'kv' },
      kv('Equity', f.money(s.equity)),
      kv('P&L', `${f.signedMoney(s.pnl)} (${f.pct(s.pnl_pct)})`, f.tone(s.pnl)),
      kv('Day', f.signedMoney(s.day_pnl), f.tone(s.day_pnl)),
      kv(`Buy-and-hold ${pb ? pb.name : ''}`, pb ? f.pct(pb.pnl_pct) : f.DASH, pb ? f.tone(pb.pnl_pct) : ''),
      kv('Excess', pp(s.excess_pnl_pct_points), f.tone(s.excess_pnl_pct_points)),
      kv('Max drawdown', f.pct(s.max_drawdown, 2, false)),
      kv('Open', String(s.positions.length)),
      kv('Closed', String(st.closed ?? 0)),
      kv('Win rate', f.isNum(st.win_rate) ? f.pct(st.win_rate, 0, false) : f.DASH)),
    el('p', { class: 'reason' }, `Since ${s.inception_date || f.DASH} · settings ${s.settings && s.settings.hash ? s.settings.hash : f.DASH} · `,
      el('a', { href: '#settings' }, 'Settings')),
    chart(s),
    el('h4', null, 'Open positions'), positions(s),
    el('h4', null, 'Watch'), watch(s),
    el('details', null, el('summary', null, `Trades (${s.trades.length})`), trades(s, rerender)));
}

export function render(d, rerender) {
  if (!d.sleeves.length) return el('p', { class: 'muted pad' }, 'No strategy sleeves in this data yet.');
  return el('div', null,
    el('p', { class: 'reason' }, 'Three paper sleeves, $10,000 each, tracked separately from the accounts and compared with buying and holding.'),
    el('nav', { class: 'chips', 'aria-label': 'Jump to sleeve' }, d.sleeves.map((s) => el('a', { class: 'chip', href: `#sleeves`, onclick: (e) => { e.preventDefault(); const n = document.getElementById(`sleeve-${s.id}`); if (n) n.scrollIntoView(); } }, s.label.replace(' (sleeve)', '')))),
    d.sleeves.map((s) => card(s, rerender)));
}
