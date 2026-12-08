// Client-side mirror of papertrade/settings.py (SCHEMA + cross-field rules). The box re-validates everything;
// this only prevents saving values that would be rejected.
const TICKER = /^[A-Z0-9][A-Z0-9.-]{0,9}$/;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function checkValue(s, v) {
  if (!s) return 'unknown setting';
  if (s.editable === false) return 'not editable';
  if (v === null || v === undefined || v === '') return s.nullable ? null : 'a value is required';
  switch (s.type) {
    case 'bool': return typeof v === 'boolean' ? null : 'must be on or off';
    case 'float': case 'int':
      if (!isNum(v)) return 'must be a number';
      if (s.type === 'int' && !Number.isInteger(v)) return 'must be a whole number';
      if ((s.min !== undefined && v < s.min - 1e-9) || (s.max !== undefined && v > s.max + 1e-9)) return `must be between ${s.min} and ${s.max}`;
      return null;
    case 'enum': return s.enum.includes(v) ? null : `must be one of ${s.enum.join(', ')}`;
    case 'subset':
      if (!Array.isArray(v) || !v.length) return 'pick at least one';
      return v.every((x) => s.choices.includes(x)) && new Set(v).size === v.length ? null : 'invalid choice';
    case 'lookbacks':
      if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => Number.isInteger(x))) return 'exactly 3 whole numbers';
      if (v.some((x) => x < s.min || x > s.max)) return `each between ${s.min} and ${s.max}`;
      return v[0] < v[1] && v[1] < v[2] ? null : 'must be strictly increasing';
    case 'tickers':
      if (!Array.isArray(v) || !v.length) return 'add at least one ticker';
      if (v.length > 150) return 'at most 150 tickers';
      { const bad = v.filter((x) => !TICKER.test(x)); if (bad.length) return `invalid: ${bad.slice(0, 5).join(', ')}`; }
      if (new Set(v).size !== v.length) return 'duplicate tickers';
      return v.includes('SPY') ? 'SPY is the benchmark, not tradable here' : null;
    default: return 'unsupported';
  }
}

export function crossErrors(values) {
  const g = (p) => values[p];
  const errs = [];
  for (const sid of ['sleeve_earnings', 'sleeve_crypto_trend']) {
    const pp = g(`sleeves.${sid}.risk.position_pct`), mp = g(`sleeves.${sid}.risk.max_positions`);
    if (isNum(pp) && isNum(mp) && pp * mp > 1 + 1e-9) errs.push({ path: `sleeves.${sid}.risk.position_pct`, message: 'position size × max positions must be at most 1.0' });
  }
  const e = 'sleeves.sleeve_earnings.params.';
  if (g(e + 'on_missing_eps') === 'price_only' && isNum(g(e + 'price_only_min_reaction_return')) && isNum(g(e + 'min_reaction_return')) && g(e + 'price_only_min_reaction_return') < g(e + 'min_reaction_return'))
    errs.push({ path: e + 'price_only_min_reaction_return', message: 'must be at least the min reaction-day return' });
  const sec = g('sleeves.sleeve_rotation.params.sectors'), top = g('sleeves.sleeve_rotation.params.top_n');
  if (Array.isArray(sec) && isNum(top) && top > sec.length) errs.push({ path: 'sleeves.sleeve_rotation.params.top_n', message: `at most the number of sectors (${sec.length})` });
  const coins = g('sleeves.sleeve_crypto_trend.params.coins'), cmax = g('sleeves.sleeve_crypto_trend.risk.max_positions');
  if (Array.isArray(coins) && isNum(cmax) && cmax > coins.length) errs.push({ path: 'sleeves.sleeve_crypto_trend.risk.max_positions', message: `at most the number of coins (${coins.length})` });
  const en = g('sleeves.sleeve_crypto_trend.params.enter_score'), ex = g('sleeves.sleeve_crypto_trend.params.exit_score');
  if (isNum(en) && isNum(ex) && !(ex < en)) errs.push({ path: 'sleeves.sleeve_crypto_trend.params.exit_score', message: 'must be below the enter score' });
  return errs;
}

export function validateAll(schema, values, changedPaths) {
  const errs = [];
  for (const p of changedPaths) {
    const m = checkValue(schema[p], values[p]);
    if (m) errs.push({ path: p, message: m });
  }
  return errs.length ? errs : crossErrors(values);
}
