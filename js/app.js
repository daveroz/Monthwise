/*
 * Monthwise: the Finance Book workbook as a phone app, in Nova 2 (black and steps of grey, square edges, round icon
 * buttons, the car's lights in its motion). Four pages, drawn from the state on every change and patched into place
 * (js/morph.js); motion in js/motion.js.
 *
 *   Planner   one planner a year, as many years as you like: a month's income, expenses, savings and debt on the
 *             driver display, what is left over, where the income goes, the year in twelve columns, and every line
 *             (an amount a month, so much a week, or the same as another line)
 *   Spending  the pay period running now: each tracked expense's budget, what has gone and what is left
 *   Balance   what you have, what is set aside, what is free; savings pots and their year-end estimates; funds;
 *             the salary over the years
 *   Settings  Google Drive backups (in the Android app), backup files, payday, currency, debt capacity
 */
(function () {
  const M = MonthModel, S = MonthStore, I = MonthI18n, T = I.T, MO = Motion;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const A = () => window.MonthAndroid || null;

  // ---------------------------------------------------------------- formatting
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  /** A whole amount, Nova's digits: 16,500,000; a minus sign when below zero. */
  const money = (v) => (isFinite(v) ? (Math.round(v) < 0 ? '−' : '') + nf0.format(Math.abs(Math.round(v)) || 0) : '--');
  const pct = (share) => (share == null || !isFinite(share) ? '–' : share > 0 && share < 0.005 ? '<1%' : Math.round(share * 100) + '%');
  const loc = () => (I.lang === 'es' ? 'es-CO' : 'en-GB');
  const monthName = (m, style) => new Date(2000, m, 1).toLocaleDateString(I.lang === 'es' ? 'es-CO' : 'en-US', { month: style || 'short' }).replace('.', '');
  const dayMonth = (d) => d.toLocaleDateString(loc(), { day: 'numeric', month: 'short' }).replace('.', '');
  const longDate = (d) => d.toLocaleDateString(loc(), { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
  const range = (p) => `${dayMonth(p.start)} – ${dayMonth(p.end)}`;
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromIso = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  function group(raw) {
    const s = String(raw).replace(/[^0-9.]/g, '');
    const dot = s.indexOf('.');
    const int = (dot < 0 ? s : s.slice(0, dot)).replace(/^0+(?=\d)/, '');
    const dec = dot < 0 ? null : s.slice(dot + 1).replace(/\./g, '').slice(0, 2);
    return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dec == null ? '' : '.' + dec);
  }
  const shown = (v) => (v == null || v === '' || !isFinite(v) ? '' : (v < 0 ? '-' : '') + group(String(Math.round(Math.abs(v) * 100) / 100)));
  const parse = (s) => { const t = String(s).replace(/,/g, '').trim(); if (!t || t === '.') return null; const n = Number(t); return isFinite(n) ? n : null; };
  /** A formula as it reads: 480000 + 95000 × 1.19. */
  const pretty = (f) => String(f).replace(/\*/g, ' × ').replace(/\//g, ' ÷ ').replace(/([^eE(,\s])([+-])/g, '$1 $2 ').replace(/\s+/g, ' ').trim();
  function ago(ts) {
    if (!ts) return T('never');
    const s = (Date.now() - ts) / 1000;
    if (s < 60) return T('just now');
    if (s < 3600) return T('{n} min ago', { n: Math.floor(s / 60) });
    if (s < 86400) return T('{n} h ago', { n: Math.floor(s / 3600) });
    return new Date(ts).toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', '');
  }
  const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  // ---------------------------------------------------------------- small parts
  const icon = (name, o) => {
    o = o || {};
    return `<span class="icon ${o.cls || ''}">${NovaIcons.svg(name, { weight: o.w, on: o.on })}</span>`;
  };
  /** The switch, after the car's mode selector: options [{val, label}], a lit frame on the chosen one. */
  function seg(options, current, attrs, cls) {
    const at = Math.max(0, options.findIndex((o) => String(o.val) === String(current)));
    return `<div class="seg ${cls || ''}" style="--n:${options.length};--at:${at}" role="group"><span class="seg-pill" aria-hidden="true"><span class="glint"></span></span>` +
      options.map((o, i) => `<button type="button" ${attrs} data-val="${esc(o.val)}" aria-pressed="${i === at}">${o.label}</button>`).join('') + '</div>';
  }
  const roundBtn = (attrs, ic, label, off) => `<button class="btn round" ${attrs} aria-label="${esc(label)}"${off ? ' disabled' : ''}>${icon(ic)}</button>`;
  /** An amount to type: a number, or a sum (shown worked out under it). */
  function moneyWell(attrs, value, formula, placeholder) {
    const f = formula && M.isFormula(formula) ? formula : null;
    const v = f ? M.calc(f) : value;
    const kbd = ui.sums ? 'text' : 'decimal';
    return `<label class="well money"><span class="code">${esc(S.settings.currency)}</span><input inputmode="${kbd}" autocomplete="off" data-money ${attrs} value="${esc(f || shown(value))}" placeholder="${esc(placeholder == null ? '0' : placeholder)}"${f && !isFinite(v) ? ' class="bad"' : ''}></label>` +
      (f ? `<span class="calc${isFinite(v) ? '' : ' bad'}">${isFinite(v) ? `= ${money(v)} · ${esc(pretty(f))}` : T("That sum doesn't add up")}</span>` : '');
  }
  const textWell = (attrs, value, placeholder) => `<input class="well text" autocomplete="off" ${attrs} value="${esc(value)}" placeholder="${esc(placeholder || '')}">`;
  const field = (label, inner) => `<div class="field"><span class="lbl">${label}</span>${inner}</div>`;
  const closeBtn = (label) => `<button class="btn lit" data-act="close">${label || T('Done')}</button>`;
  const stepBtn = (key, d, min, max, label, off) => roundBtn(`data-act="step" data-key="${key}" data-d="${d}" data-min="${min}" data-max="${max}"`, d < 0 ? 'minus' : 'plus', label, off);
  const groupName = { income: 'Income', expense: 'Expenses', saving: 'Savings', debt: 'Debt' };
  const groupOne = { income: 'income', expense: 'expense', saving: 'saving', debt: 'debt' };
  const groupAdd = { income: 'Add income', expense: 'Add expense', saving: 'Add saving', debt: 'Add debt' };
  const groupColour = { income: 'var(--ink)', expense: 'var(--expense)', saving: 'var(--saving)', debt: 'var(--debt)' };

  // ---------------------------------------------------------------- state
  const ui = { tab: 'planner', month: null, dialog: null, scroll: {}, frames: {}, periodKey: null, sums: false, hideRestore: false };
  const settings = () => S.settings;
  const plan = () => S.active;
  const today = () => new Date();
  const nowPeriod = () => M.periodOf(today(), settings());
  const nowKey = () => { const p = nowPeriod(); return M.periodKey(p.year, p.month); };
  /** The month shown on the planner: the one chosen, or the pay period running now, or January. */
  function shownMonth(p) {
    if (ui.month != null) return ui.month;
    const n = nowPeriod();
    return n.year === p.year ? n.month : 0;
  }
  const tabs = [['planner', 'Planner', 'calendar'], ['spending', 'Spending', 'cash'], ['balance', 'Balance', 'levels'], ['settings', 'Settings', 'settings']];
  const tabOrder = tabs.map((t) => t[0]);

  // ---------------------------------------------------------------- strips (years, months, pay periods)
  const shade = (i, n) => { const v = (n < 2 ? 0x14 : Math.round(0x12 + ((0x23 - 0x12) * i) / (n - 1))).toString(16).padStart(2, '0'); return `#${v}${v}${v}`; };
  /** Cells side by side, stepping from black to grey, a lit frame on the chosen one (placed by placeFrames). */
  function strip(key, items, cls, label) {
    const f = ui.frames[key];
    const chips = items.map((x, i) => `<button class="chip${x.on ? ' on' : ''}" ${x.attrs} data-key="${esc(key)}-${esc(x.id)}" aria-pressed="${!!x.on}" style="background:${shade(i, items.length)}"><span class="chip-name">${x.label}</span>${x.now ? '<span class="now" aria-hidden="true"></span>' : ''}</button>`).join('');
    return `<nav class="strip ${cls || ''}" data-strip="${esc(key)}" data-key="strip-${esc(key)}" aria-label="${esc(label)}">${chips}<span class="strip-frame" data-key="frame-${esc(key)}" aria-hidden="true"${f ? ` style="transform:translateX(${f.x}px);width:${f.w}px"` : ''}><span class="glint"></span></span></nav>`;
  }
  function placeFrames() {
    for (const s of $$('.strip')) {
      if (!s.offsetParent) continue;
      const on = $('.chip.on', s), fr = $('.strip-frame', s), key = s.dataset.strip;
      if (!on || !fr) continue;
      const x = on.offsetLeft, w = on.offsetWidth;
      ui.frames[key] = { x, w };
      if (fr.style.width === w + 'px' && fr.style.transform === `translateX(${x}px)`) continue;
      const first = !fr.style.width;
      if (first) fr.classList.add('still');
      fr.style.transform = `translateX(${x}px)`;
      fr.style.width = w + 'px';
      if (first) { void fr.offsetWidth; fr.classList.remove('still'); }
    }
  }
  function centreChips(smooth) {
    for (const s of $$('.strip')) {
      const on = $('.chip.on', s);
      if (!on || s.scrollWidth <= s.clientWidth) continue;
      s.scrollTo({ left: on.offsetLeft - (s.clientWidth - on.offsetWidth) / 2, behavior: smooth ? 'smooth' : 'auto' });
    }
  }

  // ---------------------------------------------------------------- the driver display
  const HEAD_TO = { L: 'left', R: 'right', U: 'top', D: 'bottom' };
  function frame(inner) {
    const outer = inner === 'r' ? 'l' : 'r', way = inner === 'r' ? 'L' : 'R';
    return [[`v ${inner} up`, 'U', 0], [`v ${inner} dn`, 'D', 0], ['h t', way, 1], ['h b', way, 1], [`v ${outer} up`, 'D', 2], [`v ${outer} dn`, 'U', 2]]
      .map(([cls, w, phase]) => `<span class="fe ${cls}" data-way="${w}" data-phase="${phase}" aria-hidden="true"><span class="fh" style="background:linear-gradient(to ${HEAD_TO[w]}, rgb(255 255 255 / 0), #FFFFFF)"></span></span>`).join('');
  }
  function readout(name, val, side, attrs, cls) {
    const tag = attrs ? 'button' : 'div';
    return `<${tag} class="readout${side === 'r' ? ' r' : ''}"${attrs ? ' ' + attrs : ''}>${frame(side === 'l' ? 'r' : 'l')}<span class="ro-name">${name}</span><span class="ro-val${cls ? ' ' + cls : ''}">${val}</span></${tag}>`;
  }
  /** Four readouts round a figure, as on the car's instrument display. */
  function hero(o) {
    const fig = money(o.value);
    return `
      <section class="hero" aria-label="${esc(o.aria || o.label)}">
        <div class="ro-row top">${o.tl}${o.tr}</div>
        <div class="hero-lbl">${o.label}</div>
        <div class="hero-total${o.value < 0 ? ' short' : ''}" data-n="${isFinite(o.value) ? Math.round(o.value) : ''}" style="--len:${fig.length}">${fig}</div>
        <div class="hero-unit"><span class="line a" aria-hidden="true"></span><span class="unit">${o.unit}</span><span class="line b" aria-hidden="true"></span></div>
        <div class="ro-row bottom">${o.bl}${o.br}</div>
      </section>`;
  }
  const withPct = (v, share) => `${money(v)}${share != null ? `<small>${pct(share)}</small>` : ''}`;

  // ---------------------------------------------------------------- the planner
  function lineDetail(p, l, c, m) {
    if (l.kind === 'weekly') {
      const w = c.weeks[m];
      return `${T('Weekly')} · ${l.times} × ${money(l.price)} × ${I.n(w, 'week')}${l.round ? T(', rounded up') : ''}`;
    }
    if (l.kind === 'link') {
      const src = p.lines.find((x) => x.id === l.link);
      return T('Same as {line}', { line: esc(src ? src.name : '?') }) + (src ? ` (${T(groupOne[src.group])})` : '');
    }
    const v = l.v || [], f = l.f || [];
    if (f[m]) return `= ${esc(pretty(f[m]))}`;
    const vals = c.values[l.id];
    const same = vals.every((x) => x === vals[0]);
    return same ? (vals[0] ? T('Every month') : T('Not set')) : T('Changes by month');
  }

  function renderLines(p, c, g, m) {
    const gr = c.groups[g];
    const inc = c.months[m].income;
    const total = gr.total[m];
    const share = g === 'income' ? null : (inc > 0 ? total / inc : null);
    const tracked = S.spending.tracked;
    const rows = gr.lines.map((l) => {
      const val = c.values[l.id][m];
      const tags = (l.salary && g === 'income' ? `<span class="tag">${T('Salary')}</span>` : '') +
        (g === 'expense' && tracked.some((t) => M.sameName(t, l.name)) ? `<span class="tag">${T('Tracked')}</span>` : '');
      return `<button class="row" data-act="open" data-dlg="line" data-id="${esc(l.id)}" data-key="line-${esc(l.id)}">
          <span class="words"><span class="name">${esc(l.name || T('Untitled'))}${tags}</span><span class="detail">${lineDetail(p, l, c, m)}</span></span>
          <span class="value${val ? '' : ' zero'}">${money(val)}</span>
        </button>`;
    }).join('');
    const add = `<button class="row add" data-act="add-line" data-group="${g}" data-key="add-${g}">${icon('plus', { cls: 'plus' })}<span class="words"><span class="name">${T(groupAdd[g])}</span></span></button>`;
    return `<section class="sec" data-key="sec-${g}">
        <div class="sec-head"><h2 class="section"><i style="background:${groupColour[g]}" aria-hidden="true"></i>${T(groupName[g])}</h2>
          <span class="sec-sum">${money(total)}${share != null ? `<small>${pct(share)}</small>` : ''}</span></div>
        <div class="card list">${rows}${add}</div>
      </section>`;
  }

  /** Where a month's income goes: spent, saved, owed and left over (or how much it is short). */
  function split(mo) {
    const parts = [['expense', mo.expense, T('Expenses')], ['saving', mo.saving, T('Savings')], ['debt', mo.debt, T('Debt')]];
    if (mo.surplus > 0) parts.push(['surplus', mo.surplus, T('Left over')]);
    const whole = Math.max(mo.income, mo.expense + mo.saving + mo.debt);
    const bar = whole > 0 ? parts.filter((x) => x[1] > 0).map(([k, v]) => `<span style="flex:${v};background:var(--${k})"></span>`).join('') : '<span style="flex:1;background:var(--edge)"></span>';
    const keys = parts.map(([k, v, name]) => `<span><i style="background:var(--${k})"></i>${name}<b>${pct(mo.income > 0 ? v / mo.income : null)}</b></span>`).join('') +
      (mo.surplus < 0 ? `<span><i style="background:var(--short)"></i>${T('Short')}<b>${money(-mo.surplus)}</b></span>` : '');
    return `<section class="split" aria-label="${T('Where the income goes')}"><span class="lbl b">${T('Where the income goes')}</span><div class="bar">${bar}</div><div class="keys">${keys}</div></section>`;
  }

  /** The year in twelve columns: each month's spending, saving and debt stacked, a line at its income. */
  function yearChart(c, m) {
    const top = Math.max(1, ...c.months.map((x) => Math.max(x.income, x.expense + x.saving + x.debt)));
    const cols = c.months.map((x, i) => {
      const h = (v) => `${Math.max(0, v) / top * 100}%`;
      const spans = [['debt', x.debt], ['saving', x.saving], ['expense', x.expense]].filter((y) => y[1] > 0)
        .map(([k, v]) => `<span style="height:${h(v)};background:var(--${k})"></span>`).join('');
      return `<button class="ycol${i === m ? ' on' : ''}" data-act="month" data-m="${i}" data-key="ycol-${i}" aria-label="${esc(monthName(i, 'long'))}: ${T('left over')} ${money(x.surplus)}" aria-pressed="${i === m}">${spans}<i class="inc" style="bottom:${h(x.income)}" aria-hidden="true"></i></button>`;
    }).join('');
    const names = c.months.map((x, i) => `<span${i === m ? ' class="on"' : ''}>${esc(monthName(i).slice(0, 3))}</span>`).join('');
    const t = c.total;
    return `<section class="ychart" aria-label="${T('The year')}">
        <span class="lbl b">${T('The year')} · ${c.year}</span>
        <div class="ycols" data-key="ycols">${cols}</div>
        <div class="ymonths" aria-hidden="true">${names}</div>
        <div class="ytotals">
          <div><span class="lbl">${T('Income')}</span><span class="fig">${money(t.income)}</span></div>
          <div><span class="lbl">${T('Left over')}</span><span class="fig${t.surplus < 0 ? ' short' : ''}">${money(t.surplus)}</span></div>
          <div><span class="lbl">${T('Savings')} · ${pct(t.savingPct)}</span><span class="fig">${money(t.saving)}</span></div>
          <div><span class="lbl">${T('Expenses')} · ${pct(t.expensePct)}</span><span class="fig">${money(t.expense)}</span></div>
        </div>
      </section>`;
  }

  function restoreNotice() {
    if (!S.data.fresh || ui.hideRestore) return '';
    return `<div class="notice" data-key="notice-restore">${icon('download', { cls: 'lead' })}<div class="words"><b>${T('Coming from a backup?')}</b>${T('Restore it from Google Drive or a file in Settings, or start filling in this planner.')}
      <div class="actions"><button class="btn" data-act="tab" data-tab="settings">${T('Restore')}</button><button class="btn" data-act="hide-restore">${T('Start fresh')}</button></div></div></div>`;
  }

  function renderPlanner() {
    const p = plan(), c = M.computePlan(p, settings()), m = shownMonth(p), mo = c.months[m];
    const n = nowPeriod();
    const years = strip('years', S.plans.map((x) => ({ id: x.id, label: String(x.year), on: x.id === p.id, attrs: `data-act="open-plan" data-id="${esc(x.id)}"` })), '', T('Planners'));
    const months = strip('months', c.months.map((x, i) => ({ id: i, label: esc(monthName(i)), on: i === m, now: n.year === p.year && n.month === i, attrs: `data-act="month" data-m="${i}"` })), 'months', T('Months'));
    const unit = `${esc(settings().currency)} · ${esc(monthName(m))}`;
    return `
      ${restoreNotice()}
      <div class="head">
        <button class="head-words" data-act="open" data-dlg="year" aria-label="${T('Manage this planner')}">
          <span class="kicker">${T('Planner')} · <span class="nw">${T('payday the {d}', { d: settings().payday })}${icon('pencil')}</span></span>
          <h1 class="title">${p.year}</h1>
          <span class="sub">${esc(range(mo.period))} · ${I.n(mo.weeks, 'week')}</span>
        </button>
        ${roundBtn('data-act="open" data-dlg="new-year"', 'plus', T('New planner'))}
      </div>
      ${years}
      ${months}
      ${hero({
        label: mo.surplus < 0 ? T('Short') : T('Left over'), aria: T('Left over this month'), value: mo.surplus, unit,
        tl: readout(T('Income'), money(mo.income), 'l'),
        tr: readout(T('Expenses'), withPct(mo.expense, mo.expensePct), 'r'),
        bl: readout(T('Savings'), withPct(mo.saving, mo.savingPct), 'l'),
        br: readout(T('Debt'), withPct(mo.debt, mo.debtPct), 'r'),
      })}
      ${split(mo)}
      <div class="facts">
        <button class="fact" data-act="open" data-dlg="weeks" aria-label="${T('How the weeks are counted')}">
          <span class="lbl">${T('Weeks')}${icon('info')}</span><div class="fact-fig">${mo.weeks}</div><div class="fact-note">${esc(range(mo.period))}</div>
        </button>
        <button class="fact" data-act="open" data-dlg="capacity" aria-label="${T('How debt capacity is worked out')}">
          <span class="lbl">${T('Debt capacity')}${icon('info')}</span><div class="fact-fig${mo.capacity < 0 ? ' short' : ''}">${money(mo.capacity)}</div><div class="fact-note">${T('{p} of the salary', { p: pct(mo.capacityPct) })}</div>
        </button>
      </div>
      ${yearChart(c, m)}
      ${M.GROUPS.map((g) => renderLines(p, c, g, m)).join('')}
      <p class="hint" style="padding-top:18px">${T('Each month runs from its payday to the next one. Weekly lines count the Sundays in between.')}</p>`;
  }

  // ---------------------------------------------------------------- spending
  function periodChoices() {
    const keys = new Set(Object.keys(S.spending.periods).filter((k) => (S.spending.periods[k].entries || []).length));
    // the pay period running now and the two before it, for an expense written down late
    const n = nowPeriod();
    for (let i = 0; i < 3; i++) { const d = new Date(n.year, n.month - i, 1); keys.add(M.periodKey(d.getFullYear(), d.getMonth())); }
    if (ui.periodKey) keys.add(ui.periodKey);
    return Array.from(keys).sort().slice(-12);
  }
  function renderSpending() {
    const key = ui.periodKey || nowKey(), sp = M.computeSpending(S.data, key), isNow = key === nowKey();
    const per = sp.period;
    const daysLeft = isNow ? Math.max(1, M.dayNo(per.next) - M.dayNo(today())) : 0;
    const periods = strip('periods', periodChoices().map((k) => { const q = M.keyPeriod(k); return { id: k, label: `${esc(monthName(q.month))} ${String(q.year).slice(2)}`, on: k === key, now: k === nowKey(), attrs: `data-act="period" data-key-period="${k}"` }; }), 'months', T('Pay periods'));
    const env = sp.envelopes.map((e) => {
      const over = e.left < 0;
      return `<button class="row" data-act="open" data-dlg="envelope" data-name="${esc(e.name)}" data-key="env-${esc(e.name)}">
        <span class="words"><span class="name">${esc(e.name)}${e.own ? `<span class="tag">${T('Own budget')}</span>` : ''}</span>
          <span class="detail">${T('{spent} of {budget}', { spent: money(e.spent), budget: money(e.budget) })}</span>
          <div class="track${over ? ' over' : ''}" aria-hidden="true"><span style="width:${Math.min(100, e.share * 100)}%"></span></div></span>
        <span class="value${over ? ' over' : ''}">${money(e.left)}<small>${over ? T('over') : T('left')}</small></span>
      </button>`;
    }).join('');
    const add = `<button class="row add" data-act="open" data-dlg="track" data-key="env-add">${icon('plus', { cls: 'plus' })}<span class="words"><span class="name">${T('Track another expense')}</span></span></button>`;
    const noPlan = !sp.plan ? `<p class="hint">${T('There is no {y} planner yet, so budgets start at nothing. Add one on the Planner page.', { y: per.year })}</p>` : '';
    return `
      <div class="head">
        <div class="head-text">
          <span class="kicker">${isNow ? T('Spending · this pay period') : T('Spending · a past pay period')}</span>
          <h1 class="title">${esc(monthName(per.month, 'long'))}</h1>
          <span class="sub">${esc(range(per))}${isNow ? ' · ' + T('{n} days to payday', { n: daysLeft }) : ''}</span>
        </div>
      </div>
      ${periods}
      ${hero({
        label: T('Left to spend'), value: sp.budget - sp.spent, unit: `${esc(settings().currency)} · ${esc(monthName(per.month))}`,
        tl: readout(T('Budget'), money(sp.budget), 'l'),
        tr: readout(T('Spent'), withPct(sp.spent, sp.budget > 0 ? sp.spent / sp.budget : null), 'r'),
        bl: readout(isNow ? T('A day') : T('Over budget'), isNow ? money(Math.max(0, sp.budget - sp.spent) / daysLeft) : String(sp.over), 'l'),
        br: readout(T('Bills to pay'), money(sp.unpaid), 'r', 'data-act="tab" data-tab="balance"'),
      })}
      <div class="sec-head"><h2 class="section">${T('Budgets')}</h2><span class="sec-sum">${money(sp.left)}<small>${T('left')}</small></span></div>
      <div class="card list">${env}${add}</div>
      ${noPlan}
      <p class="hint">${T("A budget is the planner's amount for this month, unless you set your own for this period. Expenses you don't track here are bills: tick them off on the Balance page.")}</p>`;
  }

  // ---------------------------------------------------------------- balance
  const kindName = { spending: 'To spend from', savings: 'Savings account', credit: 'Owed on a card', investment: 'Investment, not counted' };
  const fundKind = { pension: 'Pension', severance: 'Severance', other: 'Fund' };
  function renderBalance() {
    const b = M.computeBalance(S.data, today()), sp = b.spending;
    const accounts = b.accounts.map((a) => `<button class="row" data-act="open" data-dlg="account" data-id="${esc(a.id)}" data-key="acct-${esc(a.id)}">
        <span class="words"><span class="name">${esc(a.name || T('Untitled'))}</span><span class="detail">${T(kindName[a.kind])}${a.f ? ' · = ' + esc(pretty(a.f)) : ''}</span></span>
        <span class="value${a.amount ? '' : ' zero'}">${a.kind === 'credit' && a.amount ? '−' : ''}${money(a.amount)}</span></button>`).join('');
    const bills = sp.bills.map((x) => `<button class="row${x.paid ? ' paid' : ''}" data-act="paid" data-name="${esc(x.name)}" data-key="bill-${esc(x.name)}" aria-pressed="${x.paid}">
        <span class="tick${x.paid ? ' on' : ''}" aria-hidden="true">${x.paid ? icon('check', { w: 2 }) : ''}</span>
        <span class="words"><span class="name">${esc(x.name)}</span></span><span class="value">${money(x.amount)}</span></button>`).join('');
    const pots = b.pots.map((p) => `<button class="row" data-act="open" data-dlg="pot" data-id="${esc(p.id)}" data-key="pot-${esc(p.id)}">
        <span class="words"><span class="name">${esc(p.name || T('Untitled'))}</span><span class="detail">${T('By December: {v}', { v: money(p.estimate) })}</span></span>
        <span class="value${p.saved ? '' : ' zero'}">${money(p.saved)}</span></button>`).join('');
    const savingsAccts = b.accounts.filter((a) => a.kind === 'savings').map((a) => `<div class="row"><span class="words"><span class="name">${esc(a.name)}</span><span class="detail">${T('Savings account')}</span></span><span class="value">${money(a.amount)}</span></div>`).join('');
    const funds = b.funds.map((f) => `<button class="row" data-act="open" data-dlg="fund" data-id="${esc(f.id)}" data-key="fund-${esc(f.id)}">
        <span class="words"><span class="name">${esc(f.name || T('Untitled'))}</span><span class="detail">${T(fundKind[f.kind])}</span></span><span class="value">${money(f.amount)}</span></button>`).join('');
    const sal = b.salaries.slice().reverse().map((r) => `<button class="row" data-act="open" data-dlg="salary" data-id="${esc(r.id)}" data-key="sal-${esc(r.id)}">
        <span class="words"><span class="name">${esc(r.company || T('Untitled'))}${r.est ? `<span class="tag">${T('Estimate')}</span>` : ''}</span><span class="detail">${r.date ? esc(fromIso(r.date).toLocaleDateString(loc(), { month: 'short', year: 'numeric' }).replace('.', '')) : ''}${r.rise != null ? ` · ${r.rise >= 0 ? '+' : ''}${(r.rise * 100).toFixed(1)}%` : ''}</span></span>
        <span class="value">${money(r.amount)}</span></button>`).join('');
    const add = (dlg, label) => `<button class="row add" data-act="add" data-what="${dlg}" data-key="add-${dlg}">${icon('plus', { cls: 'plus' })}<span class="words"><span class="name">${label}</span></span></button>`;
    return `
      <div class="head"><div class="head-text"><span class="kicker">${T('Balance · today')}</span><h1 class="title">${T('Balance')}</h1>
        <span class="sub">${T('What you have, less what is set aside, is free to use')}</span></div></div>
      ${hero({
        label: T('Free to use'), value: b.free, unit: esc(settings().currency),
        tl: readout(T('You have'), money(b.have), 'l'),
        tr: readout(T('Set aside'), money(b.setAside), 'r'),
        bl: readout(T('Saved'), money(b.saved), 'l'),
        br: readout(T('Still to spend'), money(sp.left + sp.unpaid), 'r', 'data-act="tab" data-tab="spending"'),
      })}
      <div class="sec-head"><h2 class="section">${T('Accounts')}</h2><span class="sec-sum">${money(b.have)}</span></div>
      <div class="card list">${accounts}${add('account', T('Add account'))}</div>
      <div class="sec-head"><h2 class="section">${T('Still to spend this period')}</h2><span class="sec-sum">${money(sp.left + sp.unpaid)}</span></div>
      <div class="card list">
        <button class="row" data-act="tab" data-tab="spending"><span class="words"><span class="name">${T('Left in the budgets')}</span><span class="detail">${esc(range(sp.period))}</span></span><span class="value">${money(sp.left)}</span>${icon('chevron', { cls: 'chev' })}</button>
        ${bills}
      </div>
      ${sp.bills.length ? `<p class="hint">${T('Tick a bill once it is paid.')}</p>` : ''}
      <div class="sec-head"><h2 class="section">${T('Savings')}</h2><span class="sec-sum">${money(b.saved)}</span></div>
      <div class="card list">${pots}${savingsAccts}${add('pot', T('Add savings pot'))}</div>
      <div class="sec-head"><h2 class="section">${T('Funds')}</h2><span class="sec-sum">${money(b.fundsTotal)}</span></div>
      <div class="card list">${funds}${add('fund', T('Add fund'))}</div>
      <div class="sec-head"><h2 class="section">${T('Salary')}</h2><span class="sec-sum">${money(b.latestSalary)}</span></div>
      <div class="card list">${salaryChart(b.salaries)}${sal}${add('salary', T('Add salary'))}</div>`;
  }
  /** The salary over the years, as a stepped line; an estimate dashed. */
  function salaryChart(rows) {
    if (rows.length < 2) return '';
    const t0 = fromIso(rows[0].date) || new Date(2000, 0, 1), t1 = new Date(Math.max(Date.now(), +(fromIso(rows[rows.length - 1].date) || 0)));
    const span = Math.max(1, t1 - t0), top = Math.max(...rows.map((r) => r.amount)) || 1;
    const X = (d) => ((+(fromIso(d) || t0) - t0) / span) * 100, Y = (v) => 100 - (v / top) * 92;
    let d = '', est = '';
    rows.forEach((r, i) => {
      const x = X(r.date), y = Y(r.amount), next = i < rows.length - 1 ? X(rows[i + 1].date) : 100;
      const seg_ = `M${x} ${y}H${next}`;
      if (r.est) est += seg_; else d += seg_ + (i < rows.length - 1 ? `V${Y(rows[i + 1].amount)}` : '');
    });
    return `<div class="sal-chart" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="var(--soft)" stroke-width="1.5" vector-effect="non-scaling-stroke"/>${est ? `<path d="${est}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>` : ''}</svg></div>`;
  }

  // ---------------------------------------------------------------- settings
  function backupState() {
    try { return A() && A().backupState ? JSON.parse(A().backupState()) : null; } catch (e) { return null; }
  }
  const FREQ = [['off', 'Off'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];
  const DAYS = { daily: 1, weekly: 7, monthly: 31 };
  /** Is the Drive backup late or failing? */
  function backupLate(st) {
    if (!st || st.frequency === 'off' || !st.connected) return false;
    if (st.lastError) return true;
    return !st.last || Date.now() - st.last > (DAYS[st.frequency] * 2 + 1) * 86400000;
  }
  function renderSettings() {
    const st = backupState(), s = settings();
    let drive;
    if (!st) {
      drive = `<div class="status-row">${icon('lock', { cls: 'lead' })}<div class="words"><div class="name">${T('Google Drive')}</div><div class="detail">${T('Backups to Google Drive run in the Android app. Here, keep a backup file instead.')}</div></div></div>`;
    } else {
      const detail = st.busy ? T('Working…')
        : !st.connected ? (st.lastError ? T("Couldn't connect: {e}", { e: esc(st.lastError) }) : T('Not connected. Connect it once, then backups run on their own.'))
          : st.lastError ? `${T('Last try failed: {e}', { e: esc(st.lastError) })}`
            : st.last ? T('Last backup {when} · {size}', { when: ago(st.last), size: kb(st.lastSize || 0) }) : T('No backup yet');
      drive = `<div class="status-row">${icon(st.connected ? 'check' : 'download', { cls: 'lead' })}<div class="words"><div class="name">${st.connected && st.account ? esc(st.account) : T('Google Drive')}</div><div class="detail${st.lastError ? ' warn' : ''}">${detail}</div></div></div>
        <div class="pad">
          ${st.connected ? `${seg(FREQ.map(([v, l]) => ({ val: v, label: T(l) })), st.frequency, 'data-act="backup-freq"')}
          ${seg([{ val: 'wifi', label: T('Wi-Fi only') }, { val: 'any', label: T('Any network') }], st.wifiOnly ? 'wifi' : 'any', 'data-act="backup-net"')}
          <div class="actions"><button class="btn" data-act="backup-now"${st.busy ? ' disabled' : ''}>${icon('upload')}${T('Back up now')}</button><button class="btn" data-act="backup-restore"${st.busy ? ' disabled' : ''}>${icon('download')}${T('Restore')}</button></div>
          <div class="actions"><button class="btn" data-act="backup-disconnect">${T('Disconnect')}</button></div>`
          : `<div class="actions"><button class="btn lit" data-act="backup-connect"${st.busy ? ' disabled' : ''}>${T('Connect Google Drive')}</button></div>`}
        </div>`;
      if (st.setupNeeded) {
        drive += `<div class="pad"><p class="dlg-text" style="margin:0 0 8px">${T("Google lets the app into Drive only once it's registered in Google Cloud, a one-time setup (see the README). Register it with these two, exactly:")}</p>
          <div class="code-line">${esc(st.package || '')}</div><div class="code-line">SHA-1 ${esc(st.sha1 || '')}</div></div>`;
      }
    }
    return `
      <div class="head"><div class="head-text"><span class="kicker">${T('Settings')}</span><h1 class="title">${T('Settings')}</h1><span class="sub">${T('Backups, payday and money')}</span></div></div>
      <div class="sec-head" style="padding-top:8px"><h2 class="section">${T('Google Drive backup')}</h2></div>
      <div class="card">${drive}</div>
      <p class="hint">${T('Like a chat app: a copy of everything goes to your own Google Drive, in a Monthwise folder, as often as you choose. Android also keeps the app in its own phone backup.')}</p>
      <div class="sec-head"><h2 class="section">${T('Backup file')}</h2></div>
      <div class="card"><div class="pad" style="padding-top:16px"><div class="actions" style="margin-top:0"><button class="btn" data-act="export">${icon('share')}${T('Save a backup')}</button><button class="btn" data-act="import">${icon('download')}${T('Restore from a file')}</button></div></div></div>
      <p class="hint">${T('A backup holds every planner, budget, expense, account and salary. Restoring one replaces what is on this phone.')}</p>
      <div class="sec-head"><h2 class="section">${T('Payday')}</h2></div>
      <div class="card"><div class="stepper"><div class="words"><div class="name">${T('Day of the month')}</div><div class="detail">${T('The month runs from this day to the same day next month')}</div></div>
        <span class="count" data-of="payday">${s.payday}</span>${stepBtn('payday', -1, 1, 31, T('A day earlier'), s.payday <= 1)}${stepBtn('payday', 1, 1, 31, T('A day later'), s.payday >= 31)}</div>
        <div class="pad">${seg([{ val: 'before', label: T('Friday before') }, { val: 'after', label: T('Monday after') }, { val: 'none', label: T('Same day') }], s.shift, 'data-act="shift"')}</div></div>
      <p class="hint">${T('When payday falls on a weekend, it moves to the Friday before (or the Monday after). Changing it changes every month\'s weeks.')}</p>
      <div class="sec-head"><h2 class="section">${T('Money')}</h2></div>
      <div class="card"><div class="pad" style="padding-top:16px">
        ${field(T('Currency'), textWell('data-bind="currency" maxlength="3" style="text-transform:uppercase"', s.currency, 'COP'))}
        ${field(T('Debt capacity'), `<label class="well money"><span class="code">%</span><input inputmode="decimal" autocomplete="off" data-bind="capacity" value="${esc(+(s.capacity * 100).toFixed(2))}" placeholder="35"></label>`)}
        <p class="dnote">${T('Debt capacity is what is left of the salary after expenses, times this share: what a new loan could take each month.')}</p>
      </div></div>
      <p class="hint">${T('Your figures stay on this phone, and in your own Google Drive if you turn backups on. Monthwise has no server.')}</p>`;
  }

  // ---------------------------------------------------------------- dialogs
  function findLine(id) { return plan().lines.find((l) => l.id === id); }
  function dialogContent() {
    const d = ui.dialog, p = plan(), s = settings();
    switch (d.type) {
      case 'message':
        return { title: d.title, sub: d.sub || '', body: `<p class="dlg-text">${d.text}</p><div class="actions">${closeBtn(T('OK'))}</div>` };
      case 'confirm':
        return { title: d.title, sub: d.sub || '', body: `<p class="dlg-text">${d.text}</p><div class="actions"><button class="btn" data-act="close">${T('Cancel')}</button><button class="btn lit" data-act="${d.go}">${d.goLabel}</button></div>` };

      case 'line': {
        const l = findLine(d.id);
        if (!l) return null;
        const c = M.computePlan(p, s), m = shownMonth(p);
        const kinds = [{ val: 'fixed', label: T('Amount') }, { val: 'weekly', label: T('Weekly') }, { val: 'link', label: T('Same as') }];
        let body = field(T('Name'), textWell(`data-bind="line-name" data-id="${esc(l.id)}"`, l.name, T('What it is')));
        body += field(T('Kind'), seg(kinds, l.kind, `data-act="line-kind" data-id="${esc(l.id)}"`));
        if (l.kind === 'fixed') {
          const v = l.v || [], f = l.f || [];
          body += `<div class="field"><span class="lbl">${T('Each month')}</span>${seg([{ val: 'n', label: T('Numbers') }, { val: 's', label: T('Sums') }], ui.sums ? 's' : 'n', 'data-act="sums"', 'sm')}</div>
            <div class="field-row"><div class="field">${moneyWell(`data-bind="line-all" data-id="${esc(l.id)}"`, d.all, null, T('Same every month'))}</div>
              <button class="btn" data-act="line-fill" data-id="${esc(l.id)}">${T('All 12')}</button></div>
            <div class="mgrid" style="margin-top:12px">${Array.from({ length: 12 }, (_, i) => `<div class="mcell"><span class="lbl"><span>${esc(monthName(i))}</span><span>${I.n(c.weeks[i], 'wk')}</span></span>${moneyWell(`data-bind="line-v" data-id="${esc(l.id)}" data-m="${i}"`, v[i], f[i])}</div>`).join('')}</div>
            <p class="dnote">${T('Sums work as in a spreadsheet: 1200000+350000, or ROUNDUP(480000+113050,-3). Switch to Sums for a keyboard with + and ×.')}</p>`;
        } else if (l.kind === 'weekly') {
          const w = c.weeks[m], val = c.values[l.id][m];
          body += field(T('Each time'), moneyWell(`data-bind="line-price" data-id="${esc(l.id)}"`, l.price, l.pf));
          body += `<div class="field"><span class="lbl">${T('Times a week')}</span><div class="card stepper" style="background:var(--sunk);border:1px solid var(--edge)"><div class="words"><div class="name">${I.n(l.times, 'time')}</div></div>
            <span class="count" data-of="times">${l.times}</span>${stepBtn('line-times', -1, 0, 14, T('Once less'), l.times <= 0)}${stepBtn('line-times', 1, 0, 14, T('Once more'), l.times >= 14)}</div></div>`;
          body += field(T('Round up'), seg([{ val: 'no', label: T('As it comes') }, { val: 'yes', label: T('To the thousand') }], l.round ? 'yes' : 'no', `data-act="line-round" data-id="${esc(l.id)}"`));
          body += `<div class="result"><span class="math">${esc(monthName(m, 'long'))}: ${l.times} × ${money(l.price)} × ${I.n(w, 'week')}${l.round ? T(', rounded up') : ''}</span><span class="fig">${money(val)}</span></div>`;
          body += field(T('Note'), textWell(`data-bind="line-note" data-id="${esc(l.id)}"`, l.note || '', T('Public transport and a car ride…')));
        } else {
          const others = p.lines.filter((x) => x.id !== l.id && x.kind !== 'link');
          body += `<div class="field"><span class="lbl">${T('The same as')}</span><div class="card list" style="background:var(--sunk);border:1px solid var(--edge)">${others.map((x) =>
            `<button class="row" data-act="line-link" data-id="${esc(l.id)}" data-to="${esc(x.id)}"><span class="words"><span class="name">${esc(x.name)}</span><span class="detail">${T(groupName[x.group])}</span></span>${x.id === l.link ? icon('check', { cls: 'check', w: 2 }) : ''}</button>`).join('')}</div></div>`;
        }
        if (l.group === 'income') body += field(T('Salary'), seg([{ val: 'no', label: T('No') }, { val: 'yes', label: T('Counts as salary') }], l.salary ? 'yes' : 'no', `data-act="line-salary" data-id="${esc(l.id)}"`));
        if (l.group === 'expense') {
          const on = S.spending.tracked.some((t) => M.sameName(t, l.name));
          body += field(T('Spending'), seg([{ val: 'no', label: T('A bill') }, { val: 'yes', label: T('Track a budget') }], on ? 'yes' : 'no', `data-act="line-track" data-id="${esc(l.id)}"`));
        }
        body += field(T('Section'), seg(M.GROUPS.map((g) => ({ val: g, label: T(groupName[g]) })), l.group, `data-act="line-group" data-id="${esc(l.id)}"`, 'sm'));
        body += `<div class="actions">${roundBtn(`data-act="line-up" data-id="${esc(l.id)}"`, 'arrow', T('Move up'))}${roundBtn(`data-act="line-delete" data-id="${esc(l.id)}"`, 'trash', T('Delete this line'))}${closeBtn()}</div>`;
        const yearTotal = c.values[l.id].reduce((a, b) => a + b, 0);
        return { title: l.name || T('New line'), sub: `${T(groupName[l.group])} · ${T('{v} in {y}', { v: money(yearTotal), y: p.year })}`, body, focus: d.isNew ? '[data-bind="line-name"]' : null };
      }

      case 'new-year': {
        const years = S.plans.map((x) => x.year);
        const taken = years.includes(d.year);
        const from = [{ id: '', name: T('The usual lines, empty') }].concat(S.plans.slice().reverse().map((x) => ({ id: x.id, name: T('A copy of {y}', { y: x.year }) })));
        return {
          title: T('New planner'), sub: T('One planner a year; add as many as you like'),
          body: `<div class="card stepper" style="background:var(--sunk);border:1px solid var(--edge)"><div class="words"><div class="name">${T('Year')}</div><div class="detail">${taken ? T('There is a planner for this year already') : T('Its months start on payday')}</div></div>
              <span class="count" data-of="year">${d.year}</span>${stepBtn('new-year', -1, 1990, 2200, T('A year earlier'))}${stepBtn('new-year', 1, 1990, 2200, T('A year later'))}</div>
            <div class="field"><span class="lbl">${T('Start from')}</span><div class="card list" style="background:var(--sunk);border:1px solid var(--edge)">${from.map((x) =>
              `<button class="row" data-act="new-from" data-id="${esc(x.id)}"><span class="words"><span class="name">${esc(x.name)}</span></span>${x.id === d.from ? icon('check', { cls: 'check', w: 2 }) : ''}</button>`).join('')}</div></div>
            <p class="dnote">${T('A copy keeps every line and amount; weekly lines follow the new year\'s weeks.')}</p>
            <div class="actions"><button class="btn" data-act="close">${T('Cancel')}</button><button class="btn lit" data-act="new-create"${taken ? ' disabled' : ''}>${T('Create')}</button></div>`,
        };
      }

      case 'year': {
        const c = M.computePlan(p, s);
        return {
          title: String(p.year), sub: T('{n} lines · left over {v} in the year', { n: p.lines.length, v: money(c.total.surplus) }),
          body: `<div class="card stepper" style="background:var(--sunk);border:1px solid var(--edge)"><div class="words"><div class="name">${T('Year')}</div><div class="detail">${T('Move this planner to another year')}</div></div>
              <span class="count" data-of="plan-year">${p.year}</span>${stepBtn('plan-year', -1, 1990, 2200, T('A year earlier'))}${stepBtn('plan-year', 1, 1990, 2200, T('A year later'))}</div>
            <div class="actions"><button class="btn" data-act="plan-copy">${icon('copy')}${T('Copy to {y}', { y: nextFreeYear(p.year) })}</button></div>
            <div class="actions">${roundBtn('data-act="plan-delete"', 'trash', T('Delete this planner'), S.plans.length < 2)}${closeBtn()}</div>`,
        };
      }

      case 'weeks': {
        const m = shownMonth(p), per = M.period(p.year, m, s), w = M.weeks(p.year, m, s);
        return {
          title: T('Weeks in {m}', { m: monthName(m, 'long') }), sub: esc(range(per)),
          body: `<p class="dlg-text">${T('{m} runs from its payday, {a}, to the next one, {b}. It has {n}: the Sundays in between, as the workbook counted them. Weekly lines multiply by this.', { m: esc(monthName(m, 'long')), a: esc(longDate(per.start)), b: esc(longDate(per.next)), n: I.n(w, 'week') })}</p>
            <p class="dlg-text" style="margin-top:12px">${T('Payday is the {d}; on a weekend it moves as set in Settings.', { d: s.payday })}</p><div class="actions">${closeBtn(T('OK'))}</div>`,
        };
      }

      case 'capacity': {
        const c = M.computePlan(p, s), m = shownMonth(p), mo = c.months[m];
        return {
          title: T('Debt capacity'), sub: esc(monthName(m, 'long')),
          body: `<p class="dlg-text">${T('What is left of the salary after expenses, times {p}: how much a month a new loan could take.', { p: pct(s.capacity) })}</p>
            <div class="result"><span class="math">(${money(mo.salary)} − ${money(mo.expense)}) × ${pct(s.capacity)}</span><span class="fig">${money(mo.capacity)}</span></div>
            <p class="dnote">${T('{p} of the salary. The salary is the income line marked Salary.', { p: pct(mo.capacityPct) })}</p><div class="actions">${closeBtn(T('OK'))}</div>`,
        };
      }

      case 'envelope': {
        const key = ui.periodKey || nowKey(), sp = M.computeSpending(S.data, key), e = sp.envelopes.find((x) => M.sameName(x.name, d.name));
        if (!e) return null;
        const rows = e.entries.slice().reverse().map((x) => `<button class="row" data-act="open" data-dlg="entry" data-id="${esc(x.id)}"><span class="words"><span class="name">${esc(x.note || T('Expense'))}</span><span class="detail">${x.date ? esc(longDate(fromIso(x.date))) : T('No date')}</span></span><span class="value">${money(x.amount)}</span></button>`).join('');
        return {
          title: e.name, sub: T('{spent} of {budget} · {left} left', { spent: money(e.spent), budget: money(e.budget), left: money(e.left) }),
          body: `<div class="field-row"><div class="field"><span class="lbl">${T('Budget this period')}</span>${moneyWell(`data-bind="budget" data-name="${esc(e.name)}"`, e.own ? e.budget : null, null, shown(e.planned || 0))}</div>
              ${e.own ? `<button class="btn" data-act="budget-plan" data-name="${esc(e.name)}">${T('Plan\'s')}</button>` : ''}</div>
            <p class="dnote">${e.planned != null ? T('The planner has {v} for this month.', { v: money(e.planned) }) : T('This expense is not in the planner for this year.')}</p>
            <div class="field"><span class="lbl">${T('Expenses')}</span><div class="card list" style="background:var(--sunk);border:1px solid var(--edge)">${rows || `<div class="row"><span class="words"><span class="detail">${T('Nothing spent yet')}</span></span></div>`}
              <button class="row add" data-act="new-entry" data-name="${esc(e.name)}">${icon('plus', { cls: 'plus' })}<span class="words"><span class="name">${T('Add expense')}</span></span></button></div></div>
            <div class="actions"><button class="btn" data-act="untrack" data-name="${esc(e.name)}">${T('Stop tracking')}</button>${closeBtn()}</div>`,
        };
      }

      case 'entry': {
        const rec = S.period(ui.periodKey || nowKey()), e = rec.entries.find((x) => x.id === d.id);
        if (!e) return null;
        const names = S.spending.tracked;
        return {
          title: d.isNew ? T('New expense') : T('Expense'), sub: esc(e.envelope),
          body: field(T('Amount'), moneyWell(`data-bind="entry-amount" data-id="${esc(e.id)}"`, e.amount || null, null)) +
            field(T('For'), `<div class="card list" style="background:var(--sunk);border:1px solid var(--edge);max-height:220px;overflow-y:auto">${names.map((n) =>
              `<button class="row" data-act="entry-env" data-id="${esc(e.id)}" data-name="${esc(n)}"><span class="words"><span class="name">${esc(n)}</span></span>${M.sameName(n, e.envelope) ? icon('check', { cls: 'check', w: 2 }) : ''}</button>`).join('')}</div>`) +
            field(T('What'), textWell(`data-bind="entry-note" data-id="${esc(e.id)}"`, e.note, T('Lunch, a taxi…'))) +
            field(T('Day'), `<input class="well text" type="date" data-bind="entry-date" data-id="${esc(e.id)}" value="${esc(e.date || '')}">`) +
            `<div class="actions">${roundBtn(`data-act="entry-delete" data-id="${esc(e.id)}"`, 'trash', T('Delete this expense'))}${closeBtn()}</div>`,
          focus: d.isNew ? '[data-bind="entry-amount"]' : null,
        };
      }

      case 'track': {
        const year = (M.keyPeriod(ui.periodKey || nowKey()) || {}).year, pl = M.planFor(S.data, year);
        const lines = pl ? pl.lines.filter((l) => l.group === 'expense' && !S.spending.tracked.some((t) => M.sameName(t, l.name))) : [];
        return {
          title: T('Track an expense'), sub: T('Its budget comes from the {y} planner', { y: year }),
          body: `<div class="card list" style="background:var(--sunk);border:1px solid var(--edge)">${lines.map((l) =>
            `<button class="row" data-act="track" data-name="${esc(l.name)}"><span class="words"><span class="name">${esc(l.name)}</span></span>${icon('plus', { cls: 'chev' })}</button>`).join('') || `<div class="row"><span class="words"><span class="detail">${T('Every expense in the planner is tracked already.')}</span></span></div>`}</div>
            <div class="actions">${closeBtn()}</div>`,
        };
      }

      case 'account': {
        const a = S.balance.accounts.find((x) => x.id === d.id);
        if (!a) return null;
        const kinds = [['spending', 'To spend'], ['savings', 'Savings'], ['credit', 'Card debt'], ['investment', 'Invested']];
        const what = { spending: 'Counts in what you have.', savings: 'Counts in what you have, and as saved.', credit: 'What you owe on it comes off what you have.', investment: "Kept apart: it isn't counted in what you have, but a savings pot can count on it." };
        return {
          title: a.name || T('New account'), sub: T(kindName[a.kind]),
          body: field(T('Name'), textWell(`data-bind="acct-name" data-id="${esc(a.id)}"`, a.name, T('Debit card, cash…'))) +
            field(a.kind === 'credit' ? T('Owed') : T('Balance'), moneyWell(`data-bind="acct-amount" data-id="${esc(a.id)}"`, a.amount, a.f)) +
            field(T('Kind'), seg(kinds.map(([v, l]) => ({ val: v, label: T(l) })), a.kind, `data-act="acct-kind" data-id="${esc(a.id)}"`, 'sm')) +
            `<p class="dnote">${T(what[a.kind])}</p><div class="actions">${roundBtn(`data-act="acct-delete" data-id="${esc(a.id)}"`, 'trash', T('Delete this account'))}${closeBtn()}</div>`,
          focus: d.isNew ? '[data-bind="acct-name"]' : null,
        };
      }

      case 'pot': {
        const b = M.computeBalance(S.data, today()), pc = b.pots.find((x) => x.id === d.id), pot = S.balance.pots.find((x) => x.id === d.id);
        if (!pot || !pc) return null;
        const pl = M.planFor(S.data, today().getFullYear());
        const lines = pl ? pl.lines.filter((l) => l.group === 'saving') : [];
        const extraName = (x) => x.kind === 'account' ? (b.accounts.find((a) => a.id === x.ref) || {}).name || '?' : x.kind === 'fund' ? (b.funds.find((f) => f.id === x.ref) || {}).name || '?' : x.kind === 'salary' ? T('The latest salary') : (x.name || T('An amount'));
        const extras = pc.extras.map((x, i) => `<div class="row"><span class="words"><span class="name">${esc(extraName(x))}</span><span class="detail">${x.kind === 'amount' ? '' : T({ account: 'Account', fund: 'Fund', salary: 'From the salary history' }[x.kind])}</span></span><span class="value">${money(x.value)}</span>${roundBtn(`data-act="extra-delete" data-id="${esc(pot.id)}" data-i="${i}"`, 'close', T('Remove'))}</div>`).join('');
        return {
          title: pot.name || T('New savings pot'), sub: T('By December: {v}', { v: money(pc.estimate) }),
          body: field(T('Name'), textWell(`data-bind="pot-name" data-id="${esc(pot.id)}"`, pot.name, T('Mortgage, a trip…'))) +
            field(T('Saved'), moneyWell(`data-bind="pot-saved" data-id="${esc(pot.id)}"`, pot.saved, pot.f)) +
            `<div class="field"><span class="lbl">${T('Fed by the planner line')}</span><div class="card list" style="background:var(--sunk);border:1px solid var(--edge)">${[{ name: '' }].concat(lines).map((l) =>
              `<button class="row" data-act="pot-line" data-id="${esc(pot.id)}" data-name="${esc(l.name)}"><span class="words"><span class="name">${l.name ? esc(l.name) : T('None')}</span></span>${M.sameName(l.name, pot.line) ? icon('check', { cls: 'check', w: 2 }) : ''}</button>`).join('')}</div></div>
            <div class="field"><span class="lbl">${T('Also counts on')}</span><div class="card list" style="background:var(--sunk);border:1px solid var(--edge)">${extras}
              <button class="row add" data-act="open" data-dlg="extra" data-id="${esc(pot.id)}">${icon('plus', { cls: 'plus' })}<span class="words"><span class="name">${T('Add')}</span></span></button></div></div>
            <div class="result"><span class="math">${T('{saved} saved + {extras} + {toCome} still to come from the planner this year', { saved: money(pc.saved), extras: money(pc.extras.reduce((a, x) => a + x.value, 0)), toCome: money(pc.toCome) })}</span><span class="fig">${money(pc.estimate)}</span></div>
            <div class="actions">${roundBtn(`data-act="pot-delete" data-id="${esc(pot.id)}"`, 'trash', T('Delete this pot'))}${closeBtn()}</div>`,
          focus: d.isNew ? '[data-bind="pot-name"]' : null,
        };
      }

      case 'extra': {
        const b = S.balance;
        const opts = b.accounts.map((a) => ({ kind: 'account', ref: a.id, name: a.name, detail: T('Account') }))
          .concat(b.funds.map((f) => ({ kind: 'fund', ref: f.id, name: f.name, detail: T('Fund') })))
          .concat([{ kind: 'salary', name: T('The latest salary'), detail: T('From the salary history') }, { kind: 'amount', name: T('An amount'), detail: T('Typed in') }]);
        return {
          title: T('Also counts on'), sub: T('Added to the pot\'s year-end estimate'),
          body: `<div class="card list" style="background:var(--sunk);border:1px solid var(--edge)">${opts.map((o) =>
            `<button class="row" data-act="extra-add" data-id="${esc(d.id)}" data-kind="${o.kind}" data-ref="${esc(o.ref || '')}"><span class="words"><span class="name">${esc(o.name)}</span><span class="detail">${o.detail}</span></span>${icon('plus', { cls: 'chev' })}</button>`).join('')}</div>
            <div class="actions">${closeBtn(T('Cancel'))}</div>`,
        };
      }

      case 'extra-amount': {
        const pot = S.balance.pots.find((x) => x.id === d.id), x = pot && pot.extras[d.i];
        if (!x) return null;
        return {
          title: T('An amount'), sub: esc(pot.name),
          body: field(T('Name'), textWell(`data-bind="extra-name" data-id="${esc(pot.id)}" data-i="${d.i}"`, x.name || '', T('A bonus…'))) +
            field(T('Amount'), moneyWell(`data-bind="extra-amount" data-id="${esc(pot.id)}" data-i="${d.i}"`, x.amount, null)) + `<div class="actions">${closeBtn()}</div>`,
          focus: '[data-bind="extra-name"]',
        };
      }

      case 'fund': {
        const f = S.balance.funds.find((x) => x.id === d.id);
        if (!f) return null;
        return {
          title: f.name || T('New fund'), sub: T(fundKind[f.kind]),
          body: field(T('Name'), textWell(`data-bind="fund-name" data-id="${esc(f.id)}"`, f.name, T('Pension fund…'))) +
            field(T('Value'), moneyWell(`data-bind="fund-amount" data-id="${esc(f.id)}"`, f.amount, null)) +
            field(T('Kind'), seg([{ val: 'pension', label: T('Pension') }, { val: 'severance', label: T('Severance') }, { val: 'other', label: T('Other') }], f.kind, `data-act="fund-kind" data-id="${esc(f.id)}"`)) +
            `<div class="actions">${roundBtn(`data-act="fund-delete" data-id="${esc(f.id)}"`, 'trash', T('Delete this fund'))}${closeBtn()}</div>`,
          focus: d.isNew ? '[data-bind="fund-name"]' : null,
        };
      }

      case 'salary': {
        const r = S.balance.salaries.find((x) => x.id === d.id);
        if (!r) return null;
        const hist = M.salaryHistory(S.balance.salaries), h = hist.find((x) => x.id === r.id);
        return {
          title: r.company || T('New salary'), sub: h && h.rise != null ? T('{p} on the one before', { p: `${h.rise >= 0 ? '+' : ''}${(h.rise * 100).toFixed(1)}%` }) : '',
          body: field(T('Company'), textWell(`data-bind="sal-company" data-id="${esc(r.id)}"`, r.company, T('Where'))) +
            field(T('Since'), `<input class="well text" type="date" data-bind="sal-date" data-id="${esc(r.id)}" value="${esc(r.date || '')}">`) +
            field(T('Kind'), seg([{ val: 'no', label: T('Actual') }, { val: 'yes', label: T('Estimate') }], r.est ? 'yes' : 'no', `data-act="sal-est" data-id="${esc(r.id)}"`)) +
            (r.est ? field(T('Rise on the one before'), `<label class="well money"><span class="code">%</span><input inputmode="decimal" autocomplete="off" data-bind="sal-growth" data-id="${esc(r.id)}" value="${esc(+(r.growth * 100).toFixed(2))}" placeholder="10"></label>`) +
              `<div class="result"><span class="math">${T('Estimated')}</span><span class="fig">${money(h ? h.amount : 0)}</span></div>`
              : field(T('Monthly salary'), moneyWell(`data-bind="sal-amount" data-id="${esc(r.id)}"`, r.amount, null))) +
            `<div class="actions">${roundBtn(`data-act="sal-delete" data-id="${esc(r.id)}"`, 'trash', T('Delete'))}${closeBtn()}</div>`,
          focus: d.isNew ? '[data-bind="sal-company"]' : null,
        };
      }

      case 'restore': {
        const info = d.info;
        const when = info.exported ? new Date(info.exported) : info.updated ? new Date(info.updated) : null;
        return {
          title: T('Restore this backup?'), sub: d.source === 'drive' ? T('From Google Drive') : esc(d.name || ''),
          body: `<p class="dlg-text">${T('It replaces everything on this phone with the backup: {plans}.', { plans: info.plans.length ? T('planners for {y}', { y: info.plans.join(', ') }) : T('no planners') })}${when && isFinite(when) ? ' ' + T('Made {when}.', { when: esc(when.toLocaleString(loc(), { dateStyle: 'medium', timeStyle: 'short' })) }) : ''}</p>
            <div class="actions"><button class="btn" data-act="close">${T('Cancel')}</button><button class="btn lit" data-act="restore-go">${T('Restore')}</button></div>`,
        };
      }
    }
    return null;
  }
  const nextFreeYear = (y) => { let n = y + 1; while (S.plans.some((p) => p.year === n)) n++; return n; };

  // ---------------------------------------------------------------- drawing
  function render() {
    morph($('#page-planner'), renderPlanner());
    morph($('#page-spending'), renderSpending());
    morph($('#page-balance'), renderBalance());
    morph($('#page-settings'), renderSettings());
    for (const t of tabOrder) $('#page-' + t).hidden = ui.tab !== t;
    renderTabs();
    renderPill();
    renderDialog();
    placeFrames();
  }
  function renderTabs() {
    const late = backupLate(backupState());
    morph($('#tabbar'), `<div class="tabbar-inner">${tabs.map(([id, name, ic]) =>
      `<button role="tab" class="tab-${id}" data-act="tab" data-tab="${id}" aria-selected="${ui.tab === id}" aria-controls="page-${id}">${icon(ic, { on: ui.tab === id })}<span>${T(name)}</span>${id === 'settings' && late ? '<i class="dot-tab" aria-hidden="true"></i>' : ''}</button>`).join('')}<span class="glide" data-key="glide" aria-hidden="true"></span></div>`);
  }
  function renderPill() {
    let html = '';
    if (!ui.dialog && ui.tab === 'spending' && S.spending.tracked.length) html = `<button class="pill float-pill" data-act="new-entry">${T('Add expense')} ${icon('plus', { w: 2 })}</button>`;
    morph($('#pill-slot'), html);
  }
  function renderDialog() {
    const layer = $('#layer');
    const c = ui.dialog && dialogContent();
    if (!c) {
      if (!layer.hidden) { layer.hidden = true; document.body.style.overflow = ''; if (ui.opener && document.contains(ui.opener)) ui.opener.focus({ preventScroll: true }); }
      ui.dialog = null;
      return;
    }
    const opening = layer.hidden, kind = ui.dialog.type + ':' + (ui.dialog.id || ui.dialog.name || '');
    const swapped = !opening && layer.dataset.kind !== kind;
    layer.dataset.kind = kind;
    $('#dlg-title').textContent = c.title;
    $('#dlg-sub').innerHTML = c.sub || '';
    if (swapped) $('#dlg-body').innerHTML = '';
    morph($('#dlg-body'), c.body);
    if (opening) {
      layer.hidden = false;
      document.body.style.overflow = 'hidden';
    }
    if (opening || swapped) {
      const box = $('.dialog', layer);
      box.scrollTop = 0;
      MO.pageIn(box, 0);
      const first = c.focus && $(c.focus, layer);
      requestAnimationFrame(() => (first || box).focus({ preventScroll: true }));
    }
  }

  // ---------------------------------------------------------------- motion
  const fmt = (v) => money(v);
  /** Pieces starting one after another, `step` apart, that all land together at Motion.SETTLED (1.2 s after the tap). */
  const together = (delay, step) => (i) => MO.SETTLED - delay - i * step;
  function arrive(tab) {
    const page = $('#page-' + tab);
    const h = page && $('.hero', page);
    if (h) MO.boot(h, fmt);
    if (tab === 'planner') { MO.ignite($$('.split .bar span', page), 300, 70, together(300, 70)); growColumns(page); }
    if (tab === 'spending') {
      const tracks = $$('.track span', page), step = Math.min(40, 360 / Math.max(1, tracks.length));
      MO.fill(tracks, 380, step, together(380, step));
    }
  }
  function growColumns(page) {
    $$('.ycol', page).forEach((col, i) => MO.fill($$('span', col), 300 + i * 30, 0, MO.SETTLED - 300 - i * 30));
  }
  function goTo(tab, from) {
    MO.pageIn($('#page-' + tab));
    const btn = $(`#tabbar [data-tab="${tab}"]`);
    if (btn && from !== tab) {
      const box = btn.getBoundingClientRect();
      MO.navigate($('#nav-sweep'), $('#tabbar .glide'), Math.max(0, tabOrder.indexOf(from)), tabOrder.indexOf(tab), tabOrder.length, (box.left + box.width / 2) / window.innerWidth);
    }
    arrive(tab);
  }

  // ---------------------------------------------------------------- changes
  function changed() { S.touch(); render(); }
  function openDialog(spec, opener) {
    ui.opener = opener || document.activeElement;
    ui.dialog = Object.assign({}, spec);
    render();
  }
  function closeDialog() {
    const d = ui.dialog;
    // a new thing left empty goes away again
    if (d && d.isNew) {
      if (d.type === 'line') { const l = findLine(d.id); if (l && !l.name.trim() && M.lineValues(plan(), l, new Array(12).fill(4)).every((v) => !v)) plan().lines = plan().lines.filter((x) => x !== l); }
      if (d.type === 'entry') { const rec = S.period(ui.periodKey || nowKey()); rec.entries = rec.entries.filter((e) => e.id !== d.id || e.amount); }
      if (d.type === 'account') S.balance.accounts = S.balance.accounts.filter((a) => a.id !== d.id || a.name.trim() || a.amount);
      if (d.type === 'pot') S.balance.pots = S.balance.pots.filter((a) => a.id !== d.id || a.name.trim() || a.saved);
      if (d.type === 'fund') S.balance.funds = S.balance.funds.filter((a) => a.id !== d.id || a.name.trim() || a.amount);
      if (d.type === 'salary') S.balance.salaries = S.balance.salaries.filter((a) => a.id !== d.id || a.company.trim() || a.amount);
    }
    ui.dialog = (d && d.back) || null; // back to the dialog this one was opened from, if any
    changed();
  }
  function stepKey(key, d, min, max) {
    const clamp = (v) => Math.max(min, Math.min(max, v));
    const dl = ui.dialog;
    if (key === 'payday') { const n = clamp(settings().payday + d); if (n === settings().payday) return false; settings().payday = n; changed(); return true; }
    if (key === 'line-times') { const l = findLine(dl.id); const n = clamp(l.times + d); if (n === l.times) return false; l.times = n; changed(); return true; }
    if (key === 'new-year') { dl.year = clamp(dl.year + d); render(); return true; }
    if (key === 'plan-year') {
      const p = plan(); let n = p.year + d;
      while (S.plans.some((x) => x.year === n && x !== p)) n += d;
      if (n < min || n > max) return false;
      p.year = n; S.plans.sort((a, b) => a.year - b.year); changed(); return true;
    }
    return false;
  }

  /** The moment a tap began (the finger touching, not the click on lifting), so motion is timed from it. */
  let touch = null;
  document.addEventListener('pointerdown', (e) => { touch = e.isPrimary ? { t: e.timeStamp, el: e.target } : null; }, true);
  function tappedAt(el, e) {
    const t = e && e.timeStamp > 0 ? e.timeStamp : performance.now();
    if (e && e.type === 'click' && touch && el.contains(touch.el) && t - touch.t >= 0 && t - touch.t <= 300) return touch.t;
    return t;
  }

  function pickFile() { $('#import-file').click(); }
  function exportFile() {
    const name = `Monthwise backup ${iso(today())}.json`, text = S.exportJSON();
    if (A() && A().save) { A().save(name, text); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function askRestore(text, source, name) {
    try {
      const info = S.peek(text);
      openDialog({ type: 'restore', text, source, name, info });
    } catch (err) {
      openDialog({ type: 'message', title: T("Couldn't restore"), sub: name || '', text: T("That isn't a Monthwise backup. Save one from Settings, or make one from the workbook with tools/import_workbook.py.") });
    }
  }

  function act(el, e) {
    const a = el.dataset.act, d = ui.dialog, tap = tappedAt(el, e), p = plan();
    const id = el.dataset.id;
    switch (a) {
      case 'tab': {
        const to = el.dataset.tab, from = ui.tab;
        if (d) ui.dialog = null;
        if (from === to) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
        ui.scroll[from] = window.scrollY;
        ui.tab = to;
        render();
        window.scrollTo(0, ui.scroll[to] || 0);
        centreChips(false); placeFrames();
        MO.at(tap, () => goTo(to, from));
        return;
      }
      case 'close': closeDialog(); return;
      case 'open': {
        const dlg = el.dataset.dlg;
        if (dlg === 'new-year') return openDialog({ type: 'new-year', year: nextFreeYear(Math.max(...S.plans.map((x) => x.year))), from: S.plans[S.plans.length - 1].id }, el);
        if (dlg === 'envelope') return openDialog({ type: 'envelope', name: el.dataset.name }, el);
        return openDialog({ type: dlg, id }, el);
      }
      case 'hide-restore': ui.hideRestore = true; delete S.data.fresh; S.save(); render(); return;
      case 'open-plan': {
        if (id === p.id) return;
        S.open(id); ui.month = null;
        render(); centreChips(true);
        MO.at(tap, () => arrive('planner'));
        return;
      }
      case 'month': {
        const m = +el.dataset.m;
        if (m === shownMonth(p)) return;
        ui.month = m;
        render(); centreChips(true);
        MO.at(tap, () => { const h = $('#page-planner .hero'); if (h) MO.countUp($('.hero-total', h), fmt, 0, 700); MO.ignite($$('#page-planner .split .bar span'), 0, 60, 600); });
        return;
      }
      case 'period': ui.periodKey = el.dataset.keyPeriod === nowKey() ? null : el.dataset.keyPeriod; render(); centreChips(true); MO.at(tap, () => arrive('spending')); return;
      case 'step': stepKey(el.dataset.key, +el.dataset.d, +el.dataset.min, +el.dataset.max); return;

      // ---- planners
      case 'new-from': d.from = id; render(); return;
      case 'new-create': {
        const made = S.addPlan(d.year, d.from || null);
        if (!made) return;
        ui.dialog = null; ui.month = null;
        render(); centreChips(true);
        MO.at(tap, () => arrive('planner'));
        return;
      }
      case 'plan-copy': {
        const y = nextFreeYear(p.year);
        S.addPlan(y, p.id); ui.dialog = null; ui.month = null; render(); centreChips(true); MO.at(tap, () => arrive('planner'));
        return;
      }
      case 'plan-delete': return openDialog({ type: 'confirm', title: T('Delete {y}?', { y: p.year }), text: T('Its lines and amounts go. Spending and balance stay.'), go: 'plan-delete-go', goLabel: T('Delete'), back: d }, el);
      case 'plan-delete-go': S.removePlan(p.id); ui.dialog = null; ui.month = null; changed(); return;

      // ---- lines
      case 'add-line': {
        const g = el.dataset.group;
        const l = { id: S.uid(), group: g, name: '', kind: 'fixed', v: new Array(12).fill(0) };
        const last = p.lines.map((x) => x.group).lastIndexOf(g);
        p.lines.splice(last < 0 ? p.lines.length : last + 1, 0, l);
        return openDialog({ type: 'line', id: l.id, isNew: true }, el);
      }
      case 'line-kind': {
        const l = findLine(id), k = el.dataset.val;
        if (l.kind === k) return;
        if (k === 'weekly' && l.price == null) Object.assign(l, { price: 0, times: 1, round: false });
        if (k === 'link' && !l.link) { const first = p.lines.find((x) => x.id !== l.id && x.kind !== 'link'); l.link = first ? first.id : null; }
        l.kind = k; changed(); return;
      }
      case 'sums': ui.sums = el.dataset.val === 's'; render(); return;
      case 'line-fill': {
        const l = findLine(id), v = d.all;
        if (v == null) return;
        l.v = new Array(12).fill(v); delete l.f; d.all = null; changed(); return;
      }
      case 'line-round': findLine(id).round = el.dataset.val === 'yes'; changed(); return;
      case 'line-link': findLine(id).link = el.dataset.to; changed(); return;
      case 'line-salary': findLine(id).salary = el.dataset.val === 'yes' || undefined; changed(); return;
      case 'line-track': {
        const l = findLine(id), on = el.dataset.val === 'yes', t = S.spending.tracked;
        S.spending.tracked = on ? (t.some((x) => M.sameName(x, l.name)) ? t : t.concat([l.name])) : t.filter((x) => !M.sameName(x, l.name));
        changed(); return;
      }
      case 'line-group': findLine(id).group = el.dataset.val; changed(); return;
      case 'line-up': {
        const l = findLine(id), same = p.lines.filter((x) => x.group === l.group), i = same.indexOf(l);
        if (i <= 0) return;
        const j = p.lines.indexOf(same[i - 1]), k = p.lines.indexOf(l);
        p.lines.splice(k, 1); p.lines.splice(j, 0, l); changed(); return;
      }
      case 'line-delete': {
        p.lines = p.lines.filter((x) => x.id !== id);
        for (const x of p.lines) if (x.kind === 'link' && x.link === id) { x.kind = 'fixed'; delete x.link; }
        ui.dialog = null; changed(); return;
      }

      // ---- spending
      case 'new-entry': {
        const name = el.dataset.name || (d && d.type === 'envelope' ? d.name : S.spending.tracked[0]);
        if (!name) return;
        const rec = S.period(ui.periodKey || nowKey());
        const isNow = !ui.periodKey;
        const e = { id: S.uid(), envelope: name, note: '', amount: 0, date: isNow ? iso(today()) : null };
        rec.entries.push(e);
        return openDialog({ type: 'entry', id: e.id, isNew: true, back: d && d.type === 'envelope' ? d : null }, el);
      }
      case 'entry-env': { const rec = S.period(ui.periodKey || nowKey()); const e = rec.entries.find((x) => x.id === id); if (e) e.envelope = el.dataset.name; changed(); return; }
      case 'entry-delete': { const rec = S.period(ui.periodKey || nowKey()); rec.entries = rec.entries.filter((x) => x.id !== id); ui.dialog = d && d.back ? d.back : null; changed(); return; }
      case 'budget-plan': { const rec = S.period(ui.periodKey || nowKey()); delete rec.budgets[el.dataset.name]; changed(); return; }
      case 'track': S.spending.tracked = S.spending.tracked.concat([el.dataset.name]); ui.dialog = null; changed(); return;
      case 'untrack': S.spending.tracked = S.spending.tracked.filter((x) => !M.sameName(x, el.dataset.name)); ui.dialog = null; changed(); return;
      case 'paid': { const rec = S.period(nowKey()), n = el.dataset.name; if (rec.paid[n]) delete rec.paid[n]; else rec.paid[n] = true; changed(); return; }

      // ---- balance
      case 'add': {
        const what = el.dataset.what, b = S.balance, nid = S.uid();
        if (what === 'account') b.accounts.push({ id: nid, name: '', kind: 'spending', amount: 0 });
        if (what === 'pot') b.pots.push({ id: nid, name: '', saved: 0, line: '', extras: [] });
        if (what === 'fund') b.funds.push({ id: nid, name: '', kind: 'pension', amount: 0 });
        if (what === 'salary') b.salaries.push({ id: nid, company: '', date: iso(today()), amount: 0 });
        return openDialog({ type: what, id: nid, isNew: true }, el);
      }
      case 'acct-kind': S.balance.accounts.find((x) => x.id === id).kind = el.dataset.val; changed(); return;
      case 'acct-delete': S.balance.accounts = S.balance.accounts.filter((x) => x.id !== id); for (const pt of S.balance.pots) pt.extras = pt.extras.filter((x) => !(x.kind === 'account' && x.ref === id)); ui.dialog = null; changed(); return;
      case 'pot-line': S.balance.pots.find((x) => x.id === id).line = el.dataset.name; changed(); return;
      case 'pot-delete': S.balance.pots = S.balance.pots.filter((x) => x.id !== id); ui.dialog = null; changed(); return;
      case 'extra-add': {
        const pot = S.balance.pots.find((x) => x.id === id), kind = el.dataset.kind;
        const x = { kind };
        if (el.dataset.ref) x.ref = el.dataset.ref;
        if (kind === 'amount') { x.name = ''; x.amount = 0; }
        pot.extras.push(x);
        ui.dialog = kind === 'amount' ? { type: 'extra-amount', id, i: pot.extras.length - 1, back: { type: 'pot', id } } : { type: 'pot', id };
        changed(); return;
      }
      case 'extra-delete': { const pot = S.balance.pots.find((x) => x.id === id); pot.extras.splice(+el.dataset.i, 1); changed(); return; }
      case 'fund-kind': S.balance.funds.find((x) => x.id === id).kind = el.dataset.val; changed(); return;
      case 'fund-delete': S.balance.funds = S.balance.funds.filter((x) => x.id !== id); ui.dialog = null; changed(); return;
      case 'sal-est': {
        const r = S.balance.salaries.find((x) => x.id === id), on = el.dataset.val === 'yes';
        if (on) { r.est = true; r.growth = r.growth || 0.1; } else { const h = M.salaryHistory(S.balance.salaries).find((x) => x.id === id); r.amount = Math.round(h ? h.amount : r.amount); delete r.est; delete r.growth; }
        changed(); return;
      }
      case 'sal-delete': S.balance.salaries = S.balance.salaries.filter((x) => x.id !== id); ui.dialog = null; changed(); return;

      // ---- settings
      case 'shift': settings().shift = el.dataset.val; changed(); return;
      case 'export': exportFile(); return;
      case 'import': pickFile(); return;
      case 'restore-go': {
        S.restore(d.text);
        ui.dialog = null; ui.month = null; ui.periodKey = null; ui.hideRestore = true;
        render();
        openDialog({ type: 'message', title: T('Restored'), text: T('Everything from the backup is on this phone now.') });
        return;
      }
      case 'backup-connect': if (A()) A().backupConnect(); render(); return;
      case 'backup-disconnect': if (A()) A().backupDisconnect(); render(); return;
      case 'backup-freq': { const st = backupState(); if (A() && st) A().backupSet(el.dataset.val, st.wifiOnly); S.saveNow(); render(); return; }
      case 'backup-net': { const st = backupState(); if (A() && st) A().backupSet(st.frequency, el.dataset.val === 'wifi'); render(); return; }
      case 'backup-now': S.saveNow(); if (A()) A().backupNow(); render(); return;
      case 'backup-restore': if (A()) A().backupRestore(); render(); return;
    }
  }

  /** What a typed field sets. */
  function bind(el) {
    const k = el.dataset.bind, id = el.dataset.id, d = ui.dialog;
    let raw = el.value, v = null, f = null;
    if (el.hasAttribute('data-money')) {
      if (M.isFormula(raw)) { f = raw.trim(); v = M.calc(f); if (!isFinite(v)) v = null; }
      else {
        const caret = el.selectionStart, before = raw.slice(0, caret).replace(/[^0-9.]/g, '').length;
        const g = (raw.trim().startsWith('-') ? '-' : '') + group(raw);
        if (g !== raw) {
          el.value = g;
          let pos = 0, seen = 0;
          while (pos < g.length && seen < before) { if (/[0-9.]/.test(g[pos])) seen++; pos++; }
          el.setSelectionRange(pos, pos);
        }
        v = parse(g);
      }
    }
    const setF = (o, key) => { if (f && v != null) { o[key] = f; } else delete o[key]; };
    const b = S.balance;
    switch (k) {
      case 'line-name': { const l = findLine(id), old = l.name; l.name = raw; if (old.trim()) S.renamed(old, raw.trim()); break; }
      case 'line-note': findLine(id).note = raw; break;
      case 'line-all': d.all = v; render(); return;
      case 'line-v': {
        const l = findLine(id), m = +el.dataset.m;
        l.v = l.v || new Array(12).fill(0);
        if (f && v == null) { (l.f = l.f || new Array(12).fill(null))[m] = f; break; } // a sum still being typed: keep it
        l.v[m] = v || 0;
        if (f) (l.f = l.f || new Array(12).fill(null))[m] = f; else if (l.f) { l.f[m] = null; if (!l.f.some(Boolean)) delete l.f; }
        break;
      }
      case 'line-price': { const l = findLine(id); if (f && v == null) { l.pf = f; break; } l.price = v || 0; if (f) l.pf = f; else delete l.pf; break; }
      case 'budget': { const rec = S.period(ui.periodKey || nowKey()); if (v == null) delete rec.budgets[el.dataset.name]; else rec.budgets[el.dataset.name] = v; break; }
      case 'entry-amount': { const e = S.period(ui.periodKey || nowKey()).entries.find((x) => x.id === id); e.amount = v || 0; break; }
      case 'entry-note': { const e = S.period(ui.periodKey || nowKey()).entries.find((x) => x.id === id); e.note = raw; break; }
      case 'entry-date': { const e = S.period(ui.periodKey || nowKey()).entries.find((x) => x.id === id); e.date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null; break; }
      case 'acct-name': b.accounts.find((x) => x.id === id).name = raw; break;
      case 'acct-amount': { const x = b.accounts.find((y) => y.id === id); if (f && v == null) break; x.amount = v || 0; setF(x, 'f'); break; }
      case 'pot-name': b.pots.find((x) => x.id === id).name = raw; break;
      case 'pot-saved': { const x = b.pots.find((y) => y.id === id); if (f && v == null) break; x.saved = v || 0; setF(x, 'f'); break; }
      case 'extra-name': b.pots.find((x) => x.id === id).extras[+el.dataset.i].name = raw; break;
      case 'extra-amount': b.pots.find((x) => x.id === id).extras[+el.dataset.i].amount = v || 0; break;
      case 'fund-name': b.funds.find((x) => x.id === id).name = raw; break;
      case 'fund-amount': b.funds.find((x) => x.id === id).amount = v || 0; break;
      case 'sal-company': b.salaries.find((x) => x.id === id).company = raw; break;
      case 'sal-date': b.salaries.find((x) => x.id === id).date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null; break;
      case 'sal-amount': b.salaries.find((x) => x.id === id).amount = v || 0; break;
      case 'sal-growth': { const n = parse(raw); b.salaries.find((x) => x.id === id).growth = n == null ? 0 : n / 100; break; }
      case 'currency': { const c = raw.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3); if (c.length === 3) settings().currency = c; break; }
      case 'capacity': { const n = parse(raw); if (n != null && n > 0 && n < 100) settings().capacity = n / 100; break; }
      default: return;
    }
    changed();
  }

  // ---------------------------------------------------------------- events
  /** A light tick under the finger: the phone's own touch feedback in the app, the shortest buzz in a browser. */
  function feel(kind) {
    try {
      if (A() && A().feel) A().feel(kind);
      else if (navigator.vibrate && navigator.userActivation && navigator.userActivation.hasBeenActive) navigator.vibrate(kind === 'tap' ? 8 : 5);
    } catch (err) { /* nothing to vibrate with */ }
  }
  function feelTap(el, e) {
    const sw = el.closest('.seg');
    if ((sw || el.classList.contains('chip') || el.classList.contains('ycol')) && el.getAttribute('aria-pressed') === 'true') return;
    if (el.dataset.act === 'step' && holdFired && e.detail !== 0) return;
    feel(sw ? 'switch' : 'tap');
  }

  let holdTimer = 0, holdFired = false, swallowClick = false;
  document.addEventListener('click', (e) => {
    if (swallowClick) { swallowClick = false; e.preventDefault(); return; }
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.closest('.layer') === null && ui.dialog && el.dataset.act !== 'close') return;
    feelTap(el, e);
    const round = e.target.closest('.btn.round');
    if (round && !round.disabled) MO.ring(round);
    const sw = el.closest('.seg');
    const wasOn = el.getAttribute('aria-pressed') === 'true';
    act(el, e);
    if (sw && sw.isConnected) MO.glint($('.seg-pill', sw));
    const st = el.closest('.strip');
    if (st && st.isConnected && !wasOn) MO.glint($('.strip-frame', st));
  });

  // a switch can be swiped across: the lit frame moves one place towards the swipe
  let swipe = null;
  document.addEventListener('pointerdown', (e) => {
    const sw = e.target.closest && e.target.closest('.seg');
    swipe = sw && e.isPrimary ? { sw, x: e.clientX, y: e.clientY } : null;
  });
  document.addEventListener('pointerup', (e) => {
    if (!swipe) return;
    const { sw, x, y } = swipe;
    swipe = null;
    const dx = e.clientX - x;
    if (Math.abs(dx) < 24 || Math.abs(dx) < Math.abs(e.clientY - y)) return;
    const btns = $$('button', sw), at = btns.findIndex((b) => b.getAttribute('aria-pressed') === 'true');
    const next = btns[Math.max(0, Math.min(btns.length - 1, at + (dx > 0 ? 1 : -1)))];
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 350);
    if (!next || next === btns[at] || next.disabled || (ui.dialog && !sw.closest('.layer'))) return;
    feel('switch');
    act(next, e);
    if (sw.isConnected) MO.glint($('.seg-pill', sw));
  });
  document.addEventListener('pointercancel', () => { swipe = null; });

  // steppers repeat while held
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('[data-act="step"]');
    if (!el || el.disabled || e.button !== 0) return;
    holdFired = false;
    clearTimeout(holdTimer);
    const again = (delay) => { holdTimer = setTimeout(() => { holdFired = true; const live = document.querySelector(`[data-act="step"][data-key="${el.dataset.key}"][data-d="${el.dataset.d}"]`); if (live && !live.disabled && stepKey(live.dataset.key, +live.dataset.d, +live.dataset.min, +live.dataset.max) !== false) { feel('step'); again(70); } }, delay); };
    again(420);
  });
  const stopHold = () => clearTimeout(holdTimer);
  document.addEventListener('pointerup', stopHold);
  document.addEventListener('pointercancel', stopHold);

  document.addEventListener('input', (e) => { if (e.target.dataset && e.target.dataset.bind) bind(e.target); });
  document.addEventListener('keydown', (e) => {
    if (!ui.dialog) return;
    if (e.key === 'Escape') { e.preventDefault(); closeDialog(); return; }
    if (e.key === 'Enter' && e.target.matches('#layer input')) {
      e.preventDefault();
      const inputs = $$('#layer input');
      const i = inputs.indexOf(e.target);
      if (i >= 0 && i < inputs.length - 1) inputs[i + 1].focus(); else closeDialog();
    }
  });

  $('#import-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) askRestore(await file.text(), 'file', file.name);
  });
  window.addEventListener('resize', placeFrames);
  window.addEventListener('pagehide', () => S.saveNow());
  document.addEventListener('visibilitychange', () => { if (document.hidden) S.saveNow(); else render(); });

  // ---------------------------------------------------------------- start
  document.documentElement.lang = I.lang;
  document.title = 'Monthwise';
  for (const [sel, label] of [['#page-planner', 'Planner'], ['#page-spending', 'Spending'], ['#page-balance', 'Balance'], ['#page-settings', 'Settings'], ['#tabbar', 'Pages']]) {
    const el = $(sel); if (el) el.setAttribute('aria-label', T(label));
  }
  render();
  centreChips(false);
  placeFrames();
  MO.pageIn($('#page-' + ui.tab));
  arrive(ui.tab);
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !A()) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is a bonus */ });
  }
  /** The Android back button: closes the dialog, then returns to the planner; false when there is nothing to undo. */
  function back() {
    if (ui.dialog) { closeDialog(); return true; }
    if (ui.tab !== 'planner') { act({ dataset: { act: 'tab', tab: 'planner' }, getAttribute: () => null, contains: () => false }); return true; }
    return false;
  }
  window.MonthApp = {
    render, ui, back,
    /** The Android app's backup changed state (connected, backed up, failed). */
    backupChanged() { render(); },
    /** A backup fetched from Google Drive, to ask about before it replaces what is here. */
    restoreFrom(text) { askRestore(text, 'drive'); },
  };
})();
