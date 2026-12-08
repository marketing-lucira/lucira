/* Lucira Store360 - UI. All scoring comes from store360_engine.js. */
(function () {
  'use strict';
  var E = window.Store360, ALL = window.STORE360_DATA;
  var app = document.getElementById('app');
  if (!ALL || !E) { app.innerHTML = '<div class="banner warn">store360_data.js not found. Run <code>python build_store360_data.py</code> first.</div>'; return; }

  var SECTIONS = [['network', 'Scorecard'], ['store', 'Store detail'], ['daily', 'Daily'], ['inventory', 'Inventory'], ['weekly', 'Weekly & projection'], ['jc', 'JC360'], ['checks', 'Data & checks'], ['insights', 'Key insights']];
  var state = { month: ALL.latest, store: null, metric: 'rev', weeklyScope: 'network', from: null, to: null, role: 'viewer', adminMsg: '', pending: null, sel: [], cmetric: 'rev', tab: 'dash', cmp: 'off' };
  var D, SC;

  // ---------- helpers ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function n1(v) { return v == null || isNaN(v) ? '–' : (Math.round(v * 10) / 10).toFixed(1); }
  function int(v) { return v == null || isNaN(v) ? '–' : Math.round(v).toLocaleString('en-IN'); }
  function lakh(v) { return v == null || isNaN(v) ? '–' : (v < 0 ? '−' : '') + '₹' + (Math.abs(v) / 1e5).toFixed(Math.abs(v) >= 1e7 ? 1 : 2) + ' L'; }
  function pct(v, d) { return v == null || isNaN(v) ? '–' : (v * 100).toFixed(d == null ? 0 : d) + '%'; }
  function day(d) { return d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }) : '–'; }
  function val(r, v) { return v == null ? '–' : r.unit === 'inr' ? lakh(v) : r.unit === 'pct' ? n1(v) + '%' : r.unit === 'rating' ? Number(v).toFixed(2) : int(v); }
  function statusChip(s) {
    var c = { 'Strong': 'good', 'On Track': 'good', 'Needs Attention': 'warn', 'Off Track': 'crit', 'Under Review': 'crit', 'In progress': 'info', 'Provisional': 'warn', 'Not rated': 'neutral' }[s] || 'neutral';
    var icon = { good: '●', warn: '▲', crit: '■', info: '◔', neutral: '○' }[c];
    return '<span class="chip ' + c + '">' + icon + ' ' + esc(s) + '</span>';
  }
  function paceChip(p) {
    if (p == null) return '<span class="muted">–</span>';
    var c = p >= 1 ? 'good' : p >= 0.85 ? 'warn' : 'crit';
    return '<span class="chip ' + c + '">' + (p >= 1 ? '● ' : p >= 0.85 ? '▲ ' : '■ ') + pct(p) + ' of pace</span>';
  }
  function meter(frac, mark) {
    var w = Math.max(0, Math.min(1, frac || 0)) * 100;
    return '<div class="meter" title="' + pct(frac) + ' of target"><i style="width:' + w + '%"></i>' + (mark != null ? '<b style="left:' + Math.min(100, mark * 100) + '%" title="where pace should be"></b>' : '') + '</div>';
  }
  function insight(html) { return '<div class="insight">' + html + '</div>'; }
  function storePills() {
    return '<div class="pills">' + D.stores.map(function (s) { return '<button data-store="' + s.id + '" class="' + (s.id === state.store ? 'on' : '') + '">' + esc(s.name) + '</button>'; }).join('') + '</div>';
  }
  function row(sc, key) { return sc.rows.filter(function (r) { return r.key === key; })[0]; }
  function gapText(g) {
    var r = g.row;
    if (r.type === 'cumulative') return '<b>' + esc(r.label) + '</b>: ' + val(r, r.actual) + ' vs ' + val(r, r.expected) + ' expected by now — short by <b>' + val(r, r.shortfall) + '</b> (' + n1(g.lost) + ' pts at risk)';
    if (r.key === 'calls') return '<b>Calling</b>: ' + int(r.actual) + ' credited of ' + int(r.target) + ' possible (' + n1(g.lost) + ' pts lost)';
    return '<b>' + esc(r.label) + '</b>: ' + val(r, r.actual) + ' vs ' + (r.targetText || val(r, r.target)) + ' (' + n1(g.lost) + ' pts lost)';
  }

  // ---------- load a month ----------
  // Months the page can show (oldest first). Only the current and previous month come with the page; the rest are
  // fetched from /api/month/<YYYY-MM> the first time a month or a date range needs them.
  var AVAIL = (ALL.available && ALL.available.length ? ALL.available : Object.keys(ALL.months)).slice().sort();
  var MIN_DAY = AVAIL[0] + '-01', MAX_DAY = ALL.months[ALL.latest].meta.data_through;
  var fetching = {};
  function monthName(m) { return new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }); }
  function monthsBetween(from, to) { return AVAIL.filter(function (m) { return m >= from.slice(0, 7) && m <= to.slice(0, 7); }); }
  function ensureMonths(list, done) {      // load every month in list, then call done(error or null)
    var miss = list.filter(function (m) { return !ALL.months[m]; });
    if (!miss.length) { done(null); return; }
    state.loading = 'Loading ' + miss.map(monthName).join(', ') + '…'; render();
    Promise.all(miss.map(function (m) {
      if (!fetching[m]) fetching[m] = fetch('/api/month/' + m, { credentials: 'same-origin' }).then(function (r) {
        return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; });
      }).then(function (j) { ALL.months[m] = j; delete fetching[m]; }, function (e) { delete fetching[m]; throw new Error(monthName(m) + ': ' + e.message); });
      return fetching[m];
    })).then(function () { state.loading = ''; done(null); }, function (e) { state.loading = ''; done(e); });
  }
  function header() {
    var m = D.meta, label = D.parts ? monthName(D.parts[0].meta.month) + ' – ' + monthName(D.parts[D.parts.length - 1].meta.month)
      : new Date(m.month_start + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    document.getElementById('hdrSub').textContent = label + ' · data through ' + day(m.data_through) + (m.closed ? ' · month closed' : ' · month in progress');
    document.getElementById('hdrFresh').textContent = 'Built ' + m.generated_at;
  }
  function useData(d) {
    D = d;
    if (!state.store || !D.stores.some(function (x) { return x.id === state.store; })) state.store = D.stores[0].id;
    header();
  }
  function load() {                        // one whole month, month to date
    useData(ALL.months[state.month]);
    state.from = null; state.to = null; applyPreset('mtd'); rescore();
  }
  function selectMonth(m) {
    ensureMonths([m], function (err) {
      if (err) { state.loadErr = 'Could not load ' + err.message; render(); return; }
      state.loadErr = ''; state.month = m; load(); render();
    });
  }
  // Any date range, inside one month or across several: the months it touches are loaded and joined.
  function setRange(from, to) {
    if (from < MIN_DAY) from = MIN_DAY;
    if (to > MAX_DAY) to = MAX_DAY;
    if (from > to) from = to;
    var list = monthsBetween(from, to);
    ensureMonths(list, function (err) {
      if (err) { state.loadErr = 'Could not load ' + err.message; render(); return; }
      state.loadErr = '';
      list = list.filter(function (m) { return ALL.months[m]; });
      state.month = list[list.length - 1];
      useData(list.length > 1 ? E.mergeMonths(list.map(function (m) { return ALL.months[m]; })) : ALL.months[state.month]);
      state.from = from; state.to = to; render();
    });
  }

  function visibleStores() { return state.sel.length ? D.stores.filter(function (x) { return state.sel.indexOf(x.id) >= 0; }) : D.stores; }
  function lakhShort(v) { return v == null || isNaN(v) ? '–' : '₹' + (v / 1e5).toFixed(1) + 'L'; }
  // small "vs same days last month" line
  function cmp(cur, prev, f) {
    if (prev == null || cur == null) return '';
    if (!prev) return '<div class="cmp muted">last month ' + f(prev) + '</div>';
    var d = (cur - prev) / Math.abs(prev), up = d >= 0;
    return '<div class="cmp ' + (up ? 'up' : 'down') + '">' + (up ? '▲ ' : '▼ ') + Math.abs(d * 100).toFixed(0) + '% vs ' + f(prev) + '</div>';
  }
  // small projection line: green when the month-end projection reaches the target, red when it does not
  function projLine(proj, target, f) {
    if (proj == null || !target) return '';
    var ok = proj >= target;
    return '<div class="cmp ' + (ok ? 'up' : 'down') + '"><b>' + (ok ? '✔' : '✖') + ' Proj ' + f(proj) + '</b> (' + pct(proj / target) + ')</div>';
  }
  function inr(v) { return v == null || isNaN(v) ? '–' : '₹' + Math.round(v).toLocaleString('en-IN'); }
  // walk-in conversion: green from 60% and above (config walkin_conversion_green), red below
  function convChip(c) {
    if (c == null) return '<span class="muted">–</span>';
    var g = (D.config && D.config.walkin_conversion_green) || 0.6;
    return '<span class="chip ' + (c >= g ? 'good' : 'crit') + '"><b>' + pct(c) + '</b></span>';
  }
  function atvCell(atv, target, prevAtv) {
    if (atv == null) return '<span class="muted">–</span>';
    var chip = target ? '<span class="chip ' + (atv >= target ? 'good' : 'crit') + '"><b>' + inr(atv) + '</b></span>' : '<b>' + inr(atv) + '</b>';
    return chip + (target ? '<div class="small muted">target ' + inr(target) + '</div>' : '<div class="small muted">no ATV target</div>') + (prevAtv ? cmp(atv, prevAtv, inr) : '');
  }
  function attChip(att, pace) {
    if (att == null) return '<span class="muted">–</span>';
    var c = pace == null ? 'neutral' : pace >= 1 ? 'good' : pace >= 0.85 ? 'warn' : 'crit';
    return '<span class="chip ' + c + '">' + pct(att) + '</span>';
  }
  function cmpName() { return state.cmp === 'week' ? 'Previous period' : 'Same days last month'; }
  function rescore() {
    D.cmpMode = state.cmp;
    SC = {}; D.stores.forEach(function (x) { SC[x.id] = E.scoreStore(D, x.id, { from: state.from, to: state.to }); });
  }

  // ---------- Scorecard (all stores) ----------
  function fmtTalk(sec) {
    if (sec == null || isNaN(sec)) return '–';
    sec = Math.round(sec); var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), q = sec % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m + ':' + (q < 10 ? '0' : '') + q;
  }
  function bigChip(att, cls) { return att == null ? '<span class="muted">–</span>' : '<span class="chip big ' + cls + '">' + pct(att) + '</span>'; }
  function walkCls(att) { var g = (D.config && D.config.walkin_conversion_green) || 0.6; return att >= g ? 'good' : 'crit'; }

  function gbpFor(x) { var f = null; (D.gbp || []).forEach(function (g) { if (x.codes && x.codes.indexOf(g.store_code) >= 0) f = g; }); return f; }
  function ratingChip(r) { var bands = (D.config && D.config.google_rating_bands) || [[4.7, 3], [4.5, 2], [4.2, 1]]; return '<span class="chip big ' + (r >= bands[0][0] ? 'good' : r >= bands[1][0] ? 'warn' : 'crit') + '">★ ' + r.toFixed(2) + '</span>'; }
  function googleCells(x) {
    var g = gbpFor(x); if (!g || g.average_rating == null) return '<td class="n"><span class="muted">–</span></td>';
    return '<td class="n">' + ratingChip(g.average_rating) + '<div class="small muted">' + int(g.review_count || 0) + ' reviews</div></td>';
  }
  function googleTotal(vs) {
    var rv = 0, w = 0, rs = 0;
    vs.forEach(function (x) { var g = gbpFor(x); if (g && g.average_rating != null) { rv += g.review_count || 0; w += g.average_rating * (g.review_count || 0); rs++; } });
    return rs && rv ? '<td class="n">' + ratingChip(w / rv) + '<div class="small muted">' + int(rv) + ' reviews</div></td>' : '<td class="n"></td>';
  }
  function amplyCell(a, tgt) {
    if (!a) return '<span class="muted">–</span>';
    var t = tgt || 95, cls = a.avg >= t ? 'good' : a.avg >= t - 10 ? 'warn' : 'crit';
    return bigChip(a.avg / 100, cls) + '<div class="small muted">' + a.days + ' day' + (a.days > 1 ? 's' : '') + '</div>';
  }
  function amplyAvg(vs) {
    var n = 0, s = 0, d = 0;
    vs.forEach(function (x) { var a = SC[x.id].block.amply; if (a) { n++; s += a.avg; d += a.days; } });
    return n ? { avg: s / n, days: Math.round(d / n), score: null } : null;
  }
  function viewActivities() {
    var log = D.activity_log; if (!log) return '';
    var tgt = {}; D.stores.forEach(function (x) { var t = D.targets.filter(function (q) { return q.store_id === x.id && q.metric === 'activities'; })[0]; tgt[x.id] = t && typeof t.target_value === 'number' ? t.target_value : 8; });
    var names = {}; D.stores.forEach(function (x) { names[x.id] = x.name; });
    var h = '<div class="card"><h3>Store activities <small>only completed events count · WIP and proposed are listed but not counted</small></h3><div class="tw"><table class="compact"><thead><tr><th>Store</th><th class="n">Completed</th><th class="n">Target</th><th class="n">Achievement</th><th class="n">Not counted</th></tr></thead><tbody>';
    D.stores.forEach(function (x) {
      var done = log.filter(function (a) { return a.store_id === x.id && a.is_completed; }).length, other = log.filter(function (a) { return a.store_id === x.id && !a.is_completed; }).length, t = tgt[x.id];
      h += '<tr><td><b>' + esc(x.name) + '</b></td><td class="n"><b>' + done + '</b></td><td class="n">' + t + '</td><td class="n">' + bigChip(t ? done / t : null, t && done / t >= 1 ? 'good' : done / t >= 0.5 ? 'warn' : 'crit') + '</td><td class="n muted">' + other + '</td></tr>';
    });
    h += '</tbody></table></div>';
    if (log.length) {
      h += '<div class="tw" style="margin-top:12px;max-height:320px;overflow:auto"><table class="compact"><thead><tr><th>Date</th><th>Store</th><th>Activity</th><th>Organized from</th><th>Organizer</th><th class="n">Footfall</th><th class="n">Cost</th><th>Status</th></tr></thead><tbody>' + log.map(function (a) {
        return '<tr><td>' + day(a.d) + '</td><td>' + esc(a.store || names[a.store_id] || '') + '</td><td>' + esc(a.activity_name || '') + '</td><td>' + esc(a.organized_from || '') + '</td><td>' + esc(a.organizer || '') + '</td><td class="n">' + (a.footfall == null ? '–' : int(a.footfall)) + '</td><td class="n">' + (a.cost == null ? '–' : int(a.cost)) + '</td><td>' + (a.is_completed ? '<span class="chip good">Completed</span>' : '<span class="chip neutral">' + esc(a.completion_status || a.status || 'Not completed') + '</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    } else h += '<div class="muted small" style="margin-top:8px">No activities logged for this month yet.</div>';
    return h + '<div class="small muted" style="margin-top:8px">Source: ds_imputed_reporting.store_activity_log. Target is 8 completed activities per store per month. Update it with the Store activity import below.</div></div>';
  }
  function viewAmplyDaily() {
    var rg = E.clampRange(D, state.from, state.to), ad = D.amply_daily || {};
    var stores = D.stores.filter(function (x) { return ad[x.id]; }); if (!stores.length) return '';
    var days = {}; stores.forEach(function (x) { Object.keys(ad[x.id]).forEach(function (d) { if (d >= rg.from && d <= rg.to) days[d] = 1; }); });
    days = Object.keys(days).sort(); if (!days.length) return '';
    var t = (D.config && D.config.amply_target) || 95;
    function c(v) { return v == null ? '<td class="n muted">–</td>' : '<td class="n"><span class="chip ' + (v >= t ? 'good' : v >= t - 10 ? 'warn' : 'crit') + '">' + v.toFixed(0) + '%</span></td>'; }
    var h = '<div class="card"><h3>Amply day by day <small>Completion Rate per store · green from ' + t + '%</small></h3><div class="tw"><table class="compact"><thead><tr><th>Date</th>' + stores.map(function (x) { return '<th class="n">' + esc(x.name) + '</th>'; }).join('') + '</tr></thead><tbody>';
    days.slice().reverse().forEach(function (d) {
      h += '<tr><td>' + new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }) + '</td>' + stores.map(function (x) { var q = ad[x.id][d]; return c(q ? q.rate : null); }).join('') + '</tr>';
    });
    h += '<tr class="total"><td>Average of days</td>' + stores.map(function (x) { var a = E.amplyRange(D, x.id, rg); return c(a ? a.avg : null); }).join('') + '</tr></tbody></table></div><div class="small muted" style="margin-top:8px">Source: Amply export, column Completion Rate, one value per store per day. Score for the month = simple average of these days. Bangalore in the export is mapped to Malleshwaram; Kondapur, Somajiguda and Total rows are ignored.</div></div>';
    return h;
  }
  // MTO pending cells: backlog since the start date (all months) with this month shown underneath
  function mtoCells(ids, b) {
    function td(html, cls) { return '<td' + (cls ? ' class="' + cls + '"' : '') + '>' + html + '</td>'; }
    var mb = E.mtoBacklog(D, Array.isArray(ids) ? ids : [ids]);
    if (!mb) return td('<b>' + int(b.mtoOpenDocs) + '</b><div class="small muted">of ' + int(b.mtoDocs) + ' booked</div>', 'n') + td('<b>' + lakh(b.mtoOpen) + '</b><div class="small muted">of ' + lakh(b.mtoBooked) + ' booked</div>', 'n');
    return td('<b>' + int(mb.docs) + '</b><div class="small muted">this month ' + int(b.mtoOpenDocs) + '</div>', 'n') + td('<b>' + lakh(mb.net) + '</b><div class="small muted">this month ' + lakh(b.mtoOpen) + '</div>', 'n');
  }
  // totals over the selected stores
  function sumBlocks(vs) {
    var T = { target: 0, rts: 0, ret: 0, billed: 0, mtoOpen: 0, mtoBooked: 0, mtoDocs: 0, mtoOpenDocs: 0, orders: 0, walkins: 0, ev: 0, inv: 0, qty: 0, calls: 0, conn: 0, talk: 0,
      pBilled: 0, pRts: 0, pOrders: 0, pWalk: 0, hasPrev: false, wT: 0, wExp: 0, expected: 0, projRev: 0, projWalk: 0, atvN: 0, oT: 0, oExp: 0, callT: 0, atvW: 0, atvWn: 0, atvAll: true };
    vs.forEach(function (x) {
      var sc = SC[x.id], b = sc.block, rv = row(sc, 'revenue'), ft = row(sc, 'footfall'), iv = sc.inventory;
      T.target += b.target || 0; T.rts += b.rts; T.ret += b.ret; T.billed += b.billed; T.mtoOpen += b.mtoOpen; T.mtoBooked += b.mtoBooked; T.mtoDocs += b.mtoDocs || 0; T.mtoOpenDocs += b.mtoOpenDocs || 0;
      T.orders += b.orders; T.walkins += b.walkins; T.ev += b.eventsRemoved; T.inv += iv.sellValue || 0; T.qty += iv.pieces || 0; T.calls += b.calls || 0; T.conn += b.connected || 0; T.talk += b.talk || 0;
      var od = row(sc, 'orders'), cl = row(sc, 'calls'); T.oT += od.target || 0; T.oExp += od.expected || 0; T.callT += cl.target || 0;
      if (b.atvTarget && od.expected) { T.atvW += b.atvTarget * od.expected; T.atvWn += od.expected; } else T.atvAll = false;
      T.wT += ft.target || 0; T.wExp += ft.expected || 0; T.expected += rv.expected || 0; T.projRev += rv.projected || 0; T.projWalk += ft.projected || 0;
      if (b.prev) { T.hasPrev = true; T.pBilled += b.prev.rev; T.pRts += b.prev.rts; T.pOrders += b.prev.inv; T.pWalk += b.prev.visits; }
    });
    return T;
  }

  // ---------- Dashboard: score cards ----------
  function viewTiles() {
    var vs = visibleStores(), rg = E.clampRange(D, state.from, state.to), pr = E.prevRange(D, rg), T = sumBlocks(vs);
    var RV = E.reviewTotals(D, vs.map(function (x) { return x.id; }), rg.from, rg.to), MB = E.mtoBacklog(D, vs.map(function (x) { return x.id; }));
    var h = '', rl = rg.from === D.meta.month_start ? 'MTD' : day(rg.from) + ' to ' + day(rg.to);
    function mtd(label, exp, act, f) { return exp ? '<div class="mtd"><b>' + label + ' ' + f(exp) + '</b>' + (act != null ? ' · done ' + f(act) + ' = <b>' + pct(act / exp) + '</b>' : '') + '</div>' : ''; }
    if (!D.meta.closed) h += '<div class="banner">Month in progress: scores show <b>earned points out of available points</b> and the final band is held back until month end and until every input and target is in (see <a href="#" data-tabgo="checks">Data &amp; checks</a>). Range: <b>' + dayName(rg.from) + ' ' + day(rg.from) + ' to ' + dayName(rg.to) + ' ' + day(rg.to) + '</b>' + (pr ? ' · compared with ' + pr.label + ' (' + day(pr.from) + ' to ' + day(pr.to) + ')' : '') + '.</div>';
    var wgreen = (D.config && D.config.walkin_conversion_green) || 0.6;
    function tile(k, v, sub, cls, st) {
      var lab = st === true ? '<div class="stat">Controlled / On Track</div>' : st === false ? '<div class="stat">Critical / Below Target</div>' : '';
      return '<div class="tile ' + (cls || '') + (st === true ? ' ok' : st === false ? ' bad' : '') + '"><div class="k">' + k + ib(k) + '</div><div class="v">' + v + '</div><div class="s">' + sub + '</div>' + lab + '</div>';
    }
    h += '<div class="grid tiles">' +
      (T.expected
        ? tile('Target (' + rl + ')', lakh(T.expected), vs.length + ' store' + (vs.length > 1 ? 's' : '') + '<div class="mtd"><b>' + new Date(D.meta.month_start + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) + ' month target ' + lakh(T.target) + '</b></div>', 't1')
        : tile('Target (month)', lakh(T.target), vs.length + ' store' + (vs.length > 1 ? 's' : ''), 't1')) +
      tile('Billed (RTS − returns)', lakh(T.billed), (T.target ? pct(T.billed / T.target) + ' of target' : '') + (T.expected ? ' · ' + paceChip(T.billed / T.expected) : '') + (T.hasPrev ? cmp(T.billed, T.pBilled, lakh) : '') + mtd('Should be ' + rl, T.expected, T.billed, lakh), 't1', T.expected ? T.billed / T.expected >= 1 : undefined) +
      tile('MTD sales achievement', T.expected ? pct(T.billed / T.expected) : '–', 'Target: 100% · ' + rl, 't1', T.expected ? T.billed / T.expected >= 1 : undefined) +
      tile('RTS', lakh(T.rts), 'Delivered and billed' + (T.hasPrev ? cmp(T.rts, T.pRts, lakh) : ''), 't1') +
      tile('Returns', lakh(T.ret), 'Billed returns', 't1') +
      tile('Orders', int(T.orders), 'RTS invoices above ₹0' + (T.hasPrev ? cmp(T.orders, T.pOrders, int) : '') + mtd('Should be ' + rl, T.oExp, T.orders, function (v) { return int(Math.round(v)); }), 't2', T.oExp ? T.orders / T.oExp >= 1 : undefined) +
      tile('AOV', inr(T.orders ? T.billed / T.orders : null), 'Billed ÷ orders' + (T.hasPrev && T.pOrders ? cmp(T.billed / T.orders, T.pBilled / T.pOrders, inr) : '') + (T.atvAll && T.atvWn ? mtd('Target', T.atvW / T.atvWn, T.orders ? T.billed / T.orders : null, inr) : ''), 't2', T.atvAll && T.atvWn && T.orders ? T.billed / T.orders >= T.atvW / T.atvWn : undefined) +
      (T.wExp
        ? tile('Walk-in target (' + rl + ')', int(Math.round(T.wExp)), vs.length + ' store' + (vs.length > 1 ? 's' : '') + '<div class="mtd"><b>' + new Date(D.meta.month_start + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) + ' month target ' + int(T.wT) + '</b></div>', 't2')
        : tile('Walk-in target', int(T.wT), 'Month target', 't2')) +
      tile('Walk-ins', int(T.walkins), int(T.ev) + ' event walk-ins removed' + (T.hasPrev ? cmp(T.walkins, T.pWalk, int) : '') + mtd('Should be ' + rl, T.wExp, T.walkins, function (v) { return int(Math.round(v)); }), 't2', T.wExp ? T.walkins / T.wExp >= 1 : undefined) +
      tile('Buyer reviews', RV ? (RV.customers ? bigChip(RV.reviews / RV.customers, 'good') : '–') : '–', RV ? int(RV.reviews) + ' Google reviews ÷ ' + int(RV.customers) + ' unique customers · ' + rl + (D.gbp_reviews_asof && D.gbp_reviews_asof < rg.to ? '<div class="mtd">Review feed updated till <b>' + day(D.gbp_reviews_asof) + '</b></div>' : '') : 'No review data for these stores', 't2') +
      tile('Walk-in conversion', T.walkins ? bigChip(T.orders / T.walkins, walkCls(T.orders / T.walkins)) : '–', 'Orders ÷ walk-ins · green from 60%<div class="mtd"><b>Target 60%</b>' + (T.walkins ? ' · now <b>' + pct(T.orders / T.walkins) + '</b>' : '') + '</div>', 't2', T.walkins ? T.orders / T.walkins >= wgreen : undefined) +
      tile('MTO pending', MB ? lakh(MB.net) : lakh(T.mtoOpen), MB ? int(MB.docs) + ' orders booked since ' + day(MB.from) + ', not yet billed' + (MB.oldest ? ' · oldest ' + day(MB.oldest) : '') + '<div class="mtd">Booked this month: <b>' + lakh(T.mtoOpen) + '</b> · ' + int(T.mtoOpenDocs) + ' orders</div>' : int(T.mtoOpenDocs) + ' orders booked, not yet billed', 't3') +
      tile('Live inventory', lakh(T.inv), int(T.qty) + ' pcs · selling value · PP Inventory Margin tab', 't4') +
      tile('Calls dialled', int(T.calls), int(T.conn) + ' connected (' + (T.calls ? pct(T.conn / T.calls) : '–') + ')' + mtd('Target ' + rl, T.callT, T.calls, int), 't5', T.callT ? T.calls / T.callT >= 1 : undefined) +
      tile('Talk time', fmtTalk(T.talk), 'FreJun, answered calls', 't5') + '</div>';
    return h;
  }

  // ---------- Dashboard: store wise table (first column frozen, scroll sideways) ----------
  function viewStoreTable() {
    var vs = visibleStores(), T = sumBlocks(vs), wg = (D.config && D.config.walkin_conversion_green) || 0.6;
    function td(html, cls) { return '<td' + (cls ? ' class="' + cls + '"' : '') + '>' + html + '</td>'; }
    var notSet = '<span class="chip neutral">○ Not set</span>';
    var h = '<div class="card"><h3>Store wise <small>click a store for its score and detail · scroll sideways, the Store column stays fixed</small></h3><div class="tw"><table class="compact frozen"><thead>' +
      '<tr class="grp"><th rowspan="2" class="stick">Store</th><th colspan="3" class="g1">Revenue</th><th colspan="3" class="g2">Walk-ins</th><th colspan="2" class="g3">Orders</th><th colspan="3" class="g4">AOV</th><th colspan="2" class="g5">MTO</th><th class="g6">Inventory</th><th class="g6">Amply</th><th class="g2">Google</th><th colspan="3" class="g7">FreJun calls</th></tr>' +
      '<tr><th class="n">Target</th><th class="n">RTS</th><th class="n">Conv %</th><th class="n">Walk-in target</th><th class="n">Walk-ins</th><th class="n">Ach %</th><th class="n">Order count</th><th class="n">Conv %</th><th class="n">AOV target</th><th class="n">AOV</th><th class="n">Conv %</th><th class="n">MTO pending orders (since 1 Jul)</th><th class="n">MTO pending value (since 1 Jul)</th><th class="n">Live inventory</th><th class="n">Completion %</th><th class="n">Rating</th><th class="n">Calls dialled</th><th class="n">Connected</th><th class="n">Talk time</th></tr></thead><tbody>';
    vs.forEach(function (x) {
      var sc = SC[x.id], b = sc.block, rv = row(sc, 'revenue'), ft = row(sc, 'footfall'), iv = sc.inventory;
      var wAtt = ft.target ? b.walkins / ft.target : null, aAtt = b.atvTarget && b.atv ? b.atv / b.atvTarget : null;
      h += '<tr class="click" data-open="' + x.id + '"><td class="stick"><b>' + esc(x.name) + '</b></td>' +
        td(b.target == null ? notSet : lakh(b.target) + '<div class="small muted">' + (b.targetStatus === 'uploaded' ? 'Excel upload' : 'default') + '</div>', 'n') +
        td('<b>' + lakh(b.billed) + '</b><div class="small muted">RTS ' + lakhShort(b.rts) + ' − returns ' + lakhShort(-b.ret) + '</div>', 'n') +
        td((b.target ? bigChip(b.billed / b.target, rv.pace == null ? 'neutral' : rv.pace >= 1 ? 'good' : rv.pace >= 0.85 ? 'warn' : 'crit') : '–') + projLine(rv.projected, rv.target, lakh), 'n') +
        td(ft.target == null ? notSet : ft.expected != null ? int(ft.expected) + '<div class="small muted">month target ' + int(ft.target) + '</div>' : int(ft.target), 'n') +
        td('<b>' + int(b.walkins) + '</b><div class="small muted" title="' + int(b.walkinLog) + ' came through the walk-in log; ' + int(b.buyersNotLogged) + ' more bought but were not in the log">' + int(b.walkinLog) + ' in log + ' + int(b.buyersNotLogged) + ' buyers</div>', 'n') +
        td((wAtt == null ? '–' : bigChip(wAtt, walkCls(wAtt))) + projLine(ft.projected, ft.target, int), 'n') +
        td('<b>' + int(b.orders) + '</b>', 'n') +
        td((b.conversion == null ? '–' : bigChip(b.conversion, walkCls(b.conversion))) + '<div class="small muted">orders ÷ walk-ins</div>', 'n') +
        td(b.atvTarget ? inr(b.atvTarget) : notSet, 'n') +
        td(b.atv == null ? '–' : '<b>' + inr(b.atv) + '</b>', 'n') +
        td(aAtt == null ? '–' : bigChip(aAtt, aAtt >= 1 ? 'good' : 'crit') + '<div class="cmp ' + (aAtt >= 1 ? 'up' : 'down') + '">' + pct(Math.abs(1 - aAtt)) + (aAtt >= 1 ? ' above' : ' below') + ' target<br>(' + (aAtt >= 1 ? '+' : '−') + inr(Math.abs(b.atv - b.atvTarget)) + ')</div>', 'n') +
        mtoCells(x.id, b) +
        td('<b>' + lakh(iv.sellValue) + '</b><div class="small muted">' + int(iv.pieces) + ' pcs</div>', 'n') +
        td(amplyCell(b.amply, row(sc, 'amply').target), 'n') +
        googleCells(x) +
        td('<b>' + int(b.calls) + '</b>', 'n') +
        td(int(b.connected) + '<div class="small muted">' + (b.calls ? pct(b.connected / b.calls) : '–') + ' of dialled</div>', 'n') +
        td('<b>' + fmtTalk(b.talk) + '</b>', 'n') + '</tr>';
    });
    var tAtv = T.orders ? T.billed / T.orders : null, wAttT = T.wT ? T.walkins / T.wT : null;
    h += '<tr class="total"><td class="stick">' + (vs.length === D.stores.length ? 'Network' : 'Selected stores') + '</td>' +
      td(lakh(T.target), 'n') + td('<b>' + lakh(T.billed) + '</b><div class="small muted">RTS ' + lakhShort(T.rts) + ' − returns ' + lakhShort(-T.ret) + '</div>', 'n') +
      td((T.target ? bigChip(T.billed / T.target, T.expected ? (T.billed / T.expected >= 1 ? 'good' : T.billed / T.expected >= 0.85 ? 'warn' : 'crit') : 'neutral') : '–') + projLine(T.projRev, T.target, lakh), 'n') +
      td(T.wExp ? int(Math.round(T.wExp)) + '<div class="small muted">month target ' + int(T.wT) + '</div>' : int(T.wT), 'n') + td('<b>' + int(T.walkins) + '</b>', 'n') + td((wAttT == null ? '–' : bigChip(wAttT, walkCls(wAttT))) + projLine(T.projWalk, T.wT, int), 'n') +
      td('<b>' + int(T.orders) + '</b>', 'n') + td(T.walkins ? bigChip(T.orders / T.walkins, walkCls(T.orders / T.walkins)) : '–', 'n') +
      td('', 'n') + td(tAtv == null ? '–' : '<b>' + inr(tAtv) + '</b>', 'n') + td('', 'n') +
      mtoCells(vs.map(function (x) { return x.id; }), { mtoOpenDocs: T.mtoOpenDocs, mtoOpen: T.mtoOpen }) +
      td('<b>' + lakh(T.inv) + '</b><div class="small muted">' + int(T.qty) + ' pcs</div>', 'n') +
      td(amplyCell(amplyAvg(vs), null), 'n') +
      googleTotal(vs) +
      td('<b>' + int(T.calls) + '</b>', 'n') + td(int(T.conn) + '<div class="small muted">' + (T.calls ? pct(T.conn / T.calls) : '–') + ' of dialled</div>', 'n') + td('<b>' + fmtTalk(T.talk) + '</b>', 'n') + '</tr>';
    h += '</tbody></table></div><div class="small muted" style="margin-top:8px">RTS = billed (RTS − returns), GST included. Conv % under Revenue = billed ÷ target with the month-end projection beneath (✔ green reaches the target, ✖ red falls short). Walk-ins: Ach % = walk-ins ÷ walk-in target, green from ' + Math.round(wg * 100) + '%; walk-ins = log entries with events taken out plus buyers not in the log. Order count Conv % = orders ÷ walk-ins, green from ' + Math.round(wg * 100) + '%. AOV = billed ÷ orders. MTO = booked orders and their value, with the part not yet billed. Live inventory = PP Inventory Margin tab (cost, latest). FreJun: calls dialled by the store login, connected = answered over 30 s, talk time = all answered calls.</div></div>';
    return h;
  }

  // ---------- Dashboard: breakup of every table column, store by store ----------
  var PAL = ['#7A5754', '#0D4F8B', '#1B7A3E', '#C9A227', '#8E4A57', '#3D405B', '#2E9CA6', '#B76E79'];
  function storeColor(id) { for (var i = 0; i < D.stores.length; i++) if (D.stores[i].id === id) return PAL[i % PAL.length]; return '#8B7774'; }
  function donutSvg(parts, top, sub) {
    var R = 54, C = 2 * Math.PI * R, tot = 0, off = 0;
    parts.forEach(function (p) { tot += p.v > 0 ? p.v : 0; });
    var svg = '<svg viewBox="0 0 140 140" width="150" height="150" role="img"><circle cx="70" cy="70" r="' + R + '" fill="none" stroke="#EFE4DE" stroke-width="20"/>';
    if (tot > 0) parts.forEach(function (p) {
      if (!(p.v > 0)) return;
      var len = p.v / tot * C;
      svg += '<circle cx="70" cy="70" r="' + R + '" fill="none" stroke="' + p.color + '" stroke-width="20" stroke-dasharray="' + Math.max(0, len - 1.6) + ' ' + (C - Math.max(0, len - 1.6)) + '" stroke-dashoffset="' + (-off) + '" transform="rotate(-90 70 70)"><title>' + esc(p.name) + ' · ' + pct(p.v / tot) + '</title></circle>';
      off += len;
    });
    return svg + '<text x="70" y="67" text-anchor="middle" font-size="15" font-weight="700" fill="#2B1F20">' + top + '</text><text x="70" y="85" text-anchor="middle" font-size="10.5" fill="#8B7774">' + sub + '</text></svg>';
  }
  function breakCard(c) {
    var tot = 0; c.items.forEach(function (i) { tot += i.v > 0 && c.donut ? i.v : 0; });
    var rows = c.items.map(function (i) {
      var w = i.att == null ? 0 : Math.max(0, Math.min(1, i.att)) * 100;
      return '<div class="brow"><i class="bdot" style="background:' + i.color + '"></i><span class="bname">' + esc(i.name) + '</span><span class="bval">' + i.txt + '</span>' +
        '<span class="bshare">' + (c.donut && tot > 0 && i.v > 0 ? pct(i.v / tot) : '') + '</span>' +
        (i.att != null ? '<div class="bbar"><i style="width:' + w + '%;background:' + i.attColor + '"></i></div><span class="bpct" style="color:' + i.attColor + '">' + pct(i.att) + '</span>' : '') +
        (i.small ? '<span class="bsmall">' + i.small + '</span>' : '') + '</div>';
    }).join('');
    return '<div class="bcard" style="--accent:' + c.accent + '"><div class="bhead"><span class="bico">' + c.icon + '</span><div><b>' + c.title + '</b><small>' + c.sub + '</small></div><div class="btotal">' + c.total + '<small>' + (c.totalSub || '') + '</small></div></div>' +
      '<div class="bbody">' + (c.donut ? '<div class="bdonut">' + donutSvg(c.items.map(function (i) { return { v: i.v, color: i.color, name: i.name }; }), c.centerTop || '', c.centerSub || '') + '</div>' : '') + '<div class="blist">' + rows + '</div></div></div>';
  }
  function viewBreakup() {
    var vs = visibleStores(), T = sumBlocks(vs), GREEN = '#1B7A3E', RED = '#B3261E', AMBER = '#B7791F', wg = (D.config && D.config.walkin_conversion_green) || 0.6;
    function paceCol(p) { return p == null ? '#0D4F8B' : p >= 1 ? GREEN : p >= 0.85 ? AMBER : RED; }
    function items(fn) { return vs.map(function (x) { var sc = SC[x.id], o = fn(sc, sc.block, sc.inventory); o.name = x.name; o.color = storeColor(x.id); return o; }); }
    var cards = [];
    cards.push(breakCard({ icon: '💰', title: 'Revenue', sub: 'Billed (RTS − returns) by store', accent: '#7A5754', donut: true, total: lakh(T.billed), totalSub: T.target ? pct(T.billed / T.target) + ' of ' + lakh(T.target) : '', centerTop: lakhShort(T.billed), centerSub: 'billed',
      items: items(function (sc, b) { var rv = row(sc, 'revenue'); return { v: b.billed, txt: lakh(b.billed), target: b.target, att: b.target ? b.billed / b.target : null, attColor: paceCol(rv.pace), small: b.target ? 'target ' + lakh(b.target) + (rv.projected != null ? ' · ' + (rv.projected >= b.target ? '✔' : '✖') + ' projection ' + lakhShort(rv.projected) : '') : 'no target' }; }) }));
    cards.push(breakCard({ icon: '🚶', title: 'Walk-ins', sub: 'Events removed · green from ' + Math.round(wg * 100) + '%', accent: '#0D4F8B', donut: true, total: int(T.walkins), totalSub: T.wT ? pct(T.walkins / T.wT) + ' of ' + int(T.wT) : '', centerTop: int(T.walkins), centerSub: 'walk-ins',
      items: items(function (sc, b) { var ft = row(sc, 'footfall'), a = ft.target ? b.walkins / ft.target : null; return { v: b.walkins, txt: int(b.walkins), att: a, attColor: a != null && a >= wg ? GREEN : RED, small: ft.target ? 'target ' + int(ft.target) + (ft.projected != null ? ' · ' + (ft.projected >= ft.target ? '✔' : '✖') + ' projection ' + int(ft.projected) : '') : 'no target' }; }) }));
    cards.push(breakCard({ icon: '🧾', title: 'Orders', sub: 'RTS invoices above ₹0', accent: '#8E4A57', donut: true, total: int(T.orders), totalSub: 'invoices', centerTop: int(T.orders), centerSub: 'orders',
      items: items(function (sc, b) { var od = row(sc, 'orders'); return { v: b.orders, txt: int(b.orders), att: od.target ? b.orders / od.target : null, attColor: paceCol(od.pace), small: od.target ? 'target ' + int(od.target) + (od.projected != null ? ' · ' + (od.projected >= od.target ? '✔' : '✖') + ' projection ' + int(od.projected) : '') : '' }; }) }));
    cards.push(breakCard({ icon: '🔁', title: 'Walk-in conversion', sub: 'Orders ÷ walk-ins · green from ' + Math.round(wg * 100) + '%', accent: '#2E9CA6', donut: false, total: T.walkins ? pct(T.orders / T.walkins) : '–', totalSub: 'network',
      items: items(function (sc, b) { return { v: b.conversion || 0, txt: b.conversion == null ? '–' : pct(b.conversion), att: b.conversion, attColor: b.conversion != null && b.conversion >= wg ? GREEN : RED, small: int(b.orders) + ' orders / ' + int(b.walkins) + ' walk-ins' }; }) }));
    cards.push(breakCard({ icon: '💎', title: 'AOV', sub: 'Billed ÷ orders against the AOV target', accent: '#C9A227', donut: false, total: inr(T.orders ? T.billed / T.orders : null), totalSub: 'network',
      items: items(function (sc, b) { var a = b.atvTarget && b.atv ? b.atv / b.atvTarget : null; return { v: b.atv || 0, txt: inr(b.atv), att: a, attColor: a != null && a >= 1 ? GREEN : RED, small: b.atvTarget ? 'target ' + inr(b.atvTarget) + ' · ' + (a >= 1 ? 'above' : 'below') + ' by ' + pct(Math.abs(1 - a)) : 'no AOV target' }; }) }));
    cards.push(breakCard({ icon: '🛠️', title: 'MTO', sub: 'Booked value · part not yet billed', accent: '#3D405B', donut: true, total: lakh(T.mtoBooked), totalSub: int(T.mtoDocs) + ' orders', centerTop: lakhShort(T.mtoBooked), centerSub: 'booked',
      items: items(function (sc, b) { return { v: b.mtoBooked, txt: lakh(b.mtoBooked), small: int(b.mtoDocs) + ' orders · ' + int(b.mtoOpenDocs) + ' pending (' + lakh(b.mtoOpen) + ')' }; }) }));
    cards.push(breakCard({ icon: '📦', title: 'Live inventory', sub: 'PP Inventory Margin tab · selling value, latest', accent: '#1B7A3E', donut: true, total: lakh(T.inv), totalSub: int(T.qty) + ' pcs', centerTop: lakhShort(T.inv), centerSub: 'stock',
      items: items(function (sc, b, iv) { return { v: iv.sellValue || 0, txt: lakh(iv.sellValue), small: int(iv.pieces) + ' pcs' }; }) }));
    cards.push(breakCard({ icon: '📞', title: 'Calls dialled', sub: 'FreJun · connected = answered over 30 s', accent: '#B76E79', donut: true, total: int(T.calls), totalSub: int(T.conn) + ' connected', centerTop: int(T.calls), centerSub: 'calls',
      items: items(function (sc, b) { return { v: b.calls || 0, txt: int(b.calls), small: int(b.connected) + ' connected' + (b.calls ? ' (' + pct(b.connected / b.calls) + ')' : '') }; }) }));
    cards.push(breakCard({ icon: '⏱️', title: 'Talk time', sub: 'FreJun · all answered calls', accent: '#B76E79', donut: true, total: fmtTalk(T.talk), totalSub: 'HH:MM:SS', centerTop: fmtTalk(T.talk).slice(0, 5), centerSub: 'hh:mm',
      items: items(function (sc, b) { return { v: b.talk || 0, txt: fmtTalk(b.talk), small: b.connected ? 'avg ' + fmtTalk((b.talk || 0) / Math.max(1, b.connected)) + ' per connected call' : '' }; }) }));
    return '<h2 class="subh">Breakup by store</h2><div class="bgrid">' + cards.join('') + '</div>';
  }

  // ---------- Dashboard: line chart ----------
  function viewTrend() {
    var vs = visibleStores(), rg = E.clampRange(D, state.from, state.to), m = state.cmetric;
    var ser = E.trendSeries(D, vs.map(function (x) { return x.id; }), m, rg.to);
    var fmt = m === 'rev' ? lakhShort : int, label = { rev: 'Revenue (billed)', ord: 'Orders (RTS invoices)', walk: 'Walk-ins' }[m];
    var W = 1000, H = 350, L = 60, R = 124, T = 24, B = 34, N = ser.N, ok = ser.hasTarget && ser.projection != null && ser.projection >= ser.target;
    var pc = ok ? '#1B7A3E' : '#B3261E', max = Math.max(ser.target || 0, ser.projection || 0, ser.actual || 0, 1) * 1.1;
    function X(i) { return L + (W - L - R) * i / (N - 1); }
    function Y(v) { return T + (H - T - B) * (1 - v / max); }
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Cumulative target, achievement and projection">';
    for (var g = 0; g <= 4; g++) { var gv = max * g / 4; svg += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(gv) + '" y2="' + Y(gv) + '" stroke="rgba(122,87,84,.14)"/><text x="' + (L - 8) + '" y="' + (Y(gv) + 4) + '" text-anchor="end" font-size="11" fill="#8B7774">' + fmt(gv) + '</text>'; }
    ser.points.forEach(function (p, i) { if (i % 3 === 0 || i === N - 1) svg += '<text x="' + X(i) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="11" fill="#8B7774">' + Number(p.d.slice(8)) + '</text>'; });
    var lastI = -1; ser.points.forEach(function (p, i) { if (p.actual != null) lastI = i; });
    if (ser.hasTarget) svg += '<polyline fill="none" stroke="#8B7774" stroke-width="2.2" stroke-dasharray="7 5" points="' + ser.points.map(function (p, i) { return X(i) + ',' + Y(p.target); }).join(' ') + '"/>';
    if (lastI >= 0) {
      svg += '<polyline fill="none" stroke="#0D4F8B" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" points="' + ser.points.slice(0, lastI + 1).map(function (p, i) { return X(i) + ',' + Y(p.actual); }).join(' ') + '"/>';
      if (lastI < N - 1 && ser.projection != null) svg += '<line x1="' + X(lastI) + '" y1="' + Y(ser.actual) + '" x2="' + X(N - 1) + '" y2="' + Y(ser.projection) + '" stroke="' + pc + '" stroke-width="3" stroke-dasharray="2 6" stroke-linecap="round"/>';
      svg += '<circle cx="' + X(lastI) + '" cy="' + Y(ser.actual) + '" r="5" fill="#0D4F8B" stroke="#FFFCFA" stroke-width="2"/><text x="' + X(lastI) + '" y="' + (Y(ser.actual) - 12) + '" text-anchor="middle" font-size="12.5" font-weight="700" fill="#0D4F8B">' + fmt(ser.actual) + '</text>';
    }
    var yt = ser.hasTarget ? Y(ser.target) : null, yp = ser.projection != null ? Y(ser.projection) : null;
    if (yt != null && yp != null && Math.abs(yt - yp) < 16) yp = yt + (yp >= yt ? 16 : -16);
    if (yt != null) svg += '<text x="' + (W - R + 8) + '" y="' + (yt + 4) + '" font-size="12.5" font-weight="700" fill="#5E4B49">Target ' + fmt(ser.target) + '</text>';
    if (yp != null) svg += '<text x="' + (W - R + 8) + '" y="' + (yp + 4) + '" font-size="12.5" font-weight="700" fill="' + pc + '">' + (ok ? '✔ ' : '✖ ') + 'Proj ' + fmt(ser.projection) + '</text>';
    var cw = (W - L - R) / (N - 1);
    ser.points.forEach(function (p, i) {
      svg += '<rect x="' + (X(i) - cw / 2) + '" y="' + T + '" width="' + cw + '" height="' + (H - T - B) + '" fill="transparent"><title>' + day(p.d) + (p.day != null ? ' · day ' + fmt(p.day) : '') + (p.actual != null ? ' · achieved ' + fmt(p.actual) : '') + (ser.hasTarget ? ' · target pace ' + fmt(p.target) : '') + '</title></rect>';
    });
    svg += '</svg>';
    return '<div class="card"><h3>Target vs achievement vs projection <small>month to ' + day(rg.to) + ' · ' + (vs.length === D.stores.length ? 'all stores' : vs.map(function (x) { return esc(x.name); }).join(', ')) + ' · cumulative</small></h3><div class="pills">' +
      [['rev', 'Revenue'], ['ord', 'Orders'], ['walk', 'Walk-ins']].map(function (q) { return '<button data-cm="' + q[0] + '" class="' + (m === q[0] ? 'on' : '') + '">' + q[1] + '</button>'; }).join('') + '</div>' +
      '<div class="legend2"><span><i style="background:#8B7774"></i>Target pace</span><span><i style="background:#0D4F8B"></i>Achieved</span><span><i style="background:' + pc + '"></i>Projection (' + (ok ? 'reaches the target ✔' : 'short of the target ✖') + ')</span><span class="muted">' + label + (ser.hasTarget ? '' : ' · no target set for these stores') + '</span></div>' + svg + '</div>';
  }

  // ---------- Score tab ----------
  function achRow(label, att, color, sub) {
    var w = att == null ? 0 : Math.max(0, Math.min(1, att)) * 100;
    return '<div class="achrow"><div class="achlab">' + label + '</div><div class="achbar"><i style="width:' + w + '%;background:' + color + '"></i></div><div class="achpct" style="color:' + (att == null ? '#8B7774' : color) + '">' + (att == null ? '–' : pct(att)) + '</div><div class="achsub">' + sub + '</div></div>';
  }
  function viewScore() {
    var vs = visibleStores(), BLUE = '#0D4F8B', GREEN = '#1B7A3E', RED = '#B3261E', h = '';
    h += '<div class="card"><h3>Store scores <small>earned points out of available · inventory deduction · status · click a store for its detail</small></h3><div class="tw"><table class="compact"><thead><tr><th>Store</th><th class="n">Score earned / available</th><th class="n">Inventory deduction</th><th class="n">Score so far</th><th class="n">Projection</th><th>Status</th><th>Top gaps</th></tr></thead><tbody>';
    vs.forEach(function (x) {
      var sc = SC[x.id];
      h += '<tr class="click" data-store="' + x.id + '"><td><b>' + esc(x.name) + '</b></td><td class="n"><b>' + n1(sc.earned) + '</b> / ' + sc.available + '</td><td class="n">' + (sc.deduction == null ? '<span class="chip neutral">○ Pending</span>' : sc.deduction > 0 ? '−' + n1(sc.deduction) : '0.0') + '</td><td class="n"><b>' + n1(sc.running) + '</b></td><td class="n">' + (sc.unallocated ? '–' : n1(sc.projectedFinal)) + '</td><td>' + statusChip(sc.status) + '</td><td class="small">' + (sc.gaps.slice(0, 3).map(function (g) { return esc(g.label) + ' (' + n1(g.lost) + ')'; }).join('<br>') || '–') + '</td></tr>';
    });
    h += '</tbody></table></div></div>';

    h += '<h2 class="subh">Achievement against target</h2><div class="achgrid">';
    vs.forEach(function (x) {
      var sc = SC[x.id], b = sc.block, rv = row(sc, 'revenue'), od = row(sc, 'orders'), ft = row(sc, 'footfall');
      var rAtt = b.target ? b.billed / b.target : null, oAtt = od.target ? b.orders / od.target : null, wAtt = ft.target ? b.walkins / ft.target : null, aAtt = b.atvTarget && b.atv ? b.atv / b.atvTarget : null;
      var rc = rv.pace == null ? BLUE : rv.pace >= 1 ? GREEN : rv.pace >= 0.85 ? '#B7791F' : RED;
      h += '<div class="achcard" data-store="' + x.id + '"><div class="achhead"><b>' + esc(x.name) + '</b>' + statusChip(sc.status) + '</div>' +
        '<div class="achscore"><span class="big">' + n1(sc.earned) + '</span> / ' + sc.available + ' pts' + (sc.deduction == null ? ' · deduction pending' : ' · net ' + n1(sc.running) + ' after −' + n1(sc.deduction)) + '</div>' +
        achRow('Revenue · billed ÷ target', rAtt, rc, lakh(b.billed) + ' of ' + (b.target ? lakh(b.target) : 'no target') + (rv.projected != null && b.target ? ' · ' + (rv.projected >= b.target ? '✔' : '✖') + ' projection ' + lakhShort(rv.projected) : '')) +
        achRow('Walk-ins ÷ target', wAtt, wAtt != null ? (wAtt >= 0.6 ? GREEN : RED) : RED, int(b.walkins) + ' of ' + (ft.target ? int(ft.target) : 'no target') + (ft.projected != null && ft.target ? ' · ' + (ft.projected >= ft.target ? '✔' : '✖') + ' projection ' + int(ft.projected) : '')) +
        achRow('Walk-in conversion · orders ÷ walk-ins', b.conversion, b.conversion != null && b.conversion >= 0.6 ? GREEN : RED, int(b.orders) + ' orders / ' + int(b.walkins) + ' walk-ins · green from 60%') +
        achRow('Orders ÷ order target', oAtt, BLUE, int(b.orders) + ' of ' + (od.target ? int(od.target) : 'no target') + ' orders') +
        achRow('AOV ÷ target', aAtt, aAtt != null && aAtt >= 1 ? GREEN : RED, inr(b.atv) + (b.atvTarget ? ' vs ' + inr(b.atvTarget) + ' · ' + pct(Math.abs(1 - aAtt)) + (aAtt >= 1 ? ' above' : ' below') + ' target' : ' · no AOV target')) + '</div>';
    });
    h += '</div>';
    h += '<h2 class="subh">Store detail · ' + esc(SC[state.store].store.name) + '</h2>' + storePills() + viewStore();
    return h;
  }

  function viewInsights() {
    var vs = visibleStores(), rated = vs.filter(function (x) { return !x.group; }), rg = E.clampRange(D, state.from, state.to);
    if (!rated.length) return '<div class="card"><span class="muted">Select at least one rated store.</span></div>';
    var T = { billed: 0, ev: 0, walk: 0, buy: 0, pB: 0, hasPrev: false }, expected = 0, projT = 0, tgtT = 0;
    rated.forEach(function (x) { var b = SC[x.id].block, rv = row(SC[x.id], 'revenue'); T.billed += b.billed; T.ev += b.eventsRemoved; T.walk += b.walkins; T.buy += b.buyVisits; expected += rv.expected || 0; projT += rv.projected || 0; tgtT += rv.target || 0; if (b.prev) { T.hasPrev = true; T.pB += b.prev.rev; } });
    var byPace = rated.slice().sort(function (a, b) { return (row(SC[b.id], 'revenue').pace || 0) - (row(SC[a.id], 'revenue').pace || 0); });
    var willHit = rated.filter(function (x) { var r = row(SC[x.id], 'revenue'); return r.projected != null && r.target && r.projected >= r.target; });
    var ded = rated.filter(function (x) { return SC[x.id].deduction > 0; }).sort(function (a, b) { return SC[b.id].deduction - SC[a.id].deduction; });
    var pend = rated.filter(function (x) { return SC[x.id].inventory.result.pending; });
    var ins = insight('<b>Revenue pace</b>: billed <b>' + lakh(T.billed) + '</b> against ' + lakh(expected) + ' expected for this range (<b>' + pct(expected ? T.billed / expected : null) + '</b>).' + (T.hasPrev && T.pB ? ' That is <b>' + (T.billed >= T.pB ? '▲ ' : '▼ ') + Math.abs((T.billed - T.pB) / T.pB * 100).toFixed(0) + '%</b> against the same days last month.' : ''));
    ins += insight('<b>Projection</b>: at this run rate the stores close the month at <b>' + lakh(projT) + '</b> (' + pct(tgtT ? projT / tgtT : null) + ' of ' + lakh(tgtT) + '). <b>' + willHit.length + ' of ' + rated.length + '</b> stores are on track to hit their target' + (willHit.length ? ': ' + willHit.map(function (x) { return esc(x.name); }).join(', ') : '') + '.');
    ins += insight('<b>Best and weakest store</b>: ' + esc(byPace[0].name) + ' <b>' + pct(row(SC[byPace[0].id], 'revenue').pace) + '</b> of pace; ' + esc(byPace[byPace.length - 1].name) + ' <b>' + pct(row(SC[byPace[byPace.length - 1].id], 'revenue').pace) + '</b>.');
    ins += insight('<b>Walk-ins</b>: <b>' + int(T.walk) + '</b> in the range after taking out <b>' + int(T.ev) + '</b> event / activity walk-ins; <b>' + pct(T.walk ? T.buy / T.walk : null) + '</b> of them bought' + (D.freshness.walkin_log < rg.to ? '. The walk-in log stops on <b>' + day(D.freshness.walkin_log) + '</b>, later days count only buyers.' : '.'));
    if (ded.length) ins += insight('<b>Inventory deduction</b>: <b>' + ded.length + ' store' + (ded.length > 1 ? 's' : '') + '</b> above the ceiling; largest is ' + esc(ded[0].name) + ' at <b>−' + n1(SC[ded[0].id].deduction) + ' pts</b>.');
    if (pend.length) ins += insight('<b>Provisional</b>: ' + pend.map(function (x) { return esc(x.name); }).join(', ') + ' have fewer than six complete months of sales, so the deduction is pending.');
    return '<div class="card"><h3>✦ Key Insights</h3>' + ins + '</div>';
  }

  // ---------- Store detail ----------
  function viewStore() {
    var sc = SC[state.store], inv = sc.inventory, b = sc.block, h = '', showCmp = !!sc.block.prev;
    if (sc.underReview) h += '<div class="banner warn"><b>Under Review.</b> ' + sc.exceptions.filter(function (x) { return x.material && x.status !== 'resolved'; }).map(function (x) { return esc(x.type) + ': ' + esc(x.description) + ' — owner ' + esc(x.owner) + ', due ' + esc(x.due); }).join(' · ') + '</div>';
    h += '<div class="hero">' +
      '<div class="tile"><div class="k">Base score</div><div class="v">' + n1(sc.earned) + ' <small>/ ' + sc.available + ' available</small></div><div class="s">' + (100 - sc.available) + ' points have no data or no target yet</div></div>' +
      '<div class="tile"><div class="k">Inventory deduction</div><div class="v">' + (sc.deduction == null ? 'Pending' : '−' + n1(sc.deduction)) + '</div><div class="s">' + (inv.result.pending ? esc(inv.result.reason) : inv.result.excess > 0 ? lakh(inv.result.excess) + ' (' + pct(inv.result.excessPct) + ') over the ceiling' : 'Stock is within the ceiling') + '</div></div>' +
      '<div class="tile"><div class="k">' + (sc.publishable ? 'Final score' : 'Score so far') + '</div><div class="v">' + n1(sc.running) + (sc.publishable ? '' : ' <small>/ ' + sc.available + '</small>') + '</div><div class="s">' + (sc.publishable ? 'Band: ' + esc(sc.band) : sc.unallocated ? 'Not rated until targets are allocated' : 'Final band held back · projection ' + n1(sc.projectedFinal)) + '</div></div>' +
      '<div class="tile"><div class="k">Status</div><div class="v" style="font-size:20px;margin:8px 0">' + statusChip(sc.status) + '</div><div class="s">' + sc.elapsedDays + ' of ' + sc.tradingDays + ' trading days in the range</div></div></div>';

    h += '<div class="two"><div class="card"><h3>Top gaps</h3>' + (sc.gaps.length ? '<ul class="gaps">' + sc.gaps.slice(0, 4).map(function (g) { return '<li>' + gapText(g) + '</li>'; }).join('') + '</ul>' : '<span class="muted">No gap against pace.</span>') + '</div>' +
      '<div class="card"><h3>Waiting on</h3><ul>' + sc.pendingInputs.map(function (q) { return '<li><b>' + esc(q.label) + '</b> (' + q.weight + ' pts): ' + q.why + '</li>'; }).join('') + sc.provisionalReasons.map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + (sc.pendingInputs.length + sc.provisionalReasons.length ? '' : '<li class="muted">Nothing pending.</li>') + '</ul></div></div>';

    h += '<div class="card"><h3>11 metrics and weights <small>total 100 points · actual, target, attainment, weight, earned points, source refresh, owner</small></h3><div class="tw"><table><thead><tr><th>Metric</th><th class="n">Weight</th><th class="n">Actual</th><th class="n">Target</th>' + (showCmp ? '<th class="n">' + esc(cmpName()) + '</th>' : '') + '<th>Attainment</th><th class="n">Earned</th><th>Pace</th><th>Source refresh</th><th>Owner</th></tr></thead><tbody>';
    sc.rows.forEach(function (r) {
      var tgt = r.targetText ? r.targetText : r.key === 'calls' ? (r.target == null ? '100 / day' : int(r.target) + ' possible') : r.target == null ? '<span class="chip neutral">○ Not set</span>' : val(r, r.target) + (r.targetStatus === 'proposed' ? ' <span class="muted small">proposed</span>' : '');
      var act = r.actual == null ? '<span class="chip crit">■ ' + (r.srcMsg ? 'Not found' : 'No data') + '</span>' : val(r, r.actual);
      h += '<tr><td><b>' + esc(r.label) + '</b><div class="small muted">' + esc(r.source) + (r.note ? '<br>' + esc(r.note) : '') + '</div>' + (r.srcMsg ? '<div class="small" style="color:var(--crit);margin-top:3px">' + esc(r.srcMsg) + '</div>' : '') + '</td><td class="n">' + r.weight + '</td><td class="n">' + act + '</td><td class="n">' + tgt + '</td>' + (showCmp ? '<td class="n">' + (r.prevActual == null ? '<span class="muted">–</span>' : val(r, r.prevActual) + (r.actual != null && r.prevActual ? cmp(r.actual, r.prevActual, function (v) { return val(r, v); }) : '')) + '</td>' : '') +
        '<td>' + (r.available ? pct(r.attain) + meter(r.attain, r.type === 'cumulative' ? ((r.expected && r.target) ? r.expected / r.target : sc.paceFrac) : null) : '<span class="muted">–</span>') + '</td>' +
        '<td class="n">' + (r.available ? '<b>' + n1(r.earned) + '</b>' : '<span class="muted">n/a</span>') + '</td>' +
        '<td>' + (r.type === 'cumulative' && r.available ? paceChip(r.pace) + '<div class="small muted">month-end run rate ' + val(r, r.projected) + '</div>' : '<span class="muted">–</span>') + '</td>' +
        '<td class="small">' + (r.refresh ? day(r.refresh) : '<span class="muted">not connected</span>') + '</td><td class="small">' + esc(r.owner) + '</td></tr>';
    });
    h += '<tr class="total"><td>Total</td><td class="n">100</td><td></td><td></td><td></td>' + (showCmp ? '<td></td>' : '') + '<td class="n">' + n1(sc.earned) + ' / ' + sc.available + '</td><td colspan="3"></td></tr></tbody></table></div>' +
      '<div class="small muted" style="margin-top:8px">Points = weight × MAX(0, MIN(actual ÷ target, 1)), unrounded. The bar shows attainment against the full-month target; the black tick marks where pace should be for the selected range. Repeat-buyer % is always month to date.</div></div>';
    return h;
  }

  // ---------- date range (shared by Daily pace and Weekly review) ----------
  function applyPreset(p) {
    if (p === 'mtd') {                        // the selected month, start to its last data day
      if (D.parts) useData(ALL.months[state.month]);
      state.from = D.meta.month_start; state.to = D.meta.data_through; return;
    }
    var thu = E.weekStart(MAX_DAY);           // weeks are Thursday to Wednesday and may cross a month end
    if (p === 'this') setRange(thu, MAX_DAY);
    else setRange(E.addDays(thu, -7), E.addDays(thu, -1));   // last completed week
  }
  function dayName(d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }); }
  function rangeLabel(f, t) {   // "Thu 05 – Wed 11 Nov"
    var fm = day(f), tm = day(t), same = fm.slice(3) === tm.slice(3);
    return dayName(f) + ' ' + (same ? fm.slice(0, 2) : fm) + ' – ' + dayName(t) + ' ' + tm;
  }
  function rangeBar() {
    var r = E.clampRange(D, state.from, state.to), w = { from: E.weekStart(MAX_DAY) };
    var mopts = (D.parts ? '<option value="" selected>' + esc(monthName(D.parts[0].meta.month) + ' – ' + monthName(state.month)) + '</option>' : '') +
      AVAIL.slice().reverse().map(function (m) { return '<option value="' + m + '"' + (!D.parts && m === state.month ? ' selected' : '') + '>' + monthName(m) + '</option>'; }).join('');
    var storeRow = '<div class="frow"><b class="flab">Stores</b><button class="chipbtn' + (state.sel.length ? '' : ' on') + '" data-sel="ALL">All stores</button>' + D.stores.map(function (x) { return '<button class="chipbtn' + (state.sel.indexOf(x.id) >= 0 ? ' on' : '') + '" data-sel="' + x.id + '">' + esc(x.name) + '</button>'; }).join('') + '</div>';
    return '<div class="card noprint filter">' +
      '<div class="frow"><div class="fg"><b class="flab">Date range</b><input type="date" id="rFrom" value="' + r.from + '" min="' + MIN_DAY + '" max="' + MAX_DAY + '"><span class="muted">to</span><input type="date" id="rTo" value="' + r.to + '" min="' + MIN_DAY + '" max="' + MAX_DAY + '"></div>' +
      '<div class="fg"><b class="flab">Month</b><select id="monthSel">' + mopts + '</select></div>' +
      '<div class="fg"><b class="flab">Compare</b><select id="cmpSel"><option value="off"' + (state.cmp === 'off' ? ' selected' : '') + '>No comparison</option><option value="month"' + (state.cmp === 'month' ? ' selected' : '') + '>Same days last month</option><option value="week"' + (state.cmp === 'week' ? ' selected' : '') + '>Previous period (7-day range = previous week)</option></select></div>' +
      '<div class="fg right"><button class="btn" id="xlsxBtn">⬇ Download Excel</button></div></div>' +
      '<div class="frow"><b class="flab">Quick range</b><button class="btn ghost" data-preset="mtd">Month to date</button><button class="btn ghost" data-preset="last">Last week (Thu–Wed)</button><button class="btn ghost" data-preset="this">This week so far (from ' + day(w.from) + ')</button></div>' +
      (state.loading ? '<div class="banner info">' + esc(state.loading) + '</div>' : '') + (state.loadErr ? '<div class="banner warn">' + esc(state.loadErr) + '</div>' : '') +
      storeRow + '<div class="muted small fnote">' + dayName(r.from) + ' ' + day(r.from) + ' → ' + dayName(r.to) + ' ' + day(r.to) + ' · everything below (RTS, returns, billed, MTO, orders, walk-ins, scores) follows this range · weeks run Thursday to Wednesday · data through ' + day(D.meta.data_through) + ' · inventory is always the latest stock</div></div>';
  }

  // ---------- Daily pace ----------
  var PACE = { rev: ['revenue', 'Net billed revenue', lakh], visits: ['footfall', 'Verified footfall', int], inv: ['orders', 'Orders (invoices)', int], schemes: ['schemes', 'Scheme enrolments', int] };
  function paceChart(series, target, fmt) {
    var W = 920, H = 280, L = 62, R = 16, T = 14, B = 28, n = series.length;
    var last = null; series.forEach(function (p) { if (p.cum != null) last = p; });
    var done = series.filter(function (p) { return p.cum != null; }).length;
    var proj = last && done ? last.cum / done * n : 0;
    var max = Math.max(target || 0, proj, last ? last.cum : 0, 1) * 1.08;
    function x(i) { return L + (W - L - R) * (i + 1) / n; }
    function y(v) { return T + (H - T - B) * (1 - v / max); }
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Cumulative actual against target pace">';
    for (var g = 0; g <= 4; g++) { var gv = max * g / 4; s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(gv) + '" y2="' + y(gv) + '" stroke="rgba(122,87,84,.14)"/><text x="' + (L - 8) + '" y="' + (y(gv) + 4) + '" text-anchor="end" font-size="11" fill="#8B7774">' + fmt(gv) + '</text>'; }
    series.forEach(function (p, i) { if (i % 3 === 0 || i === n - 1) s += '<text x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="11" fill="#8B7774">' + Number(p.d.slice(8)) + '</text>'; });
    if (target && series[0].tcum != null) s += '<polyline points="' + L + ',' + y(0) + ' ' + series.map(function (p, i) { return x(i) + ',' + y(p.tcum); }).join(' ') + '" fill="none" stroke="#8B7774" stroke-width="2" stroke-dasharray="6 5"/><text x="' + (x(n - 1) - 4) + '" y="' + (y(target) - 7) + '" text-anchor="end" font-size="11.5" fill="#5E4B49">Target ' + fmt(target) + '</text>';
    else if (target) s += '<line x1="' + L + '" y1="' + y(0) + '" x2="' + x(n - 1) + '" y2="' + y(target) + '" stroke="#8B7774" stroke-width="2" stroke-dasharray="6 5"/><text x="' + (x(n - 1) - 4) + '" y="' + (y(target) - 7) + '" text-anchor="end" font-size="11.5" fill="#5E4B49">Target ' + fmt(target) + '</text>';
    var pts = series.map(function (p, i) { return p.cum == null ? null : x(i) + ',' + y(p.cum); }).filter(Boolean);
    if (pts.length) {
      s += '<polyline points="' + L + ',' + y(0) + ' ' + pts.join(' ') + '" fill="none" stroke="#0D4F8B" stroke-width="2" stroke-linejoin="round"/>';
      if (done < n) s += '<line x1="' + x(done - 1) + '" y1="' + y(last.cum) + '" x2="' + x(n - 1) + '" y2="' + y(proj) + '" stroke="#0D4F8B" stroke-width="2" stroke-dasharray="2 5"/>';
      s += '<circle cx="' + x(done - 1) + '" cy="' + y(last.cum) + '" r="4.5" fill="#0D4F8B" stroke="#FFFCFA" stroke-width="2"/><text x="' + (x(done - 1) + 8) + '" y="' + (y(last.cum) + 16) + '" font-size="12" font-weight="600" fill="#2B1F20">' + fmt(last.cum) + '</text>';
    }
    s += '<line id="xh" y1="' + T + '" y2="' + (H - B) + '" stroke="#2B1F20" stroke-width="1" style="display:none"/></svg>';
    return { svg: s, n: n, L: L, R: R, W: W, target: target, fmt: fmt, series: series };
  }
  var chartCtx = null;
  function viewDaily() {
    var sc = SC[state.store], P = PACE[state.metric], r = row(sc, P[0]);
    var series = E.dailySeries(D, state.store, state.metric);
    chartCtx = paceChart(series, r.target, P[2]);
    var h = '<div class="row"><label>Metric <select id="metricSel">' + Object.keys(PACE).map(function (k) { return '<option value="' + k + '"' + (k === state.metric ? ' selected' : '') + '>' + PACE[k][1] + '</option>'; }).join('') + '</select></label>' + paceChip(r.pace) +
      '<span class="muted small">' + P[2](r.actual) + ' so far · ' + P[2](r.expected) + ' expected by now · run rate lands at ' + P[2](r.projected) + '</span></div>';
    h += '<div class="card"><h3>' + P[1] + ' — cumulative against target pace</h3><div class="legend"><span>Actual (cumulative)</span><span class="t">Target pace</span><span class="p">Run-rate projection</span></div><div class="chartwrap" id="cw">' + chartCtx.svg + '<div class="tip" id="tip"></div></div></div>';

    var dd = D.daily[state.store] || {}, cap = D.config.call_daily_cap, td = E.tradingDays(D, state.store);
    h += '<div class="card"><h3>Day by day</h3><div class="tw"><table><thead><tr><th>Date</th><th class="n">Revenue</th><th class="n">Orders</th><th class="n">Footfall</th><th class="n">Walk-in target</th><th class="n">Check-ins</th><th class="n">Buying visits</th><th class="n">Conversion</th><th class="n">Calls dialled</th><th class="n">Credited (cap ' + cap + ')</th><th class="n">Connected</th><th class="n">Appointments</th><th class="n">Schemes</th></tr></thead><tbody>';
    var t = { rev: 0, inv: 0, visits: 0, checkins: 0, buyvis: 0, calls: 0, cred: 0, conn: 0, appts: 0, schemes: 0 };
    var rg0 = E.clampRange(D, state.from, state.to), wk = E.walkTargets(D, state.store);
    var rg0days = E.daysOfMonth(D.meta).filter(function (d) { return d >= rg0.from && d <= rg0.to; });
    E.daysOfMonth(D.meta).filter(function (d) { return d >= rg0.from && d <= rg0.to; }).forEach(function (d) {
      var c = dd[d] || {}, cred = Math.min(c.calls || 0, cap), closed = td.all.indexOf(d) < 0;
      ['rev', 'inv', 'visits', 'checkins', 'buyvis', 'calls', 'conn', 'appts', 'schemes'].forEach(function (k) { t[k] += c[k] || 0; }); t.cred += closed ? 0 : cred;
      h += '<tr><td>' + new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }) + (closed ? ' <span class="chip neutral">closed</span>' : '') + '</td><td class="n">' + (c.rev ? lakh(c.rev) : '0') + '</td><td class="n">' + int(c.inv || 0) + '</td><td class="n">' + int(c.visits || 0) + '</td><td class="n">' + (wk ? (Math.round(wk.daily[d] * 10) / 10) : '–') + '</td><td class="n">' + int(c.checkins || 0) + '</td><td class="n">' + int(c.buyvis || 0) + '</td><td class="n">' + (c.visits ? pct(c.buyvis / c.visits) : '–') + '</td><td class="n">' + int(c.calls || 0) + '</td><td class="n">' + int(cred) + '</td><td class="n">' + int(c.conn || 0) + '</td><td class="n">' + int(c.appts || 0) + '</td><td class="n">' + int(c.schemes || 0) + '</td></tr>';
    });
    h += '<tr class="total"><td>Selected range total</td><td class="n">' + lakh(t.rev) + '</td><td class="n">' + int(t.inv) + '</td><td class="n">' + int(t.visits) + '</td><td class="n">' + (wk ? Math.round(rg0days.reduce(function (a, d) { return a + wk.daily[d]; }, 0)) : '–') + '</td><td class="n">' + int(t.checkins) + '</td><td class="n">' + int(t.buyvis) + '</td><td class="n">' + (t.visits ? pct(t.buyvis / t.visits) : '–') + '</td><td class="n">' + int(t.calls) + '</td><td class="n">' + int(t.cred) + '</td><td class="n">' + int(t.conn) + '</td><td class="n">' + int(t.appts) + '</td><td class="n">' + int(t.schemes) + '</td></tr></tbody></table></div></div>';
    var ww = E.walkWeeks(D, state.store);
    if (ww) {
      h += '<div class="card"><h3>Walk-in plan by week <small>' + esc(SC[state.store].store.name) + ' · target ' + int(row(SC[state.store], 'footfall').target) + ' walk-ins</small></h3><div class="tw"><table class="wkt"><thead><tr><th>Week</th><th>Days</th><th class="n">Target</th><th class="n">Walk-ins so far</th><th class="n">Target to date</th><th class="n">Achievement</th></tr></thead><tbody>';
      ww.forEach(function (w) {
        var ach = w.targetToDate ? w.actual / w.targetToDate : null;
        h += '<tr><td><b>Week ' + w.week + '</b></td><td>' + day(w.from) + ' – ' + day(w.to) + '</td><td class="n">' + int(w.target) + '</td><td class="n">' + int(w.actual) + '</td><td class="n">' + (w.targetToDate ? int(w.targetToDate) : '–') + '</td><td class="n">' + (ach == null ? '–' : '<span class="chip ' + (ach >= 1 ? 'good' : ach >= 0.6 ? 'warn' : 'crit') + '">' + pct(ach) + '</span>') + '</td></tr>';
      });
      h += '</tbody></table></div><div class="small muted" style="margin-top:8px">Plan: Monday to Friday and Saturday / Sunday carry different daily numbers in each week (Week 1 and 2 are heavier than 3 and 4). Daily targets are scaled so the month adds up to the store target; the Weekly funnel above uses Thursday to Wednesday weeks, this plan uses days 1–7, 8–14, 15–21 and 22–end.</div></div>';
    }
    return h;
  }
  function wireChart() {
    var cw = document.getElementById('cw'); if (!cw || !chartCtx) return;
    var svg = cw.querySelector('svg'), xh = svg.querySelector('#xh'), tip = document.getElementById('tip'), c = chartCtx;
    svg.addEventListener('mousemove', function (ev) {
      var b = svg.getBoundingClientRect(), px = (ev.clientX - b.left) / b.width * c.W;
      var i = Math.max(0, Math.min(c.n - 1, Math.round((px - c.L) / (c.W - c.L - c.R) * c.n - 1)));
      var p = c.series[i], xx = c.L + (c.W - c.L - c.R) * (i + 1) / c.n;
      xh.setAttribute('x1', xx); xh.setAttribute('x2', xx); xh.style.display = '';
      tip.innerHTML = '<b>' + day(p.d) + '</b><br>' + (p.cum == null ? 'No data yet' : 'Day: ' + c.fmt(p.v) + '<br>Cumulative: ' + c.fmt(p.cum)) + (c.target ? '<br>Target to date: ' + c.fmt(p.tcum != null ? p.tcum : c.target * (i + 1) / c.n) : '');
      tip.style.display = 'block';
      var left = xx / c.W * b.width + 12; if (left + 170 > b.width) left -= 190;
      tip.style.left = left + 'px'; tip.style.top = '14px';
    });
    svg.addEventListener('mouseleave', function () { xh.style.display = 'none'; tip.style.display = 'none'; });
  }

  // ---------- Inventory ----------
  function viewInventory() {
    var cfg = D.config, im = D.inventory_meta || {};
    var h = '<div class="banner">Stock value (cost) = the sum of <b>item_cost</b> in the GCP table <b>ds_imputed_reporting.Live_inventory</b> (today\'s live stock). Selling value = the PP dashboard Inventory Margin tab. Source: ' + esc(im.source || 'n/a') + ', built ' + esc(String(im.snapshot_at || '').slice(0, 16).replace('T', ' ')) + ' UTC' + (im.prices_date ? ', prices of ' + esc(im.prices_date) : '') + '. Ceiling = ' + cfg.inventory_ceiling_multiple + ' × net billed sales for ' + D.meta.history_window[0] + ' to ' + D.meta.history_window[D.meta.history_window.length - 1] + '. Deduction = MIN(' + cfg.inventory_deduction_cap + ', 10 × excess %). Stock is always the latest, not date filtered.</div>';
    h += '<div class="card"><h3>Stock against ceiling <small>ceiling = 2 × six-month sales · stock compared at selling value</small></h3><div class="tw"><table><thead><tr><th>Store</th><th class="n">Pieces</th><th class="n">Stock value (cost)</th><th class="n">Stock value (selling)</th><th class="n">Six-month sales</th><th class="n">Ceiling</th><th>Stock vs ceiling</th><th class="n">Excess value</th><th class="n">Excess %</th></tr></thead><tbody>';
    var tot = { stock: 0, sell: 0, pcs: 0 }, NOSELL = {};
    visibleStores().forEach(function (x) {
      var v = SC[x.id].inventory, r = v.result, mult = (cfg && cfg.inventory_ceiling_multiple) || 2;
      tot.stock += v.stockValue || 0; if (!NOSELL[x.id]) tot.sell += v.sellValue || 0; tot.pcs += v.pieces || 0;
      var ceil = v.sixMonthSales != null && v.sixMonthSales > 0 ? v.sixMonthSales * mult : null, exc = ceil != null && v.sellValue != null ? Math.max(0, v.sellValue - ceil) : null;
      h += '<tr class="click" data-inv="' + x.id + '"><td><b>' + esc(x.name) + '</b></td><td class="n">' + int(v.pieces) + '</td><td class="n"><b>' + lakh(v.stockValue) + '</b></td><td class="n">' + (NOSELL[x.id] ? '<span class="muted">–</span>' : '<b>' + lakh(v.sellValue) + '</b>') + '</td>' +
        (NOSELL[x.id] ? '<td class="n">' + (v.sixMonthSales != null ? lakh(v.sixMonthSales) : '–') + '</td><td class="n">' + (ceil != null ? lakh(ceil) : '–') + '</td><td colspan="3"><span class="muted small">Selling value not shown for this store</span></td>' : ceil == null ? '<td colspan="5"><span class="chip neutral">○ Pending</span> <span class="small muted">' + esc(r.reason || 'Sales history incomplete') + '</span></td>' :
          '<td class="n">' + lakh(v.sixMonthSales) + '</td><td class="n">' + lakh(ceil) + '</td><td>' + meter(v.sellValue / (ceil * 2), 0.5) + '</td><td class="n">' + (exc > 0 ? lakh(exc) : '0') + '</td><td class="n">' + pct(exc / ceil, 1) + '</td>') + '</tr>';
    });
    h += '<tr class="total"><td>All stores</td><td class="n">' + int(tot.pcs) + '</td><td class="n">' + lakh(tot.stock) + '</td><td class="n">' + lakh(tot.sell) + '</td><td colspan="5"></td></tr></tbody></table></div><div class="small muted" style="margin-top:8px">The black tick in the bar is the ceiling; the bar runs to twice the ceiling. Stock value excludes Repair, Reserved Against Order, Vendor Return, Melting Stock, Lost In Transit and allocated lines.</div></div>';
    var v = SC[state.store].inventory;
    h += '<div class="card"><h3>' + esc(SC[state.store].store.name) + ' — sales base by month</h3><div class="tw"><table class="nofreeze"><thead><tr>' + D.meta.history_window.map(function (m) { return '<th class="n">' + m + '</th>'; }).join('') + '<th class="n">Six-month total</th><th>First sale</th></tr></thead><tbody><tr>' +
      D.meta.history_window.map(function (m) { return '<td class="n">' + (v.months[m] == null ? '<span class="muted">no sales</span>' : lakh(v.months[m])) + '</td>'; }).join('') + '<td class="n"><b>' + (v.sixMonthSales == null ? 'Pending' : lakh(v.sixMonthSales)) + '</b></td><td>' + (v.firstSale ? day(v.firstSale) + ' ' + v.firstSale.slice(0, 4) : '–') + '</td></tr></tbody></table></div></div>';
    return h;
  }


  // ---------- More KPIs (UPT, MoM, turnover, categories, customers, diamonds, ageing, top lists) ----------
  function sgnPct(p) { return p == null ? '–' : (p >= 0 ? '▲ ' : '▼ ') + Math.abs(p * 100).toFixed(1) + '%'; }
  function statChip(ok, txt) { return '<span class="chip big ' + (ok ? 'good' : 'crit') + '">' + txt + '</span>'; }

  // ---- (i) info buttons on KPI tiles: what it is, how it is calculated, where the data comes from ----
  var TILE_INFO = {
    'Target (month)': 'Sum of the day-wise revenue targets of the selected stores for the whole month. Source: Google Sheet Store target (day-wise tab). The line below shows the target for the days gone so far.',
    'Billed (RTS − returns)': 'Net billed sales = delivered and billed (RTS) minus billed returns, store channel, GST included exactly as in the table (gross_amount, by Transaction_Date). Source: ERP Sales_overview_table. Should be MTD = day-wise target of the days gone so far; the percentage is billed divided by that.',
    'MTD sales achievement': 'Billed sales divided by the target of the days gone so far (not the full month). 100% or more means on or ahead of plan.',
    'RTS': 'Sales delivered and billed at the store (Fullfillment = Rts, Channel = Store), gross_amount GST included, by Transaction_Date. Returns are not deducted here. Source: Sales_overview_table.',
    'Returns': 'Billed returns (Fullfillment = Billed Returns) in the selected dates. Shown as a negative number and already deducted in Billed. Source: Sales_overview_table, Fullfillment = Billed Returns, Channel = Store, GST included.',
    'Orders': 'Count of distinct RTS invoices (bills). Should be MTD = bills target from the day-wise sheet for the days gone so far.',
    'AOV': 'Average order value = billed sales divided by orders. Target is the day-wise AOV from the Google Sheet (average of the days).',
    'Walk-in target': 'Sum of the day-wise footfall targets for the month from the Google Sheet. The line below is the target for the days gone so far.',
    'Walk-ins': 'Distinct customers (by mobile) per store per day, from walk-in check-ins plus store buyers. Event and activity walk-ins are removed. Source: Lucira_Prod.customer_walkin and ERP sales.',
    'Buyer reviews': 'Google reviews received divided by unique store buyers in the selected dates. Reviews come from ds_imputed_reporting.google_rating_daily_dfs (daily new reviews); buyers are distinct mobiles with a billed RTS invoice. Needs the review feed to be current.',
    'Walk-in conversion': 'Orders divided by walk-ins. Green from 60% (set in inputs).',
    'MTO pending': 'Made-to-order orders booked at the store since 1 Jul and not billed yet (not billed as an Rts, not in mto_order_exclude), value and count, as of now. Below it: the part booked this month. Source: ds_imputed_reporting.MTO_Orders (full MTO history), minus orders already billed as an Rts and orders in mto_order_exclude.',
    'Live inventory': 'Current stock of the selected stores at cost (Live_inventory item_cost; not-sellable locations and allocated pieces removed) with the piece count. Selling value is on the Inventory tab.',
    'Calls dialled': 'Outgoing FreJun calls from the store logins (and agents tagged to the store). Connected = answered with talk time over 30 seconds. Target = calls per trading day x days gone. Source: frejun_data.frejun_call_log.',
    'Talk time': 'Total talk time of answered FreJun calls in the selected dates (hh:mm:ss).',
    'UPT · units per transaction': 'Pieces sold on RTS invoices divided by the number of RTS invoices. Source: Sales_overview_table pieces.',
    'MoM growth': 'Billed sales of the selected days compared with the same days of the previous month. YoY shows only for stores with a full year of sales history.',
    'Stock turnover': 'Annualised six-month sales divided by current stock at selling value. Higher is faster moving stock; ideal is 6 times.',
    'New customers': 'Buyers whose first-ever purchase at a Lucira store falls inside the selected dates, as a share of all buyers (and of sales).',
    'Repeat customers': 'Buyers who had already bought at a Lucira store before the selected dates, as a share of all buyers (and of sales).',
    'Diamond carat sold': 'Total diamond weight (carat) sold net of returns in the selected dates. Source: Sales_overview_table diamond_weight. Category split is on the More KPIs tab.',
    'Ageing stock above 180 days': 'Pieces and cost of stock whose document date is older than 180 days, as of the latest build. Source: Live_inventory document_date.',
    'JC target (month)': 'Sum of the day-wise JC targets of the selected stores for the month. Source: Google Sheet, tab JC wise target. Below: the target for the days gone so far.',
    'JC billed (credited)': 'Revenue credited to JCs = Rts net on invoices where the JC is the primary seller (Sales_overview_table + invoice + employee). Compared with the JC targets on the sheet.',
    'JC MTD achievement': 'Credited revenue divided by the JC targets of the days gone so far.',
    'Average JC score': 'Mean of every JC score % (earned points divided by available points, same metrics and weights as the store scorecard).',
    'Scheme enrolments': 'Active scheme enrolments in the selected dates (cancelled ones removed) and the average scheme value. Source: Pos.scheme_enrollment.'
  };
  function ib(k) { var t = TILE_INFO[k.replace(/<[^>]*>/g, '')]; return t ? '<span class="ib" tabindex="0" role="button" aria-label="How is this calculated" data-k="' + esc(k.replace(/<[^>]*>/g, '')) + '" data-info="' + esc(t) + '">i</span>' : ''; }
  // ---- click on (i): the data behind the tile (by store, by day) + Excel download ----
  var DUMP = {};
  function dumpSpecs() {
    var F = { lakh: lakh, int: int, inr: inr, n1: n1, n2: function (v) { return v == null ? '–' : Number(v).toFixed(2); }, pct: function (v) { return pct(v, 1); }, talk: fmtTalk, sgn: function (v) { return v == null ? '–' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%'; }, x: function (v) { return v == null ? '–' : v.toFixed(1) + '×'; } };
    function dv(s, d, f) { var c = (D.daily[s] || {})[d]; return (c && c[f]) || 0; }
    function rt(s, d) { var r = E.revDaily ? null : null; var m = D.revenue_daily && D.revenue_daily[s]; return m ? (m[d] || 0) : null; }
    function ot(s, d) { var m = D.orders_daily && D.orders_daily[s]; return m ? (m[d] || 0) : null; }
    function ft(s, d) { var m = D.footfall_daily && D.footfall_daily[s]; return m ? (m[d] || 0) : null; }
    function cat(s, d, i) { var m = ((D.sales_cat || {})[s] || {})[d], t = 0; if (m) Object.keys(m).forEach(function (c) { t += m[c][i]; }); return t; }
    function sch(s, d, i) { var m = ((D.scheme_val || {})[s] || {})[d]; return m ? m[i] : 0; }
    function prevRev(s, d) { var pv = D.prev && D.prev.daily && D.prev.daily[s]; if (!pv) return null; var pm = D.prev.month_start.slice(0, 7), x = pv[pm + '-' + d.slice(8)]; return x ? x.rev || 0 : 0; }
    function ratio(a, b) { return function (p) { return p[b] ? p[a] / p[b] : null; }; }
    var P = function (k, label, f, fmt, o) { var r = { k: k, label: label, f: f, fmt: fmt }; if (o) for (var i in o) r[i] = o[i]; return r; };
    var S = {};
    S['Target (month)'] = { full: true, parts: [P('t', 'Revenue target', function (s, d) { return rt(s, d); }, F.lakh)] };
    S['Billed (RTS − returns)'] = S['MTD sales achievement'] = { parts: [P('a', 'Billed', function (s, d) { return dv(s, d, 'rev'); }, F.lakh), P('t', 'Target', function (s, d) { return rt(s, d); }, F.lakh)], derived: [{ label: 'Achievement', fmt: F.pct, f: ratio('a', 't') }] };
    S['RTS'] = { parts: [P('a', 'RTS sales', function (s, d) { return dv(s, d, 'rts'); }, F.lakh)] };
    S['Returns'] = { parts: [P('a', 'Billed returns', function (s, d) { return dv(s, d, 'ret'); }, F.lakh), P('n', 'Return docs', function (s, d) { return dv(s, d, 'retdocs'); }, F.int)] };
    S['Orders'] = { parts: [P('a', 'Orders (RTS invoices)', function (s, d) { return dv(s, d, 'inv'); }, F.int), P('t', 'Bills target', function (s, d) { return ot(s, d); }, F.int)], derived: [{ label: 'Achievement', fmt: F.pct, f: ratio('a', 't') }] };
    S['AOV'] = { parts: [P('a', 'Billed', function (s, d) { return dv(s, d, 'rev'); }, F.lakh), P('n', 'Orders', function (s, d) { return dv(s, d, 'inv'); }, F.int)], derived: [{ label: 'AOV', fmt: F.inr, f: ratio('a', 'n') }] };
    S['Walk-in target'] = { full: true, parts: [P('t', 'Footfall target', function (s, d) { return ft(s, d); }, F.int)] };
    S['Walk-ins'] = { parts: [P('a', 'Walk-ins', function (s, d) { return dv(s, d, 'visits'); }, F.int), P('c', 'Check-ins', function (s, d) { return dv(s, d, 'checkins'); }, F.int), P('e', 'Event walk-ins removed', function (s, d) { return dv(s, d, 'evt'); }, F.int), P('t', 'Footfall target', function (s, d) { return ft(s, d); }, F.int)], derived: [{ label: 'Achievement', fmt: F.pct, f: ratio('a', 't') }] };
    S['Walk-in conversion'] = { parts: [P('o', 'Orders', function (s, d) { return dv(s, d, 'inv'); }, F.int), P('w', 'Walk-ins', function (s, d) { return dv(s, d, 'visits'); }, F.int)], derived: [{ label: 'Conversion', fmt: F.pct, f: ratio('o', 'w') }] };
    S['MTO pending'] = D.mto_backlog ? { storeOnly: function (s) { var mb = E.mtoBacklog(D, [s]), ms = Object.keys(E.mtoBacklog(D, visibleStores().map(function (x) { return x.id; })).byMonth).sort(), r = [['Pending orders', F.int, mb.docs], ['Pending value', F.lakh, mb.net], ['Oldest booking', function (v) { return day(v); }, mb.oldest]]; ms.forEach(function (m) { var bm = mb.byMonth[m] || [0, 0]; r.push([monthName(m) + ' orders', F.int, bm[0]]); r.push([monthName(m) + ' value', F.lakh, bm[1]]); }); return r; } } : { parts: [P('a', 'MTO booked, not billed', function (s, d) { return dv(s, d, 'mtoopen'); }, F.lakh), P('n', 'Orders', function (s, d) { return dv(s, d, 'mtoopendocs'); }, F.int)] };
    S['Calls dialled'] = { parts: [P('a', 'Calls dialled', function (s, d) { return dv(s, d, 'calls'); }, F.int), P('c', 'Connected (30s+)', function (s, d) { return dv(s, d, 'conn'); }, F.int), P('t', 'Talk time', function (s, d) { return dv(s, d, 'talk'); }, F.talk)], derived: [{ label: 'Connect rate', fmt: F.pct, f: ratio('c', 'a') }] };
    S['Talk time'] = { parts: [P('t', 'Talk time', function (s, d) { return dv(s, d, 'talk'); }, F.talk), P('a', 'Calls dialled', function (s, d) { return dv(s, d, 'calls'); }, F.int)] };
    S['UPT · units per transaction'] = { parts: [P('p', 'Pieces sold', function (s, d) { return cat(s, d, 1); }, F.int), P('n', 'RTS invoices', function (s, d) { return dv(s, d, 'inv'); }, F.int)], derived: [{ label: 'UPT', fmt: F.n2, f: ratio('p', 'n') }] };
    S['MoM growth'] = { parts: [P('a', 'This month', function (s, d) { return dv(s, d, 'rev'); }, F.lakh), P('p', 'Same day last month', function (s, d) { return prevRev(s, d); }, F.lakh)], derived: [{ label: 'MoM', fmt: F.sgn, f: function (p) { return p.p ? p.a / p.p - 1 : null; } }] };
    S['Diamond carat sold'] = { parts: [P('a', 'Diamond carat', function (s, d) { return cat(s, d, 2); }, F.n2), P('n', 'Net sales', function (s, d) { return cat(s, d, 0); }, F.lakh), P('p', 'Pieces', function (s, d) { return cat(s, d, 1); }, F.int)] };
    S['Scheme enrolments'] = { parts: [P('n', 'Enrolments', function (s, d) { return sch(s, d, 0); }, F.int), P('a', 'Scheme value', function (s, d) { return sch(s, d, 1); }, F.inr)], derived: [{ label: 'Average value', fmt: F.inr, f: ratio('a', 'n') }] };
    S['Buyer reviews'] = { custom: 'reviews' };
    S['Live inventory'] = { storeOnly: function (s) { var v = SC[s].inventory; return [['Stock value (cost)', F.lakh, v.stockValue], ['Pieces', F.int, v.pieces], ['Selling value', F.lakh, v.sellValue], ['Ceiling', F.lakh, v.ceiling]]; } };
    S['Stock turnover'] = { storeOnly: function (s) { var v = E.inventoryView(D, s); return [['Six-month sales', F.lakh, v.sixMonthSales], ['Stock at selling value', F.lakh, v.sellValue], ['Turnover (annualised)', F.x, v.sixMonthSales != null && v.sellValue > 0 ? v.sixMonthSales * 2 / v.sellValue : null]]; } };
    S['New customers'] = S['Repeat customers'] = { storeOnly: function (s, rg) { var n = E.newRepeat(D, [s], rg.from, rg.to); return [['New buyers', F.int, n.newN], ['Repeat buyers', F.int, n.repN], ['New share', F.pct, n.newPct], ['Sales from new', F.lakh, n.newSales], ['Sales from repeat', F.lakh, n.repSales]]; } };
    S['Ageing stock above 180 days'] = { storeOnly: function (s) { var a = E.ageingStats(D, [s]); return a ? [['Pieces above 180d', F.int, a.overPcs], ['Cost above 180d', F.lakh, a.overCost], ['All pieces', F.int, a.pcs], ['All cost', F.lakh, a.cost], ['Share of cost', F.pct, a.overCostPct], ['0-90d pcs', F.int, a.b.b1[0]], ['91-180d pcs', F.int, a.b.b2[0]], ['181-365d pcs', F.int, a.b.b3[0]], ['365d+ pcs', F.int, a.b.b4[0]]] : []; } };
    return S;
  }
  function dumpTable(h, rows) {   // h: [labels], rows: [[cells]] (first cell label; last row may be total)
    return '<div class="tw"><table><thead><tr>' + h.map(function (x, i) { return '<th' + (i ? ' class="n"' : '') + '>' + esc(x) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r, ri) { return '<tr' + (r.total ? ' class="total"' : '') + '>' + r.cells.map(function (c, i) { return '<td' + (i ? ' class="n"' : '') + '>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  function dumpBuild(key) {
    var spec = dumpSpecs()[key]; if (!spec) return null;
    var vs = visibleStores(), rg = E.clampRange(D, state.from, state.to), days = [], d0 = new Date(rg.from + 'T00:00:00Z'), d1 = new Date(rg.to + 'T00:00:00Z');
    var all = []; (E.daysOfMonth ? E.daysOfMonth(D.meta) : []).forEach(function (d) { all.push(d); });
    if (!all.length) { for (var x = new Date(D.meta.month_start + 'T00:00:00Z'); x <= new Date(D.meta.month_end + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1)) all.push(x.toISOString().slice(0, 10)); }
    days = all.filter(function (d) { return spec.full ? true : d >= rg.from && d <= rg.to; });
    var out = { title: key, byStore: null, byDay: null, xl: {} };
    if (spec.storeOnly) {
      var hdr = null, rows = [];
      vs.forEach(function (st) { var cells = spec.storeOnly(st.id, rg); if (!hdr) hdr = ['Store'].concat(cells.map(function (c) { return c[0]; })); rows.push({ cells: [esc(st.name)].concat(cells.map(function (c) { return c[2] == null ? '–' : c[1](c[2]); })) }); });
      out.byStore = dumpTable(hdr || ['Store'], rows); out.xl['By store'] = [hdr || ['Store']].concat(rows.map(function (r) { return r.cells.map(function (c) { return String(c).replace(/<[^>]*>/g, ''); }); }));
      if (key === 'MTO pending' && D.mto_backlog_docs) {   // document-wise list of every pending MTO order
        var nm = {}; vs.forEach(function (st) { nm[st.id] = st.name; });
        var dl = D.mto_backlog_docs.filter(function (r) { return nm[r.store]; }).sort(function (a, b) { return nm[a.store] < nm[b.store] ? -1 : nm[a.store] > nm[b.store] ? 1 : (a.d < b.d ? -1 : 1); });
        var dh = ['Store', 'Document no', 'Booked on', 'Days pending', 'Customer', 'Mobile', 'Items', 'SKU', 'Pieces', 'Value (net)'];
        out.docs = dumpTable(dh, dl.map(function (r) { return { cells: [esc(nm[r.store]), esc(String(r.doc)), day(r.d), int(r.age_days), esc(r.customer || '–'), esc(r.mobile == null ? '–' : String(r.mobile)), esc(r.items || '–'), esc(r.skus == null ? '–' : String(r.skus)), int(r.pcs), lakh(r.net)] }; }));
        out.docsCount = dl.length;
        out.xl['By document'] = [dh].concat(dl.map(function (r) { return [nm[r.store], String(r.doc), r.d, r.age_days, r.customer, r.mobile == null ? '' : String(r.mobile), r.items, r.skus == null ? '' : String(r.skus), r.pcs, Math.round(r.net)]; }));
      }
      return out;
    }
    if (spec.custom === 'reviews') {
      var sr = vs.map(function (st) { var q = E.reviewStats(D, st.id, rg.from, rg.to); return { cells: [esc(st.name), q ? int(q.reviews) : '–', q ? int(q.customers) : '–', q && q.customers ? pct(q.reviews / q.customers, 1) : '–'] }; });
      out.byStore = dumpTable(['Store', 'Google reviews', 'Unique buyers', 'Review %'], sr);
      var dr = days.map(function (d) { var rv = 0, cu = 0; vs.forEach(function (st) { var q = E.reviewStats(D, st.id, d, d); if (q) { rv += q.reviews; cu += q.customers; } }); return { cells: [day(d), int(rv), int(cu), cu ? pct(rv / cu, 1) : '–'] }; });
      out.byDay = dumpTable(['Date', 'Google reviews', 'Buyers that day', 'Review %'], dr);
      out.note = 'Review feed updated till ' + (D.gbp_reviews_asof ? day(D.gbp_reviews_asof) : 'unknown') + '.';
      out.xl['By store'] = [['Store', 'Google reviews', 'Unique buyers']].concat(vs.map(function (st) { var q = E.reviewStats(D, st.id, rg.from, rg.to); return [st.name, q ? q.reviews : null, q ? q.customers : null]; }));
      return out;
    }
    function sums(st) { var p = {}; spec.parts.forEach(function (c) { p[c.k] = null; }); days.forEach(function (d) { spec.parts.forEach(function (c) { var v = c.f(st, d); if (v != null) p[c.k] = (p[c.k] || 0) + v; }); }); return p; }
    function cells(p) { return spec.parts.map(function (c) { return p[c.k] == null ? '–' : c.fmt(p[c.k]); }).concat((spec.derived || []).map(function (q) { return q.fmt(q.f(p)); })); }
    var head = spec.parts.map(function (c) { return c.label; }).concat((spec.derived || []).map(function (q) { return q.label; }));
    var tot = {}; spec.parts.forEach(function (c) { tot[c.k] = null; });
    var srows = vs.map(function (st) { var p = sums(st.id); spec.parts.forEach(function (c) { if (p[c.k] != null) tot[c.k] = (tot[c.k] || 0) + p[c.k]; }); return { cells: [esc(st.name)].concat(cells(p)) }; });
    srows.push({ total: true, cells: ['All selected stores'].concat(cells(tot)) });
    out.byStore = dumpTable(['Store'].concat(head), srows);
    var drows = days.map(function (d) { var p = {}; spec.parts.forEach(function (c) { p[c.k] = null; vs.forEach(function (st) { var v = c.f(st.id, d); if (v != null) p[c.k] = (p[c.k] || 0) + v; }); }); return { d: d, p: p, cells: [new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' })].concat(cells(p)) }; });
    out.byDay = dumpTable(['Date'].concat(head), drows);
    var plain = function (r) { return r.map(function (c) { return String(c).replace(/<[^>]*>/g, ''); }); };
    out.xl['By store'] = [['Store'].concat(head)].concat(srows.map(function (r) { return plain(r.cells); }));
    out.xl['By day'] = [['Date'].concat(head)].concat(drows.map(function (r) { return [r.d].concat(plain(r.cells).slice(1)); }));
    var lng = [['Date', 'Store'].concat(head)];
    days.forEach(function (d) { vs.forEach(function (st) { var p = {}; spec.parts.forEach(function (c) { p[c.k] = c.f(st.id, d); }); lng.push([d, st.name].concat(plain(cells(p)))); }); });
    out.xl['Store x day'] = lng;
    return out;
  }
  function openDump(key) {
    var o = dumpBuild(key), info = TILE_INFO[key] || '', rg = E.clampRange(D, state.from, state.to);
    var m = document.getElementById('dumpModal'); if (!m) { m = document.createElement('div'); m.id = 'dumpModal'; document.body.appendChild(m); }
    if (!o) { return; }
    DUMP.cur = o;
    m.innerHTML = '<div class="dm-box"><div class="dm-head"><h3>' + esc(key) + ' <small>' + day(rg.from) + ' to ' + day(rg.to) + ' · ' + visibleStores().length + ' store(s)</small></h3><div><button class="btn" id="dmXl">Download Excel</button> <button class="btn" id="dmClose">Close</button></div></div>' +
      '<div class="dm-info">' + esc(info) + (o.note ? ' <b>' + esc(o.note) + '</b>' : '') + '</div>' +
      '<h4>By store</h4>' + o.byStore + (o.docs ? '<h4>By document (' + int(o.docsCount) + ' pending orders)</h4>' + o.docs : '') + (o.byDay ? '<h4>By day (all selected stores)</h4>' + o.byDay : '') + '</div>';
    m.style.display = 'flex';
  }
  function closeDump() { var m = document.getElementById('dumpModal'); if (m) m.style.display = 'none'; }
  function dumpExcel() {
    var o = DUMP.cur; if (!o || typeof XLSX === 'undefined') return;
    var wb = XLSX.utils.book_new();
    Object.keys(o.xl).forEach(function (n) { XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(o.xl[n]), n); });
    XLSX.writeFile(wb, 'Store360_' + o.title.replace(/[^A-Za-z0-9]+/g, '_') + '_' + D.meta.month + '.xlsx');
  }
  var IDEAL_TURN = 6;
  function kpiSet(ids, rg) {
    return { upt: E.uptStats(D, ids, rg.from, rg.to), mom: E.momStats(D, ids, rg.from, rg.to), sch: E.schemeStats(D, ids, rg.from, rg.to), nr: E.newRepeat(D, ids, rg.from, rg.to),
      ag: E.ageingStats(D, ids), to: E.turnoverStats(D, ids), cs: E.catSales(D, ids, rg.from, rg.to) };
  }
  function viewKpis() {
    var vs = visibleStores(), ids = vs.map(function (x) { return x.id; }), rg = E.clampRange(D, state.from, state.to);
    var rl = rg.from === D.meta.month_start ? 'MTD' : day(rg.from) + ' to ' + day(rg.to), K = kpiSet(ids, rg), h = '';
    if (!D.sales_cat || !D.buyer_sales || !D.ageing) return '<div class="banner">This month was saved before these KPIs existed. Pick the latest month, or ask for the month to be rebuilt.</div>';
    function tile(k, v, s, st, cls) {
      var lab = st === true ? '<div class="stat">Controlled / On Track</div>' : st === false ? '<div class="stat">Critical / Below Target</div>' : '';
      return '<div class="tile ' + (cls || 't2') + (st === true ? ' ok' : st === false ? ' bad' : '') + '"><div class="k">' + k + ib(k) + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div>' + lab + '</div>';
    }
    var m = K.mom, ag = K.ag, nr = K.nr, to = K.to;
    h += '<div class="grid tiles">' +
      tile('UPT · units per transaction', K.upt.upt == null ? '–' : K.upt.upt.toFixed(2), int(K.upt.pieces) + ' pieces ÷ ' + int(K.upt.invoices) + ' invoices · ' + rl, undefined, 't1') +
      tile('MoM growth', m.mom == null ? '–' : sgnPct(m.mom), lakh(m.cur) + ' vs ' + lakh(m.prev) + ' same days last month' + (m.yoy != null ? '<div class="mtd"><b>YoY ' + sgnPct(m.yoy) + '</b> · ' + lakh(m.ly) + ' last year</div>' : ''), m.mom == null ? undefined : m.mom >= 0, 't1') +
      tile('Stock turnover', to.x == null ? '–' : to.x.toFixed(1) + '×', to.x == null ? 'Needs six months of sales history' : 'Annualised six-month sales ÷ stock at selling value · ideal ' + IDEAL_TURN + '×' + (to.stores < to.of ? ' · ' + to.stores + ' of ' + to.of + ' stores' : ''), to.x == null ? undefined : to.x >= IDEAL_TURN, 't4') +
      tile('New customers', nr.newPct == null ? '–' : pct(nr.newPct), int(nr.newN) + ' of ' + int(nr.total) + ' buyers · ' + (nr.newSalesPct == null ? '–' : pct(nr.newSalesPct)) + ' of sales', undefined, 't2') +
      tile('Repeat customers', nr.repPct == null ? '–' : pct(nr.repPct), int(nr.repN) + ' of ' + int(nr.total) + ' buyers · ' + (nr.repSalesPct == null ? '–' : pct(nr.repSalesPct)) + ' of sales', undefined, 't2') +
      tile('Diamond carat sold', K.cs.total.dia.toFixed(1) + ' ct', 'Net of returns · ' + rl + ' · ' + (K.cs.total.net ? lakh(K.cs.total.net) : '–') + ' net sales', undefined, 't3') +
      tile('Ageing stock above 180 days', int(ag.overPcs) + ' pcs', lakh(ag.overCost) + ' cost · ' + pct(ag.overPcsPct) + ' of pieces · ' + pct(ag.overCostPct) + ' of value', undefined, 't4') +
      tile('Scheme enrolments', int(K.sch.n), K.sch.avg == null ? 'No enrolments in range' : 'Average scheme value ' + inr(K.sch.avg), undefined, 't5') + '</div>';

    // store wise table
    h += '<div class="card"><h3>Store wise <small>' + dayName(rg.from) + ' ' + day(rg.from) + ' to ' + dayName(rg.to) + ' ' + day(rg.to) + ' · follows the date range and store filter</small></h3><div class="tw"><table class="compact"><thead><tr><th>Store</th><th class="n">UPT</th><th class="n">MoM growth</th><th class="n">Stock turnover</th><th class="n">Schemes</th><th class="n">Avg scheme value</th><th class="n">New %</th><th class="n">Repeat %</th><th class="n">Diamond ct</th><th class="n">Ageing &gt;180d pcs</th><th class="n">Ageing &gt;180d value</th><th class="n">% of pieces</th><th class="n">% of value</th></tr></thead><tbody>';
    function row(label, k) {
      var o = k.to, a = k.ag;
      return '<td class="n">' + (k.upt.upt == null ? '–' : k.upt.upt.toFixed(2)) + '</td><td class="n">' + (k.mom.mom == null ? '–' : statChip(k.mom.mom >= 0, sgnPct(k.mom.mom)) + (k.mom.yoy != null ? '<div class="small muted">YoY ' + sgnPct(k.mom.yoy) + '</div>' : '')) + '</td>' +
        '<td class="n">' + (o.x == null ? '<span class="muted small">needs 6 months</span>' : statChip(o.x >= IDEAL_TURN, o.x.toFixed(1) + '×')) + '</td>' +
        '<td class="n">' + int(k.sch.n) + '</td><td class="n">' + (k.sch.avg == null ? '–' : inr(k.sch.avg)) + '</td>' +
        '<td class="n">' + (k.nr.newPct == null ? '–' : pct(k.nr.newPct)) + '<div class="small muted">' + int(k.nr.newN) + '</div></td><td class="n">' + (k.nr.repPct == null ? '–' : pct(k.nr.repPct)) + '<div class="small muted">' + int(k.nr.repN) + '</div></td>' +
        '<td class="n">' + k.cs.total.dia.toFixed(1) + '</td><td class="n">' + int(a.overPcs) + '</td><td class="n">' + lakh(a.overCost) + '</td><td class="n">' + (a.overPcsPct == null ? '–' : pct(a.overPcsPct)) + '</td><td class="n">' + (a.overCostPct == null ? '–' : pct(a.overCostPct)) + '</td>';
    }
    vs.forEach(function (x) { h += '<tr class="click" data-open="' + x.id + '"><td><b>' + esc(x.name) + '</b></td>' + row(x.name, kpiSet([x.id], rg)) + '</tr>'; });
    h += '<tr class="total"><td>PAN India (selected)</td>' + row('All', K) + '</tr></tbody></table></div>' +
      '<div class="small muted" style="margin-top:8px">UPT = pieces on Rts invoices ÷ Rts invoices. MoM = billed revenue against the same day numbers of last month (YoY only for stores with a year of sales). Stock turnover = six-month sales × 2 ÷ stock at selling value; stores with under six months of sales show no ratio. New = first purchase at a Lucira store falls in the range, repeat = bought before it. Ageing = days since the stock document date in Live_inventory, as of ' + esc(D.ageing_asof || '') + ', not-sellable and allocated lines left out.</div></div>';

    // category contribution
    var cats = Object.keys(K.cs.cats).sort(function (a, b) { return K.cs.cats[b].net - K.cs.cats[a].net; });
    h += '<div class="card"><h3>Category-wise sales and diamond carats <small>' + rl + ' · ' + (state.sel.length ? vs.map(function (x) { return esc(x.name); }).join(', ') : 'all stores') + '</small></h3><div class="tw"><table><thead><tr><th>Category</th><th class="n">Net sales</th><th>Contribution to net sales</th><th class="n">Pieces</th><th class="n">Diamond ct</th><th>Share of diamond ct</th></tr></thead><tbody>';
    cats.forEach(function (c) {
      var o = K.cs.cats[c], sp = K.cs.total.net ? o.net / K.cs.total.net : null, dp = K.cs.total.dia > 0 ? o.dia / K.cs.total.dia : null;
      h += '<tr><td><b>' + esc(c) + '</b></td><td class="n">' + lakh(o.net) + '</td><td>' + (sp == null ? '–' : pct(sp) + meter(Math.max(0, sp))) + '</td><td class="n">' + int(o.pcs) + '</td><td class="n">' + o.dia.toFixed(1) + '</td><td>' + (o.dia > 0 && dp != null ? pct(dp) + meter(Math.max(0, dp)) : '–') + '</td></tr>';
    });
    if (!cats.length) h += '<tr><td colspan="6" class="muted">No sales in this range.</td></tr>';
    h += '<tr class="total"><td>Total</td><td class="n">' + lakh(K.cs.total.net) + '</td><td></td><td class="n">' + int(K.cs.total.pcs) + '</td><td class="n">' + K.cs.total.dia.toFixed(1) + '</td><td></td></tr></tbody></table></div><div class="small muted" style="margin-top:8px">Category = the ERP item type. Net sales and carats are after billed returns; pieces are Rts pieces.</div></div>';

    // ageing buckets
    h += '<div class="card"><h3>Stock ageing by store <small>pieces and cost value by days since the stock document date, as of ' + esc(D.ageing_asof || '') + '</small></h3><div class="tw"><table class="compact"><thead><tr><th>Store</th><th class="n">0–90 days</th><th class="n">91–180 days</th><th class="n">181–365 days</th><th class="n">Over 365 days</th><th class="n">Total</th><th class="n">Above 180 days</th></tr></thead><tbody>';
    function agRow(a) {
      return ['b1', 'b2', 'b3', 'b4'].map(function (b) { return '<td class="n">' + int(a.b[b][0]) + ' <span class="muted small">' + lakh(a.b[b][1]) + '</span></td>'; }).join('') + '<td class="n"><b>' + int(a.pcs) + '</b> <span class="muted small">' + lakh(a.cost) + '</span></td><td class="n"><b>' + int(a.overPcs) + '</b> <span class="muted small">' + lakh(a.overCost) + ' · ' + (a.overPcsPct == null ? '–' : pct(a.overPcsPct)) + '</span></td>';
    }
    vs.forEach(function (x) { h += '<tr><td><b>' + esc(x.name) + '</b></td>' + agRow(E.ageingStats(D, [x.id])) + '</tr>'; });
    h += '<tr class="total"><td>PAN India (selected)</td>' + agRow(ag) + '</tr></tbody></table></div></div>';

    // top 20 customers and styles
    var st = state.topStore || 'ALL';
    h += '<div class="card"><h3>Top 20 customers and styles <small>' + dayName(rg.from) + ' ' + day(rg.from) + ' to ' + dayName(rg.to) + ' ' + day(rg.to) + '</small></h3><div class="row"><label>Store <select id="topStoreSel"><option value="ALL">PAN India</option>' +
      D.stores.map(function (x) { return '<option value="' + x.id + '"' + (st === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select></label>' +
      (state.role === 'admin' ? '<button class="btn" id="loadTopC">Load top 20 customers</button>' : '<span class="muted small">Top customers (names and mobiles) are visible to the owner only.</span>') + '<button class="btn" id="loadTopS">Load top 20 styles</button></div>';
    function topBox(t, render) {
      if (!t) return '';
      if (t.loading) return '<div class="muted small" style="margin:10px 0">Loading…</div>';
      if (t.error) return '<div class="banner" style="margin:10px 0">Could not load: ' + esc(t.error) + '</div>';
      return render(t.rows || []);
    }
    h += topBox(state.topC, function (rows) {
      var o = '<h4 style="margin:14px 0 6px">Top customers · ' + esc(state.topCStore || '') + '</h4><div class="tw"><table class="compact"><thead><tr><th>#</th><th>Customer</th><th>Mobile</th><th>Store</th><th class="n">Purchase value</th><th class="n">Purchases</th><th class="n">ATV</th><th>Last purchase</th></tr></thead><tbody>';
      rows.forEach(function (r, i) { o += '<tr><td>' + (i + 1) + '</td><td><b>' + esc(r.name || '–') + '</b></td><td>' + esc(r.mobile || '–') + '</td><td>' + esc(r.stores || '') + '</td><td class="n">' + inr(r.net) + '</td><td class="n">' + int(r.invoices) + '</td><td class="n">' + inr(r.invoices ? r.net / r.invoices : null) + '</td><td>' + esc(String(r.last_purchase || '').slice(0, 10)) + '</td></tr>'; });
      return o + (rows.length ? '' : '<tr><td colspan="8" class="muted">No purchases in this range.</td></tr>') + '</tbody></table></div>';
    });
    h += topBox(state.topS, function (rows) {
      var o = '<h4 style="margin:14px 0 6px">Top styles · ' + esc(state.topSStore || '') + '</h4><div class="tw"><table class="compact"><thead><tr><th>#</th><th>Style</th><th>Name</th><th>Category</th><th class="n">Quantity sold</th><th class="n">Sales value</th><th class="n">Stock available</th></tr></thead><tbody>';
      rows.forEach(function (r, i) { o += '<tr><td>' + (i + 1) + '</td><td><b>' + esc(r.style_code) + '</b></td><td>' + esc(r.name || '–') + '</td><td>' + esc(r.cat || '–') + '</td><td class="n">' + int(r.qty) + '</td><td class="n">' + inr(r.net) + '</td><td class="n">' + (r.stock > 0 ? int(r.stock) : '<span class="chip crit">out of stock</span>') + '</td></tr>'; });
      return o + (rows.length ? '' : '<tr><td colspan="7" class="muted">No sales in this range.</td></tr>') + '</tbody></table></div>';
    });
    h += '<div class="small muted" style="margin-top:8px">Customers = distinct mobile, purchase value after returns, purchases = Rts invoices. Styles = ERP style code, quantity and value after returns, stock = pieces now in the selected stores (not-sellable and allocated lines left out).</div></div>';
    return h;
  }
  function loadTop(kind) {
    var rg = E.clampRange(D, state.from, state.to), st = state.topStore || 'ALL', key = kind === 'C' ? 'topC' : 'topS';
    state[key] = { loading: true }; render();
    fetch('/api/top-' + (kind === 'C' ? 'customers' : 'styles') + '?from=' + rg.from + '&to=' + rg.to + '&store=' + encodeURIComponent(st), { credentials: 'same-origin' })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) { state[key] = res.ok ? res.j : { error: res.j.error || 'error' }; state[key + 'Store'] = st === 'ALL' ? 'PAN India' : (D.stores.filter(function (x) { return x.id === st; })[0] || {}).name; render(); })
      .catch(function (e) { state[key] = { error: String(e) }; render(); });
  }

  // ---------- Calling by store and agent ----------
  function callSum(map, from, to) {
    var o = { calls: 0, answered: 0, conn: 0, talk: 0, inc: 0, miss: 0 };
    Object.keys(map || {}).forEach(function (d) { if (d >= from && d <= to) { var a = map[d]; o.calls += a[0]; o.answered += a[1]; o.conn += a[2]; o.talk += a[3]; o.inc += a[4]; o.miss += a[5]; } });
    return o;
  }
  function callPersons(storeId, from, to) {   // [{name, stats}] for one store, person rows first, no-tag row last
    var m = (D.agent_calls || {})[storeId] || {}, out = [];
    Object.keys(m).forEach(function (p) { var s = callSum(m[p], from, to); if (s.calls || s.inc) out.push({ name: p, stats: s }); });
    return out.sort(function (a, b) { return (a.name === '') - (b.name === '') || b.stats.calls - a.stats.calls; });
  }
  function firstTok(n) { return String(n || '').trim().toLowerCase().split(/\s+/)[0]; }
  function callsForJC(storeId, jcName, from, to) {   // a JC's calls: the person tag whose first name matches, only if unique in the store
    var f = firstTok(jcName); if (!f) return null;
    var hit = callPersons(storeId, from, to).filter(function (p) { return p.name && firstTok(p.name) === f; });
    return hit.length === 1 ? hit[0].stats : null;
  }
  function callCells(s, days) {
    var rate = s.calls ? s.conn / s.calls : null;
    return '<td class="n"><b>' + int(s.calls) + '</b>' + (days ? '<div class="small muted">' + int(s.calls / days) + ' / day</div>' : '') + '</td><td class="n">' + int(s.answered) + '</td><td class="n">' + int(s.conn) + '</td>' +
      '<td class="n">' + (rate == null ? '–' : bigChip(rate, rate >= 0.25 ? 'good' : rate >= 0.12 ? 'warn' : 'crit')) + '</td><td class="n">' + fmtTalk(s.talk) + '</td><td class="n">' + (s.answered ? fmtTalk(s.talk / s.answered) : '–') + '</td>' +
      '<td class="n">' + int(s.inc) + '</td><td class="n">' + (s.inc ? int(s.miss) + ' <span class="muted small">(' + pct(s.miss / s.inc) + ')</span>' : '0') + '</td>';
  }
  function viewCalling() {
    var rg = E.clampRange(D, state.from, state.to), vs = visibleStores(), nd = E.daysOfMonth(D.meta).filter(function (d) { return d >= rg.from && d <= rg.to; }).length;
    var h = '<div class="card"><h3>Calling by store and agent <small>FreJun outgoing calls · ' + day(rg.from) + ' to ' + day(rg.to) + ' · follows the date range and store filter</small></h3><div class="tw"><table><thead><tr><th>Store / agent</th><th class="n">Calls dialled</th><th class="n">Answered</th><th class="n">Connected (&gt;30s)</th><th class="n">Connect %</th><th class="n">Talk time</th><th class="n">Avg talk / answered</th><th class="n">Incoming</th><th class="n">Missed incoming</th></tr></thead><tbody>';
    var T = { calls: 0, answered: 0, conn: 0, talk: 0, inc: 0, miss: 0 };
    vs.forEach(function (x) {
      var ps = callPersons(x.id, rg.from, rg.to), tot = { calls: 0, answered: 0, conn: 0, talk: 0, inc: 0, miss: 0 };
      ps.forEach(function (p) { Object.keys(tot).forEach(function (k) { tot[k] += p.stats[k]; }); });
      Object.keys(T).forEach(function (k) { T[k] += tot[k]; });
      h += '<tr class="click" data-open="' + x.id + '"><td><b>' + esc(x.name) + '</b></td>' + callCells(tot, nd) + '</tr>';
      var named = ps.filter(function (p) { return p.name; });
      if (named.length) ps.forEach(function (p) { h += '<tr><td style="padding-left:22px">' + (p.name ? esc(p.name) : '<span class="muted">no agent tag (store login)</span>') + '</td>' + callCells(p.stats, nd) + '</tr>'; });
    });
    h += '<tr class="total"><td>All selected stores</td>' + callCells(T, null) + '</tr></tbody></table></div>' +
      '<div class="small muted" style="margin-top:8px">Source: FreJun call log (ds frejun_data.frejun_call_log, synced every 30 minutes). Calls dialled = outgoing calls that were initiated; Connected = answered with talk time over 30 seconds; Talk time = all answered calls. A person-wise split is shown only where the shared store login is tagged per agent on FreJun (today: Borivali); calls without that tag stay on the store line.</div></div>';
    return h;
  }


  // ---------- JC scorecard: final score per JC, + opens the metric detail ----------
  function jcScoreCard(ids) {
    var rows = E.jcScorecard(D, ids, SC, function (st, nm) { return callsForJC(st, nm, D.meta.month_start, D.meta.data_through); }), h = '';
    var tot = { t: 0, tm: 0, a: 0 }; rows.forEach(function (r) { if (r.target) { tot.tm += r.target.mtd; tot.t += r.target.month; } tot.a += r.net; });
    h += '<div class="grid tiles">' +
      jtile('JC target (month)', lakh(tot.t), rows.filter(function (r) { return r.target; }).length + ' JCs on the target sheet<div class="mtd"><b>Target till date ' + lakh(tot.tm) + '</b></div>', 't1') +
      jtile('JC billed (credited)', lakh(tot.a), (tot.t ? pct(tot.a / tot.t) + ' of month target' : '') + (tot.tm ? '<div class="mtd">Should be MTD <b>' + lakh(tot.tm) + '</b> · done ' + lakh(tot.a) + ' = <b>' + pct(tot.a / tot.tm) + '</b></div>' : ''), 't1', tot.tm ? tot.a / tot.tm >= 1 : undefined) +
      jtile('JC MTD achievement', tot.tm ? pct(tot.a / tot.tm) : '–', 'Credited revenue ÷ target till date', 't1', tot.tm ? tot.a / tot.tm >= 1 : undefined) +
      jtile('Average JC score', rows.length ? pct(rows.reduce(function (a, r) { return a + (r.pct || 0); }, 0) / rows.length) : '–', 'Earned ÷ available points, mean of ' + rows.length + ' JCs', 't5') + '</div>';
    h += '<div class="card"><h3>JC scorecard, final score <small>same metrics and weights as the store scorecard · month to date · click + for the detail</small></h3><div class="tw"><table><thead><tr><th></th><th>JC</th><th>Store</th><th>SM</th><th class="n">Revenue credited</th><th class="n">Score earned / available</th><th>Score %</th></tr></thead><tbody>';
    rows.forEach(function (r, i) {
      var id = 'jcd' + i, col = r.pct == null ? '' : r.pct >= 0.9 ? 'good' : r.pct >= 0.7 ? 'warn' : 'crit';
      h += '<tr><td><button class="btn jcx" data-jcx="' + id + '" aria-expanded="false" title="Show the score detail">+</button></td><td><b>' + esc(r.name) + '</b>' + (r.noSales ? ' <span class="muted small">no sale yet</span>' : '') + '</td><td>' + esc(r.storeName) + '</td><td>' + esc(r.sm || '') + '</td><td class="n">' + lakh(r.net) + '</td><td class="n"><b>' + n1(r.earned) + '</b> / ' + n1(r.available) + '</td><td>' + (r.pct == null ? '–' : '<span class="chip ' + col + '">' + pct(r.pct) + '</span>' + meter(r.pct)) + '</td></tr>';
      h += '<tr id="' + id + '" class="jcdet" style="display:none"><td></td><td colspan="6"><table class="jcinner"><thead><tr><th>Metric</th><th class="n">Weight</th><th>Level</th><th class="n">Target</th><th class="n">Actual</th><th class="n">Points</th><th>Note</th></tr></thead><tbody>';
      r.rows.forEach(function (m) {
        var fmt = m.unit === 'inr' ? lakh : m.unit === 'pct' ? function (v) { return n1(v) + '%'; } : m.unit === 'rating' ? function (v) { return Number(v).toFixed(2); } : function (v) { return int(v); };
        h += '<tr><td>' + esc(m.label) + '</td><td class="n">' + m.weight + '</td><td>' + m.level + '</td><td class="n">' + (m.targetText || (m.target == null ? '<span class="muted">–</span>' : fmt(m.target))) + '</td><td class="n">' + (m.actual == null ? '<span class="muted">–</span>' : fmt(m.actual)) + '</td><td class="n">' + (m.earned == null ? '<span class="muted">' + m.state + '</span>' : '<b>' + n1(m.earned) + '</b>') + '</td><td class="small muted">' + esc(m.note) + '</td></tr>';
      });
      h += '<tr class="total"><td>Total</td><td class="n">' + r.available + ' available</td><td></td><td></td><td></td><td class="n"><b>' + n1(r.earned) + '</b></td><td class="small muted">Score % = earned ÷ available. Metrics with no data or no target are left out of the available points.</td></tr></tbody></table></td></tr>';
    });
    if (!rows.length) h += '<tr><td colspan="7" class="muted">No JC rows for the selected stores.</td></tr>';
    return h + '</tbody></table></div></div>';
  }
  function jtile(k, v, s, cls, st) {
    var lab = st === true ? '<div class="stat">Controlled / On Track</div>' : st === false ? '<div class="stat">Critical / Below Target</div>' : '';
    return '<div class="tile ' + (cls || 't1') + (st === true ? ' ok' : st === false ? ' bad' : '') + '"><div class="k">' + k + ib(k) + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div>' + lab + '</div>';
  }

  // ---------- JC360 ----------
  function viewJC() {
    var j = E.jcView(D, visibleStores().map(function (x) { return x.id; })), h = '';
    h += '<div class="grid tiles"><div class="tile"><div class="k">Revenue credited to JCs</div><div class="v">' + lakh(j.credited) + '</div><div class="s">' + j.sellers.length + ' selling JCs</div></div>' +
      '<div class="tile"><div class="k">Unassigned revenue</div><div class="v">' + lakh(j.unassigned) + '</div><div class="s">Invoices with no seller on POS</div></div>' +
      '<div class="tile"><div class="k">Returns (store level)</div><div class="v">' + lakh(j.returns) + '</div><div class="s">Not charged back to a JC in V1</div></div>' +
      '<div class="tile"><div class="k">Revenue per selling JC</div><div class="v">' + lakh(j.perSeller) + '</div><div class="s">Per head, not per FTE — roster hours are not connected</div></div></div>';
    h += '<div class="card"><h3>Sales by primary seller <small>from the POS invoice · month to date · follows the store filter at the top</small></h3><div class="tw"><table><thead><tr><th>JC</th><th>Store</th><th>SM</th><th class="n">Invoices</th><th class="n">Buyers</th><th class="n">Revenue credited</th><th class="n">Target till date</th><th>Achievement</th><th class="n">Month target</th><th class="n">Gap to month target</th><th>Share of total</th><th class="n">Avg invoice value</th><th class="n">Schemes enrolled</th><th class="n">Calls dialled</th><th class="n">Connected</th><th class="n">Talk time</th><th class="n">Generated visits</th></tr></thead><tbody>';
    j.sellers.forEach(function (s) {
      var tg = s.target, ach = tg && tg.mtd > 0 ? s.net / tg.mtd : null;
      h += '<tr><td><b>' + esc(s.name) + '</b>' + (s.noSales ? ' <span class="muted">no sale yet</span>' : '') + '</td><td>' + esc(s.storeName) + '</td><td>' + esc(s.sm || '') + '</td><td class="n">' + int(s.invoices) + '</td><td class="n">' + int(s.buyers) + '</td><td class="n">' + lakh(s.net) + '</td>' +
        (tg ? '<td class="n">' + lakh(tg.mtd) + '</td><td><span class="chip ' + (ach >= 1 ? 'good' : ach >= 0.8 ? 'warn' : 'crit') + '">' + pct(ach) + '</span></td><td class="n">' + lakh(tg.month) + '</td><td class="n">' + lakh(Math.max(0, tg.month - s.net)) + '</td>' : '<td class="n"><span class="muted">–</span></td><td><span class="muted">no target</span></td><td class="n"><span class="muted">–</span></td><td class="n"><span class="muted">–</span></td>') +
        '<td>' + pct(s.net / (j.credited + j.unassigned)) + meter(s.net / (j.credited + j.unassigned)) + '</td><td class="n">' + (s.invoices ? lakh(s.net / s.invoices) : '–') + '</td><td class="n">' + int(s.schemes) + '</td>' + (function () { var c = callsForJC(s.store, s.name, D.meta.month_start, D.meta.data_through); return c ? '<td class="n">' + int(c.calls) + '</td><td class="n">' + int(c.conn) + '</td><td class="n">' + fmtTalk(c.talk) + '</td>' : '<td class="n"><span class="muted">–</span></td><td class="n"><span class="muted">–</span></td><td class="n"><span class="muted">–</span></td>'; })() + '<td class="n"><span class="muted">no data</span></td></tr>';
    });
    if (!j.sellers.length) h += '<tr><td colspan="16" class="muted">No billed invoices this month.</td></tr>';
    h += '<tr class="total"><td>Reconciliation: credited ' + lakh(j.credited) + ' + unassigned ' + lakh(j.unassigned) + ' + returns ' + lakh(j.returns) + '</td><td colspan="4"></td><td class="n">' + lakh(j.credited + j.unassigned + j.returns) + '</td><td colspan="10">POS net billed ' + lakh(j.posRevenue) + ' ' + (Math.abs(j.reconGap) < 1 ? '<span class="chip good">● ties</span>' : '<span class="chip crit">■ gap ' + lakh(j.reconGap) + '</span>') + '</td></tr></tbody></table></div>' +
      '<div class="small muted" style="margin-top:8px">Generated-visit credit needs a check-in that records the assisting JC and the outreach that caused it; the current walk-in log has neither field, so the column stays empty rather than showing zero. Calls are the FreJun calls tagged with that agent name (month to date); a dash means the shared store login is not tagged per agent, so the calls cannot be split by person. JC revenue targets come from the Google Sheet tab JC wise target (day-wise); the JC is matched to the POS employee name inside the same store. Jayanagar is not on the dashboard yet. Visit targets are not set.</div></div>';
    return h;
  }

  // ---------- Weekly ----------
  function actionsKey() { return 'store360_actions_' + state.month; }
  function localActions() { try { return JSON.parse(localStorage.getItem(actionsKey()) || '[]'); } catch (e) { return []; } }
  function viewWeekly() {
    var ids = state.weeklyScope === 'network' ? visibleStores().map(function (x) { return x.id; }) : [state.store];
    var rg = E.clampRange(D, state.from, state.to);
    var h = '';

    // A. Month in hand + projection
    var P = visibleStores().map(function (x) { return E.monthProjection(D, x.id); });
    var N = { rts: 0, ret: 0, net: 0, mto: 0, mtoOpen: 0, mtoOpenDocs: 0, mtoDocs: 0, target: 0, projected: 0, projectedLast7: 0, remaining: P[0].remaining, elapsed: P[0].elapsed, total: P[0].total };
    P.forEach(function (x) { ['rts', 'ret', 'net', 'mto', 'mtoOpen', 'mtoOpenDocs', 'mtoDocs', 'target', 'projected', 'projectedLast7'].forEach(function (k) { N[k] += x[k] || 0; }); });
    N.projectedPct = N.target ? N.projected / N.target : null;
    N.needPerDay = N.remaining > 0 ? Math.max(0, N.target - N.net) / N.remaining : null;
    var pc = N.projectedPct == null ? '' : (N.projectedPct >= 1 ? '<span class="chip good">● ' : N.projectedPct >= 0.85 ? '<span class="chip warn">▲ ' : '<span class="chip crit">■ ') + pct(N.projectedPct) + ' of target</span>';
    h += '<div class="card"><h3>Month in hand &amp; projection <small>' + day(D.meta.month_start) + ' → ' + day(D.meta.data_through) + ' · ' + N.elapsed + ' of ' + N.total + ' days · ' + N.remaining + ' to go</small></h3>' +
      '<div class="grid tiles"><div class="tile"><div class="k">RTS billed</div><div class="v">' + lakh(N.rts) + '</div><div class="s">Invoices delivered and billed</div></div>' +
      '<div class="tile"><div class="k">Returns</div><div class="v">' + lakh(N.ret) + '</div><div class="s">Billed returns, already netted below</div></div>' +
      '<div class="tile"><div class="k">Net billed (scored)</div><div class="v">' + lakh(N.net) + '</div><div class="s">' + pct(N.net / N.target) + ' of ' + lakh(N.target) + ' target</div></div>' +
      '<div class="tile"><div class="k">MTO booked, not yet billed</div><div class="v">' + lakh(N.mtoOpen) + '</div><div class="s">' + int(N.mtoOpenDocs) + ' open of ' + int(N.mtoDocs) + ' MTO booked this month · not in revenue</div></div>' +
      '<div class="tile"><div class="k">Month-end projection</div><div class="v">' + lakh(N.projected) + '</div><div class="s">' + pc + ' · needs ' + lakh(N.needPerDay) + '/day from here</div></div></div>' +
      '<div class="tw"><table><thead><tr><th>Store</th><th class="n">RTS billed</th><th class="n">Returns</th><th class="n">Net billed</th><th class="n">MTO booked (all)</th><th class="n">MTO open (not billed)</th><th class="n">Target</th><th class="n">Avg / day</th><th class="n">Projection at run rate</th><th class="n">vs target</th><th class="n">Projection at last-7-day rate</th><th class="n">Needed / day to hit target</th></tr></thead><tbody>';
    P.forEach(function (x) {
      var st = D.stores.filter(function (y) { return y.id === x.store; })[0];
      var vs = x.projectedPct == null ? '–' : (x.projectedPct >= 1 ? '<span class="chip good">● ' : x.projectedPct >= 0.85 ? '<span class="chip warn">▲ ' : '<span class="chip crit">■ ') + pct(x.projectedPct) + '</span>';
      h += '<tr><td><b>' + esc(st.name) + '</b></td><td class="n">' + lakh(x.rts) + '</td><td class="n">' + lakh(x.ret) + '</td><td class="n"><b>' + lakh(x.net) + '</b></td><td class="n">' + lakh(x.mto) + '</td><td class="n">' + lakh(x.mtoOpen) + ' <span class="muted small">(' + int(x.mtoOpenDocs) + ')</span></td><td class="n">' + lakh(x.target) + '</td><td class="n">' + lakh(x.avgPerDay) + '</td><td class="n"><b>' + lakh(x.projected) + '</b></td><td class="n">' + vs + '</td><td class="n">' + lakh(x.projectedLast7) + '</td><td class="n">' + lakh(x.needPerDay) + '</td></tr>';
    });
    h += '<tr class="total"><td>Network</td><td class="n">' + lakh(N.rts) + '</td><td class="n">' + lakh(N.ret) + '</td><td class="n">' + lakh(N.net) + '</td><td class="n">' + lakh(N.mto) + '</td><td class="n">' + lakh(N.mtoOpen) + '</td><td class="n">' + lakh(N.target) + '</td><td class="n">' + lakh(N.net / N.elapsed) + '</td><td class="n">' + lakh(N.projected) + '</td><td class="n">' + pct(N.projectedPct) + '</td><td class="n">' + lakh(N.projectedLast7) + '</td><td class="n">' + lakh(N.needPerDay) + '</td></tr></tbody></table></div>' +
      '<div class="small muted" style="margin-top:8px">Projection at run rate = net billed ÷ days elapsed × days in the month. Last-7-day rate = billed so far + the last 7 days average × days left. MTO booked is an order taken but not yet delivered; once billed as an RTS it counts in revenue, so MTO open is the part still to convert. It is shown for reference and is not added to the projection or the score. MTO orders listed in mto_order_exclude are left out of open.</div></div>';

    // B. Selected range, store wise
    h += '<div class="card"><h3>Selected range, store wise <small>' + dayName(rg.from) + ' ' + day(rg.from) + ' → ' + dayName(rg.to) + ' ' + day(rg.to) + '</small></h3><div class="tw"><table><thead><tr><th>Store</th><th class="n">RTS billed</th><th class="n">Returns</th><th class="n">Net billed</th><th class="n">MTO booked</th><th class="n">MTO open</th><th class="n">Orders (invoices)</th><th class="n">Avg order value</th><th class="n">Walk-ins</th><th class="n">Buying visits</th><th class="n">Conversion</th><th class="n">Calls</th><th class="n">Connected</th><th class="n">Appointments</th><th class="n">Schemes</th></tr></thead><tbody>';
    var TT = E.rangeSum(D, [], rg.from, rg.to);
    visibleStores().forEach(function (x) {
      var r = E.rangeSum(D, [x.id], rg.from, rg.to);
      Object.keys(r).forEach(function (k) { if (typeof r[k] === 'number') TT[k] += r[k]; });
      h += rrow('<b>' + esc(x.name) + '</b>', r, '');
    });
    h += rrow('Network', TT, 'total') + '</tbody></table></div></div>';

    // C. Weekly funnel (Thursday to Wednesday)
    var wk = E.weekly(D, ids, D.meta.month_start, D.meta.data_through);
    h += '<div class="pills"><button data-scope="store" class="' + (state.weeklyScope === 'store' ? 'on' : '') + '">' + esc(SC[state.store].store.name) + ' only</button><button data-scope="network" class="' + (state.weeklyScope === 'network' ? 'on' : '') + '">All stores</button></div>';
    h += '<div class="card"><h3>Weekly funnel, Thursday to Wednesday <small>calls → connects → appointments → visits → buying visits</small></h3><div class="tw"><table><thead><tr><th>Week</th><th class="n">RTS billed</th><th class="n">Returns</th><th class="n">Net billed</th><th class="n">MTO booked</th><th class="n">MTO open</th><th class="n">Orders</th><th class="n">Avg order value</th><th class="n">Visits</th><th class="n">Buying visits</th><th class="n">Conversion</th><th class="n">Calls</th><th class="n">Connected</th><th class="n">Appointments</th><th class="n">Schemes</th></tr></thead><tbody>';
    var T = {};
    wk.forEach(function (w) {
      Object.keys(w).forEach(function (k) { if (typeof w[k] === 'number') T[k] = (T[k] || 0) + w[k]; });
      var inProg = E.addDays(E.weekStart(w.to), 6) > D.meta.data_through;
      h += rrow(rangeLabel(w.from, w.to) + (inProg ? ' <span class="chip info">in progress</span>' : ''), w, '');
    });
    h += rrow('Month to date', T, 'total') + '</tbody></table></div><div class="small muted" style="margin-top:8px">Conversion = distinct visits that bought ÷ distinct visits, same day. Average order value = RTS billed ÷ orders. Open MTO delivery delays, repair delays and complaints have no connected source yet. Check-in log last updated ' + day(D.freshness.walkin_log) + '; later days count buyers only.</div></div>';

    var man = D.manual || {}, acts = (man.actions || []).concat(localActions()).filter(function (a) { return state.weeklyScope === 'network' || a.store === state.store; });
    h += '<div class="card"><h3>Weekly action log <small>next action, owner, due date</small></h3><div class="tw"><table><thead><tr><th>Store</th><th>Week of</th><th>Gap</th><th>Next action</th><th>Owner</th><th>Due</th><th>Status</th></tr></thead><tbody>' +
      (acts.length ? acts.map(function (a) { return '<tr><td>' + esc(a.store) + '</td><td>' + esc(a.week) + '</td><td>' + esc(a.gap) + '</td><td>' + esc(a.action) + '</td><td>' + esc(a.owner) + '</td><td>' + esc(a.due) + '</td><td>' + esc(a.status || 'open') + (a._local ? ' <span class="chip neutral">this browser</span>' : '') + '</td></tr>'; }).join('') : '<tr><td colspan="7" class="muted">No actions logged yet.</td></tr>') +
      '</tbody></table></div><div class="row noprint" style="margin-top:12px"><select id="aGap">' + SC[state.store].gaps.map(function (g) { return '<option>' + esc(g.label) + '</option>'; }).join('') + '<option>Other</option></select><input type="text" id="aAction" placeholder="Next action" style="flex:1;min-width:220px"><input type="text" id="aOwner" placeholder="Owner" style="width:140px"><input type="date" id="aDue"><button class="btn" id="aAdd">Add for ' + esc(SC[state.store].store.name) + '</button><button class="btn ghost" id="aExport">Export</button></div>' +
      '<div class="small muted">Actions added here stay in this browser. Use Export and paste the rows into <code>inputs.json</code> → <code>actions</code> to share them with everyone.</div></div>';

    var ex = (man.exceptions || []).filter(function (a) { return state.weeklyScope === 'network' || a.store === state.store; });
    h += '<div class="card"><h3>Operating exceptions</h3>' + (ex.length ? '<div class="tw"><table><thead><tr><th>Store</th><th>Type</th><th>Issue</th><th>Owner</th><th>Due</th><th>Material</th><th>Status</th></tr></thead><tbody>' + ex.map(function (x) { return '<tr><td>' + esc(x.store) + '</td><td>' + esc(x.type) + '</td><td>' + esc(x.description) + '</td><td>' + esc(x.owner) + '</td><td>' + esc(x.due) + '</td><td>' + (x.material ? 'Yes' : 'No') + '</td><td>' + esc(x.status) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<span class="muted">None recorded. An open, material stock, cash or security exception in <code>inputs.json</code> puts the store Under Review.</span>') + '</div>';
    return h;
  }
  function rrow(label, w, cls) {
    return '<tr class="' + cls + '"><td>' + label + '</td><td class="n">' + lakh(w.rts) + '</td><td class="n">' + lakh(w.ret) + '</td><td class="n"><b>' + lakh(w.rev) + '</b></td><td class="n">' + lakh(w.mto) + '</td><td class="n">' + lakh(w.mtoopen) + '</td><td class="n">' + int(w.inv) + '</td><td class="n">' + (w.inv ? lakh(w.rts / w.inv) : '–') + '</td><td class="n">' + int(w.visits) + '</td><td class="n">' + int(w.buyvis) + '</td><td class="n">' + (w.visits ? pct(w.buyvis / w.visits) : '–') + '</td><td class="n">' + int(w.calls) + '</td><td class="n">' + int(w.conn) + '</td><td class="n">' + int(w.appts) + '</td><td class="n">' + int(w.schemes) + '</td></tr>';
  }

  // ---------- Data & checks ----------
  function viewChecks() {
    var f = D.freshness, thr = D.meta.data_through, h = '';
    var up = D.uploads_at ? String(D.uploads_at).slice(0, 16) : null;
    var rvLast = null; Object.keys(D.gbp_reviews || {}).forEach(function (s) { Object.keys(D.gbp_reviews[s]).forEach(function (d) { if (!rvLast || d > rvLast) rvLast = d; }); });
    var src = [
      ['Revenue (RTS, returns, MTO pending), Orders (distinct RTS invoices with a value above ₹0; free coin / freebie invoices are not orders), Repeat buyers, JC seller', 'ornaverse_erp_administration.Sales_overview_table (+ invoice, employee)', f.pos_sales, 'Live'],
      ['Walk-ins / footfall (events removed)', 'Lucira_Prod.customer_walkin', f.walkin_log, f.walkin_log < thr ? 'Stale' : 'Live'],
      ['Scheme enrolments', 'Pos.scheme_enrollment', f.schemes, 'Live'],
      ['Calling activity', 'frejun_data.frejun_call_log', f.calls, 'Live'],
      ['Live inventory value on the dashboard (selling value)', 'PP dashboard Inventory Margin tab snapshot: selling_amount (pos-price-api /inventory-full)', f.inventory, 'Live'],
      ['Inventory cost and pieces (Inventory tab cost column, inventory score deduction)', 'ds_imputed_reporting.Live_inventory: item_cost, pieces', f.inventory, 'Live'],
      ['Appointments', 'ds_imputed_reporting.zoho_store_visit_meetings_v', f.appointments, 'Live'],
      ['Targets', 'Owner Excel upload -> ds_imputed_reporting.store360_inputs (else the defaults in the brief)', up, up ? 'Live' : 'Not connected'],
      ['Amply SOP completion', 'Amply day-wise export (Completion Rate): amply_daily.csv + owner upload', Object.keys(D.amply_daily || {}).length ? 'daily' : null, Object.keys(D.amply_daily || {}).length ? 'Live' : 'Not connected'],
      ['Buyer review collection', 'ds_imputed_reporting.google_business_profile_daily (new reviews = day-on-day rise in review_count, dated to the day before the snapshot) ÷ distinct store buyers in Sales_overview_table (Rts). Owner Excel upload overrides it', rvLast, rvLast ? 'Live' : 'Not connected'],
      ['Store activity log', 'ds_imputed_reporting.store_activity_log (completed events only)', D.activity_log ? 'table' : null, D.activity_log ? 'Live' : 'Not connected'],
      ['Store Google rating', 'ds_imputed_reporting.google_business_profile_daily (latest snapshot: rating and total review count)', (D.gbp || []).length ? D.gbp.map(function (x) { return x.d; }).sort().pop() : null, (D.gbp || []).length ? 'Live' : 'Not connected'],
      ['Store activities', 'Source not found. Owner Excel upload', null, 'Not connected']
    ];
    h += '<div class="card"><h3>Sources and refresh</h3><div class="tw"><table><thead><tr><th>Feeds</th><th>Source</th><th>Latest data</th><th>State</th></tr></thead><tbody>' + src.map(function (s) {
      var c = s[3] === 'Live' ? 'good' : s[3] === 'Stale' ? 'warn' : 'neutral';
      return '<tr><td>' + s[0] + '</td><td class="small"><code>' + s[1] + '</code></td><td>' + (s[2] ? day(s[2]) : '–') + '</td><td><span class="chip ' + c + '">' + (c === 'good' ? '● ' : c === 'warn' ? '▲ ' : '○ ') + s[3] + '</span></td></tr>';
    }).join('') + '</tbody></table></div></div>';

    var ch = E.acceptanceChecks(D), fails = ch.filter(function (c) { return !c.pass; }).length;
    h += '<div class="card"><h3>Acceptance checks from the brief <small>' + (ch.length - fails) + ' of ' + ch.length + ' pass — recalculated on every load</small></h3><div class="tw"><table><thead><tr><th>Area</th><th>Check</th><th>Expected</th><th>Got</th><th>Result</th></tr></thead><tbody>' + ch.map(function (c) {
      return '<tr><td>' + c.group + '</td><td>' + esc(c.name) + '</td><td class="small">' + esc(c.expected) + '</td><td class="small">' + esc(c.got) + '</td><td>' + (c.pass ? '<span class="chip good">● Pass</span>' : '<span class="chip crit">■ Fail</span>') + '</td></tr>';
    }).join('') + '</tbody></table></div></div>';

    h += '<div class="two"><div class="card"><h3>Open decisions for pilot signoff</h3><ul>' +
      '<li><b>Revenue tax basis</b>: GST included (invoice value as billed). The revenue targets and the six-month sales behind the inventory ceiling are on the same GST-included basis.</li>' +
      '<li><b>Inventory valuation</b>: the dashboard shows live inventory at selling value (PP tab selling_amount); the score deduction still uses cost (Live_inventory item_cost), compared with GST-included sales. Finance and Inventory to approve, with the repair / reserved exclusions.</li>' +
      '<li><b>Inventory deduction cap</b>: ' + D.config.inventory_deduction_cap + ' points (configurable).</li>' +
      '<li><b>Event walk-ins</b>: removed when the visit note mentions ' + esc(D.config.walkin_event_regex.split('|').join(', ')) + '. Confirm the list.</li>' +
      '<li><b>Buyer-review and repeat-buyer targets</b>: not set, so those 10 points cannot be earned yet.</li>' +
      '<li><b>Buyer review collection</b>: Google reviews now come from google_business_profile_daily (day-on-day rise in the review count). They are not tied to individual buyers, so the rate is reviews ÷ distinct buyers; the owner Excel still overrides it.</li>' +
      '<li><b>Trading calendars</b>: every calendar day is a trading day until closures are listed.</li>' +
      '<li><b>Kondapur</b> = FKO + KON, <b>Somajiguda</b> = FHY (Aurevia), <b>HSR</b> = no ERP code yet.</li>' +
      '<li><b>Source owner and refresh frequency</b> for every metric.</li></ul></div>' +
      '<div class="card"><h3>How each number is built</h3><ul class="small">' +
      '<li><b>Billed</b>: Sales_overview_table, store channel, Rts minus Billed Returns, GST included, by transaction date.</li>' +
      '<li><b>MTO pending</b>: every store MTO booked since 1 Jul (not date filtered) that is still not billed: ds_imputed_reporting.MTO_Orders with no RTS_NO, minus orders already billed as an Rts (Sales_overview_table MTO_doc_no) and mto_order_exclude. Not part of revenue or the score.</li>' +
      '<li><b>Orders</b>: distinct Rts invoice numbers (one invoice = one order).</li>' +
      '<li><b>Walk-ins</b>: customer_walkin (Store Walkin, Manual, Enquiry), one per customer per store per day, event notes removed, plus buyers of that day who are not in the log.</li>' +
      '<li><b>Repeat buyers</b>: this month\'s unique buyers with a billed purchase before the month.</li>' +
      '<li><b>Schemes</b>: confirmed, not cancelled enrolments by creation date.</li>' +
      '<li><b>Calls</b>: outbound calls from the store FreJun login, capped at ' + D.config.call_daily_cap + ' a day.</li>' +
      '<li><b>Inventory</b>: PP Inventory Margin tab, see the Inventory section.</li>' +
      '<li><b>Chembur</b> = FCS plus the old CS1 code.</li></ul></div></div>';
    return h;
  }

  // ---------- Owner-only Excel upload ----------
  var NORM = function (t) { return String(t == null ? '' : t).toLowerCase().replace(/[^a-z0-9]/g, ''); };
  var STORE_ALIAS = (function () {
    var m = { chembur: 'FCS', pune: 'PN1', noida: 'N18', borivali: 'BO1', paschimvihar: 'PV1', pashchimvihar: 'PV1', paschim: 'PV1', lajpat: 'LPN', lajpatnagar: 'LPN', malleshwaram: 'MAL', kondapur: 'KON', somajiguda: 'FHY', somajigura: 'FHY', hsr: 'HSR', hwiventures: 'FCS', cs1: 'FCS' };
    D.stores.forEach(function (x) { m[NORM(x.id)] = x.id; m[NORM(x.name)] = x.id; x.codes.forEach(function (c) { m[NORM(c)] = x.id; }); });
    return m;
  });
  var TARGET_COLS = { atv: ['atv', 'avt', 'averagetransactionvalue', 'avgproductprice', 'averageproductprice', 'avgticket', 'averageticketvalue'], orders: ['orders', 'order'], footfall: ['footfall', 'walkin', 'walkins', 'visits'], schemes: ['schemes', 'schemeenrolments', 'scheme'], calls_per_day: ['callsperday', 'calls', 'callsday'], activities: ['activities', 'activity', 'storeactivities'], amply: ['amply', 'amplysop', 'amplypct'], review_rate: ['review', 'reviews', 'buyerreview', 'reviewrate', 'buyerreviewcollection'], repeat_pct: ['repeat', 'repeatbuyer', 'repeatbuyerpct', 'repeatpct'] };
  var MANUAL_COLS = { amply_rate: ['amply', 'amplyrate', 'amplypct', 'amplysop'], amply_basis: ['amplybasis'], amply_as_of: ['amplyasof', 'amplydate'], google_rating: ['googlerating', 'rating'], google_review_count: ['googlereviewcount', 'reviewcount', 'googlereviews'], google_new_reviews: ['googlenewreviews', 'newreviews'], reviews_published: ['reviewspublished', 'publishedreviews'], reviews_eligible: ['eligiblebuyingvisits', 'reviewseligible', 'eligiblevisits'], reviews_requests: ['reviewrequests', 'requests'], activities_done: ['activitiesdone', 'activitiescompleted', 'activities'] };
  function parseSheet(file, kind, cb, rawText) {
    if (typeof XLSX === 'undefined') { state.adminMsg = 'Excel reader did not load (needs internet access to cdnjs). Try again.'; render(); return; }
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var wb = XLSX.read(new Uint8Array(fr.result), rawText ? { type: 'array', raw: true } : { type: 'array' }), ws = wb.Sheets[wb.SheetNames[0]];
        var rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
        cb(null, rows, ws);
      } catch (e) { cb(e); }
    };
    fr.readAsArrayBuffer(file);
  }
  function buildPending(kind, rows) {
    var alias = STORE_ALIAS(), cols = kind === 'target' ? TARGET_COLS : MANUAL_COLS, out = [], issues = [];
    var unit = (document.getElementById('revUnit') || {}).value || 'auto';
    var monthDefault = state.month;
    rows.forEach(function (raw, i) {
      var r = {}; Object.keys(raw).forEach(function (k) { r[NORM(k)] = { v: raw[k], k: k }; });
      var st = r.store || r.storeid || r.storename;
      var sid = st ? alias[NORM(st.v)] : null;
      if (!sid) { if (st && String(st.v).trim()) issues.push('Row ' + (i + 2) + ': store "' + st.v + '" not recognised'); return; }
      var month = r.month ? String(r.month.v).slice(0, 7) : monthDefault;
      if (r.month && typeof r.month.v === 'number') { var dd = new Date(Math.round((r.month.v - 25569) * 86400000)); month = dd.toISOString().slice(0, 7); }
      if (!/^\d{4}-\d{2}$/.test(month)) { issues.push('Row ' + (i + 2) + ': month "' + (r.month && r.month.v) + '" must look like 2026-11'); return; }
      if (kind === 'target' && (r.metric || r.field) && (r.target || r.value)) {            // long format
        var mname = NORM((r.metric || r.field).v), tv = (r.target || r.value).v, f = null;
        Object.keys(cols).forEach(function (fld) { if (cols[fld].indexOf(mname) >= 0) f = fld; });
        if (f && tv !== '') out.push({ store_id: sid, month: month, field: f, value: Number(tv) });
        return;
      }
      Object.keys(cols).forEach(function (fld) {
        var hit = null;
        cols[fld].forEach(function (alt) { if (!hit && r[alt] !== undefined && r[alt].v !== '') hit = r[alt]; });
        if (!hit) return;
        var v = hit.v;
        if (fld !== 'amply_basis' && fld !== 'amply_as_of') {
          v = Number(String(v).replace(/[,₹%\s]/g, ''));
          if (isNaN(v)) { issues.push('Row ' + (i + 2) + ': ' + hit.k + ' is not a number'); return; }
          if (fld === 'revenue') {
            var lakhHdr = /lakh|lac|\bl\b/i.test(hit.k);
            if (unit === 'lakh' || lakhHdr || (unit === 'auto' && v > 0 && v < 5000)) v = v * 1e5;
          }
        } else v = String(v);
        out.push({ store_id: sid, month: month, field: fld, value: v });
      });
    });
    return { kind: kind, rows: out, issues: issues };
  }
  var AMPLY_KEYS = ['completionrate', 'avgscore', 'avgauditcompliance', 'actioncompletionrate', 'approvalrate'];
  function amplyIso(d) {
    if (typeof d === 'number') return new Date(Math.round((d - 25569) * 86400000)).toISOString().slice(0, 10);
    if (d instanceof Date) return d.toISOString().slice(0, 10);
    d = String(d || '').trim().replace(/\//g, '-'); var m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(d))) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
    if ((m = /^(\d{1,2})-(\d{1,2})-(\d{4})/.exec(d))) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    return null;
  }
  function buildAmplyPending(rows) {
    var out = [], issues = [], bad = 0;
    rows.forEach(function (raw) {
      var r = {}; Object.keys(raw).forEach(function (k) { r[String(k).toLowerCase().replace(/[^a-z]/g, '')] = raw[k]; });
      var nm = String(r.assetname || '').trim(), d = amplyIso(r.date);
      if (!nm) return;
      if (!d) { bad++; return; }
      var vals = AMPLY_KEYS.map(function (k) { var v = r[k]; if (v === '' || v == null) return ''; v = Number(String(v).replace(/[,%\s]/g, '')); return isNaN(v) ? '' : String(Math.round(v * 1e6) / 1e6); });
      if (vals.every(function (v) { return v === ''; })) return;
      out.push({ store_id: 'AMPLY', month: d.slice(0, 7), field: 'amply_raw:' + d + ':' + nm, value: vals.join('|') });
    });
    if (bad) issues.push(bad + ' row(s) skipped: Date not understood (use DD-MM-YYYY)');
    var months = {}; out.forEach(function (x) { months[x.month] = 1; });
    if (Object.keys(months).length > 1) issues.push('File covers ' + Object.keys(months).sort().join(', ') + '; each month is saved separately');
    return { kind: 'manual', rows: out, issues: issues, amply: true };
  }
  function amplyNames() { var m = {}, n = (D.config && D.config.amply_names) || {}; Object.keys(n).forEach(function (k) { if (!m[n[k]]) m[n[k]] = k; }); return m; }
  function viewAmplyTool() {
    var raw = D.amply_raw || [], cnt = raw.length, last = ''; raw.forEach(function (r) { if (r[0] > last) last = r[0]; });
    var showMsg = state.role === 'marketing' || (state.pending && (state.pending.amply || state.pending.activity));
    return '<div class="card" id="amplyTool" style="border-color:var(--brand-taupe)"><h3>📋 Amply SOP completion: import / export <small>' + (state.role === 'marketing' ? 'marketing access' : 'owner') + '</small></h3>' +
      '<div class="two"><div><b>Import</b><div class="small muted" style="margin:4px 0 8px">Upload the sheet (CSV or Excel) with columns Date, Asset Name, Completion Rate, Avg Score, Avg Audit Compliance, Action Completion Rate, Approval Rate. You can upload the whole exported file with the new days added, or only the new days. Review the preview, then Save. A date + asset that is uploaded again replaces the earlier row.</div><div class="row"><input type="file" id="fileAmply" accept=".csv,.xlsx,.xls"></div></div>' +
      '<div><b>Export</b><div class="small muted" style="margin:4px 0 8px">' + cnt + ' rows loaded for ' + D.meta.month + (last ? ', latest ' + day(last) : '') + '. Export gives every day and every asset in the same layout as your Amply sheet (Date as DD-MM-YYYY). Add the new days at the bottom and import it back.</div><div class="row"><button class="btn ghost" id="amplyExport">⬇ Export Amply Excel</button></div></div></div>' +
      '<hr style="border:none;border-top:1px solid var(--hair);margin:14px 0"><h3 style="margin-top:0">🗓️ Store activity log: import / export</h3><div class="two"><div><b>Import</b><div class="small muted" style="margin:4px 0 8px">Columns: Date, Store, Organized From, Status, Activity Name, Organizer, Footfall, Cost, Status (Completed / WIP), Data Collected, Data send to ho, Schemes, Expected sale, Data Collected, Document Link. Only rows whose second Status is Completed count towards the target of 8. The same Date + Store + Activity Name updates the earlier row.</div><div class="row"><input type="file" id="fileActivity" accept=".csv,.xlsx,.xls"></div></div>' +
      '<div><b>Export</b><div class="small muted" style="margin:4px 0 8px">All activities in the table (every month) in the same layout. Add rows at the bottom and import it back.</div><div class="row"><button class="btn ghost" id="activityExport">⬇ Export activity log</button></div></div></div>' +
      (showMsg && state.adminMsg ? '<div class="banner" style="margin:10px 0 0">' + esc(state.adminMsg) + '</div>' : '') + (state.pending && (state.pending.amply || state.pending.activity) ? pendingTable(state.pending) : '') + '</div>';
  }
  function exportAmply() {
    if (typeof XLSX === 'undefined') return;
    var heads = ['Date', 'Asset Name', 'Completion Rate', 'Avg Score', 'Avg Audit Compliance', 'Action Completion Rate', 'Approval Rate'];
    var rows = (D.amply_raw || []).map(function (r) {
      var d = r[0].split('-'), o = { 'Date': d[2] + '-' + d[1] + '-' + d[0], 'Asset Name': r[1] };
      for (var k = 0; k < 5; k++) o[heads[k + 2]] = r[k + 2] == null ? '' : r[k + 2];
      return o;
    });
    var ws = XLSX.utils.json_to_sheet(rows, { header: heads }); ws['!cols'] = [{ wch: 12 }, { wch: 26 }, { wch: 16 }, { wch: 11 }, { wch: 20 }, { wch: 22 }, { wch: 13 }];
    var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Amply');
    XLSX.writeFile(wb, 'Amply_SOP_completion_' + D.meta.month + '.xlsx');
  }
  var ACT_HEADS = ['Date', 'Store', 'Organized From', 'Status', 'Activity Name', 'Organizer', 'Footfall', 'Cost', 'Status', 'Data Collected', 'Data send to ho', 'Schemes', 'Expected sale', 'Data Collected', 'Document Link'];
  var ACT_KEYS = ['date', 'store', 'organized_from', 'status', 'activity_name', 'organizer', 'footfall', 'cost', 'completion_status', 'data_collected', 'data_sent_to_ho', 'schemes', 'expected_sale', 'data_collected_2', 'document_link'];
  function actIso(d) {
    if (typeof d === 'number') return new Date(Math.round((d - 25569) * 86400000)).toISOString().slice(0, 10);
    if (d instanceof Date) return d.toISOString().slice(0, 10);
    d = String(d || '').trim(); var m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/.exec(d);
    if (m) { var a = +m[1], b = +m[2], y = +m[3]; if (y < 100) y += 2000; if (b > 12 && a <= 12) { var t = a; a = b; b = t; } return y + '-' + ('0' + b).slice(-2) + '-' + ('0' + a).slice(-2); }
    m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(d.replace(/\//g, '-')); return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : null;
  }
  function buildActivityPending(rows) {
    var out = [], issues = [], bad = 0, names = {}; D.stores.forEach(function (x) { names[x.name.toLowerCase().replace(/[^a-z]/g, '')] = 1; });
    var okStore = /^(borivali|chembur|lajpat|lajpatnagar|noida|paschimvihar|pune|malleshwaram|malleshwaramstore|malleshwarastore)$/;
    rows.forEach(function (raw) {
      var r = {}; Object.keys(raw).forEach(function (k) { var nk = String(k).toLowerCase().replace(/[^a-z0-9]/g, ''); if (r[nk] !== undefined) nk += '1'; r[nk] = raw[k]; });
      var nm = String(r.activityname || '').trim(), st = String(r.store || '').toLowerCase().replace(/[^a-z]/g, '');
      if (!nm && !st && !r.date) return;
      var d = actIso(r.date);
      if (!d || !nm || !okStore.test(st)) { bad++; return; }
      out.push({ date: d, store: r.store, organized_from: r.organizedfrom, status: r.status, activity_name: nm, organizer: r.organizer, footfall: r.footfall, cost: r.cost,
        completion_status: r.status1, data_collected: r.datacollected, data_sent_to_ho: r.datasendtoho, schemes: r.schemes, expected_sale: r.expectedsale, data_collected_2: r.datacollected1, document_link: r.documentlink });
    });
    if (bad) issues.push(bad + ' row(s) skipped: they need a valid Date, a known Store and an Activity Name');
    return { kind: 'activity', rows: out, issues: issues, activity: true };
  }
  function activityPreview(pd) {
    var done = pd.rows.filter(function (r) { return String(r.completion_status || '').trim().toLowerCase() === 'completed'; }).length;
    return '<div style="margin-top:10px"><b>Preview — ' + pd.rows.length + ' activities, ' + done + ' completed (these count)</b>' + (pd.issues.length ? '<div class="small" style="color:var(--crit)">' + pd.issues.map(esc).join('<br>') + '</div>' : '') + '<div class="tw" style="max-height:300px;overflow:auto"><table class="compact"><thead><tr><th>Date</th><th>Store</th><th>Activity</th><th>Organizer</th><th class="n">Footfall</th><th>Status</th></tr></thead><tbody>' + pd.rows.map(function (r) {
      var q = r.date.split('-'); return '<tr><td>' + q[2] + '-' + q[1] + '-' + q[0] + '</td><td>' + esc(r.store) + '</td><td>' + esc(r.activity_name) + '</td><td>' + esc(r.organizer || '') + '</td><td class="n">' + esc(r.footfall == null || r.footfall === '' ? '–' : r.footfall) + '</td><td>' + esc(r.completion_status || '–') + '</td></tr>';
    }).join('') + '</tbody></table></div><div class="row" style="margin-top:8px"><button class="btn" id="saveUpload">Save ' + pd.rows.length + ' activities</button><span class="muted small">Same Date + Store + Activity Name replaces the earlier row; new ones are added.</span></div></div>';
  }
  function exportActivity() {
    if (typeof XLSX === 'undefined') return;
    fetch('/api/activity/export', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (rows) {
      var aoa = [ACT_HEADS].concat(rows.map(function (r) { return ACT_KEYS.map(function (k) { var v = r[k]; if (k === 'date' && v) { var q = v.split('-'); return q[2] + '/' + q[1] + '/' + q[0]; } return v == null ? '' : v; }); }));
      var ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = ACT_HEADS.map(function (h, i) { return { wch: i === 4 ? 34 : i === 14 ? 24 : 14 }; });
      var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Activites'); XLSX.writeFile(wb, 'Store_activity_log.xlsx');
    }).catch(function (e) { state.adminMsg = 'Export failed: ' + e; render(); });
  }
  function amplyPreview(pd) {
    var h = '<div style="margin-top:10px"><b>Preview — ' + pd.rows.length + ' rows (store-days)</b>' + (pd.issues.length ? '<div class="small" style="color:var(--crit)">' + pd.issues.slice(0, 8).map(esc).join('<br>') + '</div>' : '') + '<div class="tw" style="max-height:300px;overflow:auto"><table class="compact"><thead><tr><th>Date</th><th>Asset Name</th><th class="n">Completion Rate</th><th class="n">Avg Score</th><th class="n">Avg Audit Compliance</th><th class="n">Action Completion Rate</th><th class="n">Approval Rate</th></tr></thead><tbody>';
    pd.rows.forEach(function (r) {
      var p = r.field.split(':'), v = r.value.split('|'), d = p[1].split('-');
      h += '<tr><td>' + d[2] + '-' + d[1] + '-' + d[0] + '</td><td>' + esc(p.slice(2).join(':')) + '</td>' + [0, 1, 2, 3, 4].map(function (k) { return '<td class="n">' + (v[k] === '' ? '–' : esc(v[k])) + '</td>'; }).join('') + '</tr>';
    });
    return h + '</tbody></table></div><div class="row" style="margin-top:8px"><button class="btn" id="saveUpload">Save ' + pd.rows.length + ' rows</button><span class="muted small">Days already saved are replaced; new days are added.</span></div></div>';
  }
  function pendingTable(pd) {
    if (!pd) return '';
    if (pd.amply) return amplyPreview(pd);
    if (pd.activity) return activityPreview(pd);
    var names = {}; D.stores.forEach(function (x) { names[x.id] = x.name; });
    var h = '<div style="margin-top:10px"><b>Preview — ' + pd.rows.length + ' values</b>' + (pd.issues.length ? '<div class="small" style="color:var(--crit)">' + pd.issues.slice(0, 8).map(esc).join('<br>') + '</div>' : '') + '<div class="tw" style="max-height:260px;overflow:auto"><table><thead><tr><th>Store</th><th>Month</th><th>Field</th><th class="n">Value</th></tr></thead><tbody>';
    pd.rows.forEach(function (r) { h += '<tr><td>' + esc(names[r.store_id]) + '</td><td>' + esc(r.month) + '</td><td>' + esc(r.field) + '</td><td class="n">' + (r.field.indexOf('revenue_day:') === 0 ? inr(r.value) : esc(r.value)) + '</td></tr>'; });
    h += '</tbody></table></div><div class="row" style="margin-top:8px"><button class="btn" id="saveUpload">Save ' + pd.rows.length + ' values</button><span class="muted small">Saved as a new version; the latest value per store and field wins.</span></div></div>';
    return h;
  }
  function viewAdmin() {
    return '<div class="card" id="admin" style="border-color:var(--brand-taupe)"><h3>🔒 Owner only: Excel upload <small>only you see this</small></h3>' +
      '<div class="two">' +
      '<div><b>1. Day-wise revenue target</b><div class="small muted" style="margin:4px 0 8px">Columns: Store Name, Date (01-Nov-26), Revenue Target (₹). One row per store per day. The month target is the sum of the days; the pace line and projection follow this plan. Upload only the days that change, or the full month.</div>' +
      '<div class="row"><input type="file" id="fileRevDay" accept=".xlsx,.xls,.csv"> <button class="btn ghost" id="revDayExport">Export current day-wise target</button></div></div>' +
      '<div><b>2. Amply, reviews, Google rating, activities</b><div class="small muted" style="margin:4px 0 8px">No source table exists for these. Columns: Store, Month, Amply, Amply basis (on_time or exported), Google rating, Google review count, Google new reviews, Reviews published, Eligible buying visits, Review requests, Activities done.</div>' +
      '<div class="row"><input type="file" id="fileManual" accept=".xlsx,.xls,.csv"><button class="btn ghost" id="tplManual">Download template</button></div></div></div>' +
      (state.adminMsg && !(state.pending && (state.pending.amply || state.pending.activity)) ? '<div class="banner" style="margin:10px 0 0">' + esc(state.adminMsg) + '</div>' : '') + (state.pending && (state.pending.amply || state.pending.activity) ? '' : pendingTable(state.pending)) + '</div>';
  }
  var REV_EXPORT = [['PV1', 'Paschim_Vihar'], ['BO1', 'Borivali'], ['N18', 'Noida'], ['PN1', 'Pune'], ['MAL', 'Malleshwaram'], ['FCS', 'Chembur'], ['LPN', 'Lajpat_Nagar']];
  var MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function revIso(d) {
    if (typeof d === 'number') return new Date(Math.round((d - 25569) * 86400000)).toISOString().slice(0, 10);
    if (d instanceof Date) return d.toISOString().slice(0, 10);
    var s = String(d || '').trim(), m = s.match(/^(\d{1,2})[-\/ ]([A-Za-z]{3})[a-z]*[-\/ ,]*(\d{2}|\d{4})$/);
    if (m) { var mi = MON3.indexOf(m[2].charAt(0).toUpperCase() + m[2].slice(1, 3).toLowerCase()); if (mi < 0) return null; var yy = m[3].length === 2 ? '20' + m[3] : m[3]; return yy + '-' + ('0' + (mi + 1)).slice(-2) + '-' + ('0' + m[1]).slice(-2); }
    return amplyIso(d);
  }
  function buildRevDayPending(rows) {
    var alias = STORE_ALIAS(), out = [], issues = [], seen = {};
    rows.forEach(function (raw, i) {
      var r = {}; Object.keys(raw).forEach(function (k) { r[NORM(k)] = raw[k]; });
      var st = r.storename || r.store || r.storeid;
      if (st === undefined || String(st).trim() === '') return;
      var sid = alias[NORM(st)]; if (!sid) { issues.push('Row ' + (i + 2) + ': store "' + st + '" not recognised'); return; }
      var d = revIso(r.date !== undefined ? r.date : r.day);
      if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) { issues.push('Row ' + (i + 2) + ': date "' + (r.date) + '" not understood (use 01-Nov-26)'); return; }
      var vk = Object.keys(r).filter(function (k) { return k.indexOf('revenue') === 0 || k.indexOf('target') >= 0; })[0];
      var v = Number(String(vk ? r[vk] : '').replace(/[,₹\s]/g, ''));
      if (!vk || isNaN(v) || String(r[vk]).trim() === '') { issues.push('Row ' + (i + 2) + ': revenue target is not a number'); return; }
      if (seen[sid + d]) { issues.push('Row ' + (i + 2) + ': ' + st + ' ' + d + ' is repeated; the last one is used'); out = out.filter(function (o) { return !(o.store_id === sid && o.field === 'revenue_day:' + d); }); }
      seen[sid + d] = 1;
      out.push({ store_id: sid, month: d.slice(0, 7), field: 'revenue_day:' + d, value: v });
    });
    return { kind: 'target', rows: out, issues: issues };
  }
  function exportRevDay() {
    if (typeof XLSX === 'undefined') { alert('Excel writer did not load (needs internet access to cdnjs).'); return; }
    var rows = [], plan = D.revenue_daily || {};
    REV_EXPORT.forEach(function (p) {
      var dd = plan[p[0]]; if (!dd) return;
      Object.keys(dd).sort().forEach(function (d) { var q = d.split('-'); rows.push({ 'Store Name': p[1], 'Date': q[2] + '-' + MON3[+q[1] - 1] + '-' + q[0].slice(2), 'Revenue Target (₹)': Math.round(dd[d]) }); });
    });
    if (!rows.length) { state.adminMsg = 'No day-wise revenue target for this month yet.'; render(); return; }
    var ws = XLSX.utils.json_to_sheet(rows), fmt = '[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0';
    rows.forEach(function (x, i) { var c = ws['C' + (i + 2)]; if (c) c.z = fmt; });
    ws['!cols'] = [{ wch: 16 }, { wch: 11 }, { wch: 18 }];
    var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Revenue target');
    XLSX.writeFile(wb, 'Store360_revenue_target_daywise_' + D.meta.month + '.xlsx');
  }
  function downloadTemplate(kind) {
    if (typeof XLSX === 'undefined') return;
    var rows;
    if (kind === 'target') {
      rows = D.stores.map(function (x) {
        var g = function (m) { var t = D.targets.filter(function (q) { return q.store_id === x.id && q.metric === m; })[0]; return t && typeof t.target_value === 'number' ? t.target_value : ''; };
        return { Store: x.name, Month: D.meta.month, Orders: g('orders'), Footfall: g('footfall'), Schemes: g('schemes'), 'Calls per day': g('calls_per_day'), Activities: g('activities'), Amply: g('amply'), Review: g('review_rate'), Repeat: g('repeat_pct'), ATV: g('atv') };
      });
    } else {
      rows = D.stores.map(function (x) { return { Store: x.name, Month: D.meta.month, Amply: '', 'Amply basis': 'on_time', 'Google rating': '', 'Google review count': '', 'Google new reviews': '', 'Reviews published': '', 'Eligible buying visits': '', 'Review requests': '', 'Activities done': '' }; });
    }
    var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), kind === 'target' ? 'Targets' : 'Inputs');
    XLSX.writeFile(wb, 'Store360_' + (kind === 'target' ? 'targets' : 'inputs') + '_' + D.meta.month + '.xlsx');
  }
  function saveUpload() {
    var pd = state.pending; if (!pd || !pd.rows.length) return;
    state.adminMsg = 'Saving…'; render();
    fetch(pd.activity ? '/api/activity/save' : '/api/inputs/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ kind: pd.kind, rows: pd.rows }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok) { state.adminMsg = 'Not saved: ' + (res.j.error || 'error'); render(); return; }
        state.pending = null; state.adminMsg = 'Saved ' + res.j.saved + ' values. Rebuilding the dashboard data…'; render();
        return fetch('/store360_data.js?refresh=1', { credentials: 'same-origin' }).then(function () { location.reload(); });
      }).catch(function (e) { state.adminMsg = 'Not saved: ' + e; render(); });
  }

  // ---------- Excel export ----------
  function exportExcel() {
    if (typeof XLSX === 'undefined') { alert('Excel writer did not load (needs internet access to cdnjs).'); return; }
    var rg = E.clampRange(D, state.from, state.to), wb = XLSX.utils.book_new(), names = {};
    D.stores.forEach(function (x) { names[x.id] = x.name; });
    var a = visibleStores().map(function (x) {
      var sc = SC[x.id], b = sc.block;
      return { Store: x.name, Status: sc.status, 'Target (₹)': b.target, 'RTS (₹)': Math.round(b.rts), 'Returns (₹)': Math.round(b.ret), 'Billed = RTS - returns (₹)': Math.round(b.billed), 'Billed same days last month (₹)': b.prev ? Math.round(b.prev.rev) : null, 'Projection month end (₹)': Math.round(row(sc, 'revenue').projected || 0), 'Order target': row(sc, 'orders').target, 'ATV (₹)': b.atv == null ? null : Math.round(b.atv), 'ATV target (₹)': b.atvTarget, 'Walk-in target': row(sc, 'footfall').target, 'Walk-in conversion %': b.conversion == null ? null : Math.round(b.conversion * 1000) / 10, 'Inventory value (₹)': Math.round(sc.inventory.stockValue || 0), 'Inventory qty': sc.inventory.pieces, 'Billed vs target %': b.target ? Math.round(b.billed / b.target * 1000) / 10 : null, 'MTO pending since 1 Jul (₹)': Math.round(((E.mtoBacklog(D, [x.id]) || {}).net != null ? E.mtoBacklog(D, [x.id]).net : b.mtoOpen)), 'MTO pending booked this month (₹)': Math.round(b.mtoOpen), 'Orders (invoices)': b.orders, 'Walk-ins (events removed)': b.walkins, 'Event walk-ins removed': b.eventsRemoved, 'Score earned': Math.round(sc.earned * 10) / 10, 'Points available': sc.available, 'Inventory deduction': sc.deduction == null ? 'Pending' : Math.round(sc.deduction * 10) / 10, 'Score so far': Math.round(sc.running * 10) / 10 };
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(a), 'Scorecard');
    var m = [];
    visibleStores().forEach(function (x) { SC[x.id].rows.forEach(function (r) { m.push({ Store: x.name, Metric: r.label, Weight: r.weight, Actual: r.actual, Target: r.target, 'Attainment %': r.attain == null ? null : Math.round(r.attain * 1000) / 10, 'Earned points': r.available ? Math.round(r.earned * 10) / 10 : 'n/a', Source: r.source, Owner: r.owner, Note: (r.srcMsg || r.note || '') }); }); });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(m), '11 metrics');
    var d = [];
    visibleStores().forEach(function (x) { E.daysOfMonth(D.meta).filter(function (dt) { return dt >= rg.from && dt <= rg.to; }).forEach(function (dt) { var c = (D.daily[x.id] || {})[dt] || {}; d.push({ Store: x.name, Date: dt, 'RTS (₹)': Math.round(c.rts || 0), 'Returns (₹)': Math.round(c.ret || 0), 'Billed (₹)': Math.round(c.rev || 0), 'MTO booked (₹)': Math.round(c.mto || 0), 'MTO pending (₹)': Math.round(c.mtoopen || 0), 'Orders (invoices)': c.inv || 0, 'Walk-ins': c.visits || 0, 'In walk-in log': c.checkins || 0, 'Buyers not in log': c.nochk || 0, 'Events removed': c.evt || 0, Calls: c.calls || 0, Connected: c.conn || 0, Schemes: c.schemes || 0 }); }); });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d), 'Daily');
    var iv = visibleStores().map(function (x) { var v = SC[x.id].inventory, r = v.result; return { Store: x.name, 'Stock value cost, PP basis (₹)': Math.round(v.stockValue || 0), 'Priced by today calculation (₹)': Math.round(v.calcValue || 0), 'Six-month sales (₹)': v.sixMonthSales == null ? 'Pending' : Math.round(v.sixMonthSales), 'Ceiling (₹)': r.pending ? 'Pending' : Math.round(r.ceiling), 'Excess (₹)': r.pending ? 'Pending' : Math.round(r.excess), 'Deduction pts': r.pending ? 'Pending' : Math.round(r.deduction * 100) / 100, 'Selling value PP (₹)': Math.round(v.sellValue || 0), 'Excluded not sellable (₹)': Math.round(v.excludedCost || 0), Pieces: v.pieces }; });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(iv), 'Inventory (latest)');
    XLSX.writeFile(wb, 'Store360_' + rg.from + '_to_' + rg.to + '.xlsx');
  }

  // ---------- JC 360 tab: per store, one row per JC; store-level facts merged across the store's rows ----------
  function jc360Data() {
    var vs = visibleStores(), ids = vs.map(function (x) { return x.id; }), rg = E.clampRange(D, state.from, state.to);
    var J = D.jc360_sheet || { weekly: {}, activities: [], requirements: [] }, mon = D.meta.month_start.slice(0, 7);
    var jv = E.jcView(D, ids), out = [], reqFrom = E.addDays(rg.to, -29) < rg.from ? E.addDays(rg.to, -29) : rg.from;
    function ftok(n) { return String(n || '').trim().toLowerCase().replace(/[^a-z ]/g, '').split(/\s+/)[0]; }
    vs.forEach(function (st) {
      var w = (J.weekly || {})[st.id] || { metrics: {}, agents: {} }, used = {};
      var jcs = jv.sellers.filter(function (s) { return s.store === st.id; });
      jcs.forEach(function (s) {          // sheet agent block: unique first-name match inside the store
        var f = ftok(s.sheetName || s.name), hit = Object.keys(w.agents || {}).filter(function (a) { return !used[a] && ftok(a) === f; });
        if (hit.length === 1) { used[hit[0]] = 1; s.ag = w.agents[hit[0]]; s.agName = hit[0]; }
        s.fj = callsForJC(st.id, s.name, D.meta.month_start, D.meta.data_through);
      });
      Object.keys(w.agents || {}).forEach(function (a) { if (!used[a]) jcs.push({ store: st.id, name: a, sm: '', net: 0, invoices: 0, buyers: 0, schemes: 0, ag: w.agents[a], agName: a, sheetOnly: true }); });
      var acts = (J.activities || []).filter(function (a) { return a.store === st.id && a.date && a.date.slice(0, 7) === mon; });
      var reqs = (J.requirements || []).filter(function (r) { return r.store === st.id && r.date && r.date >= reqFrom && r.date <= rg.to; });
      var am = E.amplyRange ? E.amplyRange(D, st.id, rg) : null, m = w.metrics || {};
      out.push({ st: st, jcs: jcs, w: w, acts: acts, actDone: acts.filter(function (a) { return a.done; }).length, reqs: reqs,
        sop: m['Store SOP'] ? m['Store SOP'].last : null, amply: am ? am.avg : null,
        schT: m['Scheme'] ? m['Scheme'].target : null, callT: m['Calls Made'] ? m['Calls Made'].target : null });
    });
    return { rows: out, rg: rg, J: J, mon: mon, reqFrom: reqFrom };
  }
  function viewJC360() {
    var X = jc360Data(), J = X.J, h = '', T = { tgt: 0, mtd: 0, ach: 0, wt: 0, wa: 0, sch: 0, calls: 0, vd: 0, act: 0, actDone: 0, req: 0 };
    function chipAtt(a) { return a == null ? '<span class="muted">–</span>' : bigChip(a, a >= 1 ? 'good' : a >= 0.8 ? 'warn' : 'crit'); }
    function nz(v) { return v == null || v === '' ? '<span class="muted">–</span>' : typeof v === 'number' ? int(v) : esc(v); }
    var body = '', SCR = {};
    E.jcScorecard(D, visibleStores().map(function (x) { return x.id; }), SC, function (st, nm) { return callsForJC(st, nm, D.meta.month_start, D.meta.data_through); }).forEach(function (r) { SCR[r.store + '|' + r.name] = r; });
    X.rows.forEach(function (R) {
      var n = Math.max(1, R.jcs.length), first = true;
      T.act += R.acts.length; T.actDone += R.actDone; T.req += R.reqs.length;
      var schAch = 0; R.jcs.forEach(function (s) { schAch += s.schemes || 0; });
      var storeCell = '<td rowspan="' + n + '" class="mrg"><b>' + esc(R.st.name) + '</b><div class="small muted">' + R.jcs.length + ' JCs</div></td>';
      var tail = '<td rowspan="' + n + '" class="n mrg">' + (R.schT == null ? '<span class="muted">not set</span>' : int(R.schT)) + '<div class="small muted">achieved ' + int(schAch) + '</div></td>' +
        '<td rowspan="' + n + '" class="n mrg"><b>' + int(R.actDone) + ' / ' + int(R.acts.length) + '</b><div class="small muted">completed / planned</div>' + (R.acts.length ? meter(R.actDone / R.acts.length) : '') + '</td>' +
        '<td rowspan="' + n + '" class="n mrg"><b>' + int(R.reqs.length) + '</b><div class="small muted">products asked</div></td>' +
        '<td rowspan="' + n + '" class="n mrg">' + (R.sop == null ? '<span class="muted">–</span>' : esc(typeof R.sop === 'number' && R.sop <= 1 ? pct(R.sop) : R.sop)) + '</td>' +
        '<td rowspan="' + n + '" class="n mrg">' + (R.amply == null ? '<span class="muted">–</span>' : R.amply.toFixed(0) + '%') + '</td>';
      if (!R.jcs.length) { body += '<tr>' + storeCell + '<td colspan="20" class="muted">No JC with a target, a sale or a sheet row</td>' + tail + '</tr>'; return; }
      R.jcs.forEach(function (s) {
        var t = s.target || {}, ag = s.ag || {}, att = t.mtd ? s.net / t.mtd : null, shT = !t.month && ag.rev_target > 0;
        if (shT) { var dm = E.daysOfMonth(D.meta); t = { month: ag.rev_target, mtd: ag.rev_target * dm.filter(function (d) { return d <= D.meta.data_through; }).length / dm.length }; att = t.mtd ? s.net / t.mtd : null; }
        var calls = s.fj ? s.fj.calls : ag.calls, wt = t.foot || ag.walkin_target;
        T.tgt += t.month || 0; T.mtd += t.mtd || 0; T.ach += s.net || 0; T.wt += wt || 0; T.wa += ag.walkin_achieved || 0; T.sch += s.schemes || 0; T.calls += calls || 0; T.vd += ag.visit_done || 0;
        body += '<tr>' + (first ? storeCell : '') +
          '<td><b>' + esc(s.name) + '</b>' + (s.sm ? '<div class="small muted">SM ' + esc(s.sm) + '</div>' : '') + (s.sheetOnly ? '<div class="small muted">only on store sheet</div>' : '') + '</td>' +
          (function () { var r = SCR[s.store + '|' + s.name]; if (!r || r.pct == null) return '<td class="n"><span class="muted">–</span></td>'; var c = r.pct >= 0.9 ? 'good' : r.pct >= 0.7 ? 'warn' : 'crit'; return '<td class="n" title="' + esc(r.rows.filter(function (m) { return m.earned != null; }).map(function (m) { return m.label + ' ' + n1(m.earned) + '/' + m.weight; }).join(' · ')) + '"><span class="chip ' + c + '">' + pct(r.pct) + '</span><div class="small muted">' + n1(r.earned) + ' of ' + n1(r.available) + ' pts</div></td>'; })() +
          '<td class="n">' + (t.month ? lakh(t.month) + (shT ? '<div class="small muted">store sheet</div>' : '') : '<span class="muted">not set</span>') + '</td><td class="n">' + (t.mtd ? lakh(t.mtd) : '–') + '</td>' +
          '<td class="n"><b>' + lakh(s.net) + '</b><div class="small muted">' + int(s.invoices) + ' bills</div></td><td class="n">' + chipAtt(att) + '</td>' +
          '<td class="n">' + (t.month ? lakh(Math.max(0, t.month - s.net)) : '–') + '</td>' +
          '<td class="n">' + (t.bills ? int(Math.round(t.bills)) : '<span class="muted">–</span>') + '</td><td class="n">' + (t.billsMtd ? int(Math.round(t.billsMtd)) : '–') + '</td><td class="n"><b>' + int(s.invoices) + '</b></td><td class="n">' + chipAtt(t.billsMtd ? s.invoices / t.billsMtd : null) + '</td><td class="n">' + (s.invoices ? inr(s.net / s.invoices) : '–') + '</td>' +
          '<td class="n">' + nz(wt) + '</td><td class="n">' + nz(ag.walkin_achieved) + '</td><td class="n">' + int(s.buyers) + '</td>' +
          '<td class="n">' + int(s.schemes) + '</td><td class="n">' + (s.buyers ? pct((s.repeat || 0) / s.buyers) + '<div class="small muted">' + int(s.repeat || 0) + ' of ' + int(s.buyers) + '</div>' : '–') + '</td>' +
          '<td class="n">' + nz(calls) + '<div class="small muted">' + (s.fj ? 'FreJun MTD' : ag.calls != null ? 'store sheet' : '') + '</div></td>' +
          '<td class="n">' + nz(ag.visit_confirmed) + '</td><td class="n"><b>' + nz(ag.visit_done) + '</b></td><td class="n">' + nz(ag.reviews) + '</td>' +
          (first ? tail : '') + '</tr>';
        first = false;
      });
    });
    var src = J.source === 'live' ? 'live from Drive' : J.source === 'laptop' ? 'daily laptop download (' + esc(J.synced || '') + ')' : J.source === 'snapshot' ? 'last saved copy (Drive file not shared with the dashboard yet)' : 'not available';
    h += viewTiles();
    h += '<div class="card"><h3>JC 360 scorecard <small>store-wise · one row per JC · store columns merged · follows the store filter</small></h3><div class="tw"><table class="jc360"><thead>' +
      '<tr class="grp"><th class="stick" colspan="2"></th><th class="g6">SCORE</th><th colspan="5" class="g1">REVENUE</th><th colspan="5" class="g5">ORDERS (BILLS)</th><th colspan="3" class="g2">WALK-INS</th><th colspan="2" class="g3">SCHEME &amp; REPEAT</th><th colspan="4" class="g4">CALLING</th><th colspan="5" class="g6">STORE (MERGED)</th></tr>' +
      '<tr><th>Store</th><th>JC</th><th class="n">JC score</th><th class="n">Month target</th><th class="n">Target till date</th><th class="n">Achieved</th><th class="n">Ach %</th><th class="n">Remaining</th><th class="n">Bills target (month)</th><th class="n">Bills target till date</th><th class="n">Bills done</th><th class="n">Bills ach %</th><th class="n">AOV</th><th class="n">Month target</th><th class="n">Achieved (sheet, latest week)</th><th class="n">Buyers billed (MTD)</th><th class="n">Schemes</th><th class="n">Repeat buyers</th><th class="n">Calls</th><th class="n">Visit confirmed</th><th class="n">Customers came</th><th class="n">Google reviews</th>' +
      '<th class="n">Scheme target (store sheet)</th><th class="n">Activities</th><th class="n">Product req.</th><th class="n">Store SOP</th><th class="n">Amply</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
      '<div class="small muted" style="margin-top:8px">Revenue target = Google Sheet tab "JC wise target" (day-wise; "till date" = days up to the last data day). Achieved, bills, buyers = POS invoices credited to the JC (sales person on the invoice), GST included, month to date. Schemes = POS scheme enrolments by the JC. Walk-in target = JC sheet footfall (or the store sheet when missing). Walk-ins achieved, visit confirmed, customers came (visit done), Google reviews = the AGENT-WISE CALLING block of each store\'s "New Weekly Format" tab in Reporting Format_Store.xlsx (latest week the store filled; the walk-in log has no JC field). Calls = FreJun calls tagged to the JC when the store login is split per agent, else the store sheet figure. Activities = Activites tab rows dated this month: planned = all rows, completed = Status "Completed". Product req. = Product Requirement tab rows in the 30 days up to the range end (or the whole range when longer). A JC with no row on the JC wise target tab takes the Revenue Target from the store sheet, pro-rated by days for till date. Store SOP = store sheet; Amply = Amply completion average in the range. Workbook: ' + esc(src) + (J.modified ? ' · file saved ' + esc(String(J.modified).slice(0, 16).replace('T', ' ')) : '') + '.</div></div>';
    // activities detail
    var acts = []; X.rows.forEach(function (R) { R.acts.forEach(function (a) { acts.push([R.st.name, a]); }); });
    h += '<div class="card"><h3>Activities this month <small>Activites tab · ' + acts.length + ' rows</small></h3><div class="tw"><table class="compact"><thead><tr><th>Store</th><th>Date</th><th>Activity</th><th>Organiser</th><th>Type</th><th class="n">Footfall</th><th class="n">Cost</th><th>Status</th></tr></thead><tbody>' +
      (acts.length ? acts.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : String(a[1].date) < String(b[1].date) ? -1 : 1; }).map(function (x) { var a = x[1];
        return '<tr><td>' + esc(x[0]) + '</td><td>' + day(a.date) + '</td><td>' + esc(a.name) + '</td><td>' + esc(a.organizer) + '</td><td>' + esc(a.type) + '</td><td class="n">' + nz(a.footfall) + '</td><td class="n">' + (a.cost ? '₹' + int(a.cost) : '–') + '</td><td><span class="chip ' + (a.done ? 'good' : 'warn') + '">' + esc(a.status || a.plan || '–') + '</span></td></tr>'; }).join('')
        : '<tr><td colspan="8" class="muted">No activity rows this month</td></tr>') + '</tbody></table></div></div>';
    // product requirements, store merged
    var rb = '';
    X.rows.forEach(function (R) {
      R.reqs.sort(function (a, b) { return a.date < b.date ? 1 : -1; }).forEach(function (r, i) {
        rb += '<tr>' + (i === 0 ? '<td rowspan="' + R.reqs.length + '" class="mrg"><b>' + esc(R.st.name) + '</b><div class="small muted">' + R.reqs.length + ' requests</div></td>' : '') +
          '<td>' + day(r.date) + '</td><td>' + esc(r.product) + '</td><td>' + esc(r.category) + '</td><td>' + esc(r.price) + '</td><td class="n">' + esc(r.pcs) + '</td><td>' + esc(r.karat) + '</td><td>' + esc(r.owner) + '</td><td class="small">' + esc(r.remarks) + '</td></tr>';
      });
    });
    h += '<div class="card"><h3>Product requirements by store <small>Product Requirement tab · ' + day(X.reqFrom) + ' to ' + day(X.rg.to) + '</small></h3><div class="tw"><table class="compact jc360"><thead><tr><th>Store</th><th>Date</th><th>Product asked</th><th>Category / detail</th><th>Price range</th><th class="n">Pcs</th><th>Karat</th><th>Owner</th><th>HO remarks</th></tr></thead><tbody>' +
      (rb || '<tr><td colspan="9" class="muted">No requirement rows in this date range</td></tr>') + '</tbody></table></div></div>';
    return h;
  }

  // ---------- render + events ----------
  var TABS = [['dash', '📊 Dashboard'], ['score', '🏅 Score'], ['inventory', '📦 Inventory'], ['kpis', '🧭 More KPIs'], ['jc360', '👥 JC 360'], ['weekly', '📈 Weekly & projection'], ['daily', '📅 Daily'], ['checks', '✅ Data & checks'], ['insights', '💡 Key insights']];
  var TAB_HTML = {
    dash: function () { return viewTiles() + viewStoreTable() + viewBreakup() + viewTrend() + '<h2 class="subh">Calling · ' + (state.sel.length ? visibleStores().map(function (x) { return esc(x.name); }).join(', ') : 'All stores') + '</h2>' + viewCalling() + '<h2 class="subh">JC360 · ' + (state.sel.length ? visibleStores().map(function (x) { return esc(x.name); }).join(', ') : 'All stores') + '</h2>' + viewJC(); },
    score: viewScore,
    inventory: function () { return storePills() + viewInventory(); },
    kpis: viewKpis,
    jc360: viewJC360,
    weekly: viewWeekly,
    daily: function () { return storePills() + viewAmplyDaily() + viewActivities() + viewDaily(); },
    checks: viewChecks,
    insights: viewInsights
  };
  function render() {
    var keep = window.scrollY;
    rescore();
    try { document.documentElement.style.setProperty('--hh', document.querySelector('header').offsetHeight + 'px'); } catch (e) {}
    document.getElementById('tabs').innerHTML = TABS.map(function (t) { return '<button data-tab="' + t[0] + '" class="' + (t[0] === state.tab ? 'on' : '') + '">' + t[1] + '</button>'; }).join('');
    app.innerHTML = rangeBar() + (state.role === 'admin' ? viewAdmin() : '') + (state.tab === 'daily' && (state.role === 'admin' || state.role === 'marketing') ? viewAmplyTool() : '') + TAB_HTML[state.tab]();
    wireChart();
    try { history.replaceState(null, '', '#' + state.tab); } catch (e) {}
    window.scrollTo(0, keep);
  }
  // one shared tooltip for every (i) button: hover, focus or click
  (function () {
    var tip = document.createElement('div'); tip.id = 'ibTip'; document.body.appendChild(tip);
    function show(b) {
      tip.textContent = b.getAttribute('data-info'); tip.style.display = 'block';
      var r = b.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
      tip.style.top = (r.bottom + h + 14 > window.innerHeight ? Math.max(8, r.top - h - 8) : r.bottom + 8) + 'px';
    }
    function hide() { tip.style.display = 'none'; }
    document.addEventListener('mouseover', function (e) { var b = e.target.closest && e.target.closest('.ib'); if (b) show(b); });
    document.addEventListener('mouseout', function (e) { if (e.target.closest && e.target.closest('.ib')) hide(); });
    document.addEventListener('focusin', function (e) { var b = e.target.closest && e.target.closest('.ib'); if (b) show(b); });
    document.addEventListener('focusout', hide);
    document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('.ib'); if (b) { hide(); openDump(b.getAttribute('data-k')); } else hide(); if (e.target.id === 'dmClose' || e.target.id === 'dumpModal') closeDump(); if (e.target.id === 'dmXl') dumpExcel(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDump(); });
    window.addEventListener('scroll', hide, true);
  })();
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-tab],[data-tabgo],[data-store],[data-open],[data-inv],[data-jcx],[data-scope],[data-preset],[data-sel],[data-cm],#aAdd,#aExport,#xlsxBtn,#tplTarget,#tplManual,#saveUpload,#amplyExport,#activityExport,#revDayExport,#loadTopC,#loadTopS'); if (!t) return;
    if (t.dataset.jcx) { var jr = document.getElementById(t.dataset.jcx), op = jr.style.display === 'none'; jr.style.display = op ? '' : 'none'; t.textContent = op ? '−' : '+'; t.setAttribute('aria-expanded', op); return; }
    if (t.dataset.tab) { state.tab = t.dataset.tab; render(); window.scrollTo(0, 0); return; }
    if (t.dataset.tabgo) { ev.preventDefault(); state.tab = t.dataset.tabgo; render(); window.scrollTo(0, 0); return; }
    if (t.dataset.store) state.store = t.dataset.store;
    else if (t.dataset.open) { state.store = t.dataset.open; state.tab = 'score'; render(); window.scrollTo(0, 0); return; }
    else if (t.dataset.inv) state.store = t.dataset.inv;
    else if (t.dataset.scope) state.weeklyScope = t.dataset.scope;
    else if (t.dataset.preset) applyPreset(t.dataset.preset);
    else if (t.dataset.cm) state.cmetric = t.dataset.cm;
    else if (t.dataset.sel) {
      var sid = t.dataset.sel;
      if (sid === 'ALL') state.sel = [];
      else { var ix = state.sel.indexOf(sid); if (ix >= 0) state.sel.splice(ix, 1); else state.sel.push(sid); if (state.sel.length === D.stores.length) state.sel = []; }
    }
    else if (t.id === 'xlsxBtn') { exportExcel(); return; }
    else if (t.id === 'amplyExport') { exportAmply(); return; }
    else if (t.id === 'revDayExport') { exportRevDay(); return; }
    else if (t.id === 'loadTopC') { loadTop('C'); return; }
    else if (t.id === 'loadTopS') { loadTop('S'); return; }
    else if (t.id === 'activityExport') { exportActivity(); return; }
    else if (t.id === 'tplTarget') { downloadTemplate('target'); return; }
    else if (t.id === 'tplManual') { downloadTemplate('manual'); return; }
    else if (t.id === 'saveUpload') { saveUpload(); return; }
    else if (t.id === 'aAdd') {
      var a = document.getElementById('aAction').value.trim(); if (!a) return;
      var list = localActions();
      list.push({ store: state.store, week: D.meta.data_through, gap: document.getElementById('aGap').value, action: a, owner: document.getElementById('aOwner').value.trim(), due: document.getElementById('aDue').value, status: 'open', _local: true });
      try { localStorage.setItem(actionsKey(), JSON.stringify(list)); } catch (e) {}
    } else if (t.id === 'aExport') {
      var blob = new Blob([JSON.stringify(localActions().map(function (x) { var y = Object.assign({}, x); delete y._local; return y; }), null, 1)], { type: 'application/json' });
      var l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = 'store360_actions_' + state.month + '.json'; l.click(); return;
    }
    render();
  });
  document.addEventListener('change', function (ev) {
    var id = ev.target.id;
    if (id === 'topStoreSel') { state.topStore = ev.target.value; state.topC = state.topS = null; render(); }
    else if (id === 'metricSel') { state.metric = ev.target.value; render(); }
    else if (id === 'rFrom' || id === 'rTo') {
      var f = document.getElementById('rFrom').value, to = document.getElementById('rTo').value;
      if (f && to && f > to) { var x = f; f = to; to = x; }
      setRange(f || MIN_DAY, to || MAX_DAY);
    } else if (id === 'monthSel') { if (ev.target.value) selectMonth(ev.target.value); } else if (id === 'cmpSel') { state.cmp = ev.target.value; render(); }
    else if (id === 'fileTarget' || id === 'fileManual' || id === 'fileAmply' || id === 'fileActivity' || id === 'fileRevDay') {
      var kind = id === 'fileTarget' ? 'target' : 'manual', file = ev.target.files[0]; if (!file) return;
      parseSheet(file, kind, function (err, rows) {
        if (err) { state.adminMsg = 'Could not read the file: ' + err; state.pending = null; }
        else { state.pending = id === 'fileRevDay' ? buildRevDayPending(rows) : id === 'fileAmply' ? buildAmplyPending(rows) : id === 'fileActivity' ? buildActivityPending(rows) : buildPending(kind, rows); state.adminMsg = state.pending.rows.length ? '' : 'No usable rows found. Check the column names against the template.'; }
        render();
      }, id === 'fileAmply' || id === 'fileActivity' || id === 'fileRevDay');
    } else if (id === 'revUnit' && state.pending) { /* re-parse not needed: pick the unit before choosing the file */ }
  });
  try { var h0 = (location.hash || '').slice(1); if (TABS.some(function (q) { return q[0] === h0; })) state.tab = h0; } catch (e) {}
  load(); render();
  try {
    fetch('/api/whoami', { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j) return;
      var box = document.getElementById('hdrRole');
      if (j.role === 'marketing') { state.role = 'marketing'; if (!location.hash) state.tab = 'daily'; box.innerHTML = '<span class="ownerchip">Marketing · Amply access</span>' + (j.email && j.email.indexOf('@') > 0 ? ' <a class="ownerbtn" href="/auth/logout">Logout</a>' : ''); render(); }
      else if (j.role === 'admin') { state.role = 'admin'; box.innerHTML = '<span class="ownerchip">Owner · ' + esc(j.email || '') + '</span> <a class="ownerbtn" href="/auth/logout">Logout</a>'; render(); }
      else if (j.login_url) box.innerHTML = '<a class="ownerbtn" href="' + esc(j.login_url) + '">Owner / Marketing login</a>';
    }).catch(function () {});
  } catch (e) {}
})();
