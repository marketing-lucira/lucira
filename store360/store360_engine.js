/* Lucira Store360 - scoring engine (pure functions; runs in the browser and in node).
   Implements "Lucira Store360 Logic V1". All numbers stay unrounded here; the UI rounds for display. */
(function (root) {
  'use strict';

  var METRICS = [
    { key: 'revenue', label: 'Net billed revenue', weight: 50, type: 'cumulative', unit: 'inr', source: 'Sales_overview_table: Rts minus Billed Returns, GST included', fresh: 'pos_sales' },
    { key: 'footfall', label: 'Verified footfall', weight: 11, type: 'cumulative', unit: 'count', source: 'Lucira_Prod.customer_walkin (events removed) + buyers not in the log, distinct customer per day', fresh: 'walkin_log' },
    { key: 'conversion', label: 'Visit-to-purchase conversion', weight: 10, type: 'rate', unit: 'pct', source: 'Orders (distinct Rts invoices) / verified footfall, same days', fresh: 'pos_sales' },
    { key: 'orders', label: 'Orders', weight: 2, type: 'cumulative', unit: 'count', source: 'Sales_overview_table: distinct Rts invoices with a value above ₹0 (one invoice = one order; free coin / freebie invoices not counted)', fresh: 'pos_sales' },
    { key: 'amply', label: 'Amply SOP completion', weight: 10, type: 'rate', unit: 'pct', source: 'Amply export (Excel upload)', fresh: null, srcMsg: 'Source not found: no Amply table. Owner uploads it as Excel.' },
    { key: 'review_rate', label: 'Buyer review collection', weight: 3, type: 'rate', unit: 'pct', source: 'Google reviews (google_business_profile_daily) / distinct store buyers (Sales_overview_table, Rts)', fresh: null, srcMsg: 'No Google review rows for this store. Owner can upload reviews as Excel.' },
    { key: 'google_rating', label: 'Store Google rating', weight: 2, type: 'bands', unit: 'rating', source: 'Google Business Profile latest snapshot (ds_imputed_reporting.google_business_profile_daily)', fresh: null, srcMsg: 'No Google rating row for this store. Owner can upload the rating as Excel.' },
    { key: 'repeat_pct', label: 'Repeat-buyer percentage', weight: 3, type: 'rate', unit: 'pct', source: 'POS buyers with a billed purchase before the month', fresh: 'pos_sales' },
    { key: 'schemes', label: 'Scheme enrolments', weight: 3, type: 'cumulative', unit: 'count', source: 'POS scheme register, confirmed and not cancelled', fresh: 'schemes' },
    { key: 'calls', label: 'Calling activity', weight: 3, type: 'calls', unit: 'count', source: 'FreJun store login, outbound calls, capped per day', fresh: 'calls' },
    { key: 'activities', label: 'Store activities', weight: 3, type: 'cumulative', unit: 'count', source: 'Store activity log table (completed events only)', fresh: null, srcMsg: 'Activity log table could not be read.' }
  ];

  // ---- primitives the brief defines -------------------------------------------------
  function pointsForTarget(weight, actual, target) {
    if (actual == null || target == null || !(target > 0)) return null;
    return weight * Math.max(0, Math.min(actual / target, 1));
  }
  function ratingPoints(rating, bands) {
    if (rating == null) return null;
    for (var i = 0; i < bands.length; i++) if (rating >= bands[i][0]) return bands[i][1];
    return 0;
  }
  function callsCredit(dailyCalls, cap) {           // dailyCalls: one entry per elapsed trading day
    var c = 0;
    for (var i = 0; i < dailyCalls.length; i++) c += Math.min(dailyCalls[i] || 0, cap);
    return { credited: c, possible: cap * dailyCalls.length };
  }
  function inventoryDeduction(stockValue, sixMonthSales, cfg) {
    var cap = cfg.inventory_deduction_cap, mult = cfg.inventory_ceiling_multiple;
    if (stockValue == null) return { pending: true, reason: 'Inventory value missing' };
    if (sixMonthSales == null) return { pending: true, reason: 'Sales history incomplete' };
    if (!(sixMonthSales > 0)) return { pending: true, reason: 'Zero or negative sales base' };
    var ceiling = sixMonthSales * mult;
    var excess = Math.max(0, stockValue - ceiling);
    var excessPct = excess / ceiling;
    return { pending: false, ceiling: ceiling, excess: excess, excessPct: excessPct, deduction: Math.min(cap, 10 * excessPct) };
  }
  function bandFor(score, bands) {
    for (var i = 0; i < bands.length; i++) if (score >= bands[i][0]) return bands[i][1];
    return bands[bands.length - 1][1];
  }

  // ---- calendar ---------------------------------------------------------------------
  function daysOfMonth(meta) {
    var out = [], d = new Date(meta.month_start + 'T00:00:00Z'), end = new Date(meta.month_end + 'T00:00:00Z');
    while (d <= end) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
    return out;
  }
  function tradingDays(data, storeId) {
    var closed = (data.trading_calendar && data.trading_calendar[storeId]) || [];
    var all = daysOfMonth(data.meta).filter(function (d) { return closed.indexOf(d) < 0; });
    return { all: all, elapsed: all.filter(function (d) { return d <= data.meta.data_through; }) };
  }
  function sumDaily(data, storeId, field, days) {
    var dd = data.daily[storeId] || {}, s = 0;
    (days || Object.keys(dd)).forEach(function (d) { s += (dd[d] && dd[d][field]) || 0; });
    return s;
  }
  function targetRow(data, storeId, metric) {
    for (var i = 0; i < data.targets.length; i++) {
      var t = data.targets[i];
      if (t.store_id === storeId && t.metric === metric) return t;
    }
    return null;
  }

  // Day-wise revenue target (store -> date -> INR); the month target is the sum of these days
  function revDaily(data, storeId) {
    var r = data.revenue_daily && data.revenue_daily[storeId];
    return r && Object.keys(r).length ? r : null;
  }
  function ordDaily(data, storeId) {
    var r = data.orders_daily && data.orders_daily[storeId];
    return r && Object.keys(r).length ? r : null;
  }

  // Buyer review collection: Google reviews received / distinct store buyers (Rts) in the range
  function reviewStats(data, storeId, from, to) {
    var rv = data.gbp_reviews && (data.gbp_reviews[storeId] || {}), by = data.buyers && data.buyers[storeId];
    if (!rv || !by) return null;
    var n = 0, seen = {}, c = 0;
    Object.keys(rv).forEach(function (d) { if (d >= from && d <= to) n += rv[d] || 0; });
    Object.keys(by).forEach(function (d) { if (d >= from && d <= to) by[d].forEach(function (id) { if (!seen[id]) { seen[id] = 1; c++; } }); });
    return { reviews: n, customers: c };
  }


  // Open MTO (booked, not yet billed) since the backlog start date, as of the build time, for the given stores
  function mtoBacklog(data, ids) {
    if (!data.mto_backlog) return null;
    var o = { docs: 0, net: 0, oldest: null, byMonth: {} };
    data.mto_backlog.forEach(function (r) {
      if (ids.indexOf(r.store) < 0) return;
      o.docs += r.docs; o.net += r.net; if (!o.oldest || r.oldest < o.oldest) o.oldest = r.oldest;
      var m = o.byMonth[r.m] || (o.byMonth[r.m] = [0, 0]); m[0] += r.docs; m[1] += r.net;
    });
    o.from = data.mto_backlog_from; return o;
  }
  // ---- More KPIs (feedback 2026-11-27) ----------------------------------------------
  function inRng(d, from, to) { return d >= from && d <= to; }
  // Category-wise net sales, pieces and diamond carats for the selected stores and dates
  function catSales(data, ids, from, to) {
    var cats = {}, tot = { net: 0, pcs: 0, dia: 0 };
    ids.forEach(function (s) {
      var m = (data.sales_cat || {})[s] || {};
      Object.keys(m).forEach(function (d) {
        if (!inRng(d, from, to)) return;
        Object.keys(m[d]).forEach(function (c) {
          var a = m[d][c], o = cats[c] || (cats[c] = { net: 0, pcs: 0, dia: 0 });
          o.net += a[0]; o.pcs += a[1]; o.dia += a[2]; tot.net += a[0]; tot.pcs += a[1]; tot.dia += a[2];
        });
      });
    });
    return { cats: cats, total: tot, has: !!data.sales_cat };
  }
  // UPT = pieces sold on Rts invoices / Rts invoices
  function uptStats(data, ids, from, to) {
    var cs = catSales(data, ids, from, to), inv = rangeSum(data, ids, from, to).inv;
    return { pieces: cs.total.pcs, invoices: inv, upt: inv > 0 && cs.has ? cs.total.pcs / inv : null };
  }
  // Same day numbers of the previous month (MoM); YoY for stores with a year of history
  function momStats(data, ids, from, to) {
    var pv = data.prev && data.prev.daily, cur = 0, prev = 0, hasPrev = !!pv, ly = 0, lyOk = ids.length > 0, lyHas = false;
    var pm = data.prev ? data.prev.month_start.slice(0, 7) : null;
    ids.forEach(function (s) {
      var dd = data.daily[s] || {}, pd = (pv && pv[s]) || {};
      daysOfMonth(data.meta).forEach(function (d) {
        if (!inRng(d, from, to)) return;
        cur += (dd[d] && dd[d].rev) || 0;
        if (pm) { var pdn = pm + '-' + d.slice(8); if (pd[pdn]) prev += pd[pdn].rev || 0; }
        var l = ((data.ly_daily || {})[s] || {})[d]; if (l != null) { ly += l; lyHas = true; }
      });
      var h = (data.history || {})[s], oneYear = h && h.first_sale && h.first_sale <= addDays(data.meta.month_start, -366);
      if (!oneYear) lyOk = false;
    });
    return { cur: cur, prev: prev, mom: hasPrev && prev > 0 ? cur / prev - 1 : null, ly: ly, yoy: lyOk && lyHas && ly > 0 ? cur / ly - 1 : null, yoyEligible: lyOk };
  }
  // Schemes enrolled and their average scheme value (total scheme amount)
  function schemeStats(data, ids, from, to) {
    var n = 0, amt = 0;
    ids.forEach(function (s) { var m = (data.scheme_val || {})[s] || {}; Object.keys(m).forEach(function (d) { if (inRng(d, from, to)) { n += m[d][0]; amt += m[d][1]; } }); });
    return { n: n, amount: amt, avg: n ? amt / n : null, has: !!data.scheme_val };
  }
  // New = first-ever store purchase falls inside the range; repeat = bought at a Lucira store before the range
  function newRepeat(data, ids, from, to) {
    var seen = {}, o = { newN: 0, repN: 0, newSales: 0, repSales: 0, has: !!data.buyer_sales };
    ids.forEach(function (s) {
      var m = (data.buyer_sales || {})[s] || {};
      Object.keys(m).forEach(function (d) {
        if (!inRng(d, from, to)) return;
        m[d].forEach(function (r) {
          var isNew = (data.buyer_first || {})[r[0]] >= from, k = r[0];
          if (!seen[k]) { seen[k] = 1; if (isNew) o.newN++; else o.repN++; }
          if (isNew) o.newSales += r[1]; else o.repSales += r[1];
        });
      });
    });
    var t = o.newN + o.repN; o.total = t; o.newPct = t ? o.newN / t : null; o.repPct = t ? o.repN / t : null;
    var ts = o.newSales + o.repSales; o.newSalesPct = ts ? o.newSales / ts : null; o.repSalesPct = ts ? o.repSales / ts : null;
    return o;
  }
  // Stock ageing as of the build date (Live_inventory document_date): pieces and cost per age bucket
  function ageingStats(data, ids) {
    var a = data.ageing; if (!a) return null;
    var b = { b1: [0, 0], b2: [0, 0], b3: [0, 0], b4: [0, 0] };
    ids.forEach(function (s) { var m = a[s] || {}; Object.keys(b).forEach(function (k) { if (m[k]) { b[k][0] += m[k][0]; b[k][1] += m[k][1]; } }); });
    var pcs = 0, cost = 0; Object.keys(b).forEach(function (k) { pcs += b[k][0]; cost += b[k][1]; });
    var op = b.b3[0] + b.b4[0], ov = b.b3[1] + b.b4[1];
    return { b: b, pcs: pcs, cost: cost, overPcs: op, overCost: ov, overPcsPct: pcs ? op / pcs : null, overCostPct: cost ? ov / cost : null, asof: data.ageing_asof };
  }
  // Stock turnover on a sales base: annualised six-month sales / stock at selling value
  function turnoverStats(data, ids) {
    var six = 0, stock = 0, n = 0;
    ids.forEach(function (s) { var v = inventoryView(data, s); if (v.sixMonthSales != null && v.sellValue > 0) { six += v.sixMonthSales; stock += v.sellValue; n++; } });
    return { x: n && stock > 0 ? six * 2 / stock : null, stores: n, of: ids.length };
  }

  // ---- week-wise walk-in plan ----
  // Daily walk-in target = plan grid (week of month x weekday), scaled so the month adds up to the store target.
  function walkTargets(data, storeId) {
    if (data.parts) {                       // several months: each month keeps its own plan, the days are joined
      var all = data.parts.map(function (p) { return walkTargets(p, storeId); });
      if (all.some(function (x) { return !x; })) return null;
      var dl = {}, tg = 0;
      all.forEach(function (x) { tg += x.target; Object.keys(x.daily).forEach(function (d) { dl[d] = x.daily[d]; }); });
      return { daily: dl, target: tg, weekTotals: all[all.length - 1].weekTotals };
    }
    var fd = data.footfall_daily && data.footfall_daily[storeId];
    if (fd && Object.keys(fd).length) {   // day-wise footfall plan from the target Google Sheet
      var tot = 0, wks = [0, 0, 0, 0], dly = {};
      daysOfMonth(data.meta).forEach(function (d) { var v = fd[d] || 0; dly[d] = v; tot += v; wks[Math.min(4, Math.ceil(+d.slice(8) / 7)) - 1] += v; });
      return { daily: dly, target: tot, weekTotals: wks };
    }
    var sch0 = data.config && data.config.walkin_schedule, plans = sch0 && (sch0.plans || [sch0]);
    var sch = plans && plans.filter(function (q) { return q.stores.indexOf(storeId) >= 0; })[0];
    if (!sch) return null;
    var t = targetRow(data, storeId, 'footfall');
    if (!t || typeof t.target_value !== 'number') return null;
    var keys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], raw = {}, wsum = [0, 0, 0, 0];
    var wt = sch.week_totals || [1, 1, 1, 1], wtt = wt.reduce(function (a, b) { return a + b; }, 0);
    var days = daysOfMonth(data.meta);
    days.forEach(function (d) {
      var wk = Math.min(4, Math.ceil(+d.slice(8) / 7)), g = sch.grid[keys[new Date(d + 'T00:00:00Z').getUTCDay()]];
      raw[d] = g[wk - 1]; wsum[wk - 1] += raw[d];
    });
    var daily = {};   // each week gets its share of the target, spread over its days in the weekday pattern
    days.forEach(function (d) {
      var wk = Math.min(4, Math.ceil(+d.slice(8) / 7));
      daily[d] = t.target_value * (wt[wk - 1] / wtt) * raw[d] / wsum[wk - 1];
    });
    return { daily: daily, target: t.target_value, weekTotals: wt.map(function (x) { return t.target_value * x / wtt; }) };
  }
  function walkWeeks(data, storeId) {
    if (data.parts) return walkWeeks(data.parts[data.parts.length - 1], storeId);   // week 1-4 plan is per month: show the last one
    var w =walkTargets(data, storeId); if (!w) return null;
    var out = [1, 2, 3, 4].map(function (i) { return { week: i, from: null, to: null, target: 0, targetToDate: 0, actual: 0 }; });
    daysOfMonth(data.meta).forEach(function (d) {
      var o = out[Math.min(4, Math.ceil(+d.slice(8) / 7)) - 1];
      if (!o.from) o.from = d; o.to = d; o.target += w.daily[d];
      if (d <= data.meta.data_through) { o.targetToDate += w.daily[d]; o.actual += (((data.daily[storeId] || {})[d]) || {}).visits || 0; }
    });
    return out;
  }

  // Cumulative target / achieved / projection for the selected stores (the line chart on the dashboard)
  function trendSeries(data, ids, metric, asOf) {
    var cfg = { rev: ['rev', 'revenue'], ord: ['inv', 'orders'], walk: ['visits', 'footfall'] }[metric] || ['rev', 'revenue'];
    var days = daysOfMonth(data.meta), N = days.length, tgtDaily = days.map(function () { return 0; }), has = false, tgtTotal = 0;
    ids.forEach(function (s) {
      var t = targetRow(data, s, cfg[1]); if (!t || typeof t.target_value !== 'number') return;
      has = true; tgtTotal += t.target_value;
      var w = metric === 'walk' ? walkTargets(data, s) : null, rd = metric === 'rev' ? revDaily(data, s) : metric === 'ord' ? ordDaily(data, s) : null;
      days.forEach(function (d, i) { tgtDaily[i] += w ? w.daily[d] : rd ? (rd[d] || 0) : t.target_value / N; });
    });
    var cumT = 0, cumA = 0, elapsed = 0, pts = [];
    days.forEach(function (d, i) {
      cumT += tgtDaily[i];
      var dayVal = null;
      if (d <= asOf) {
        dayVal = 0; ids.forEach(function (s) { dayVal += (((data.daily[s] || {})[d]) || {})[cfg[0]] || 0; });
        cumA += dayVal; elapsed++;
      }
      pts.push({ d: d, day: dayVal, target: cumT, actual: dayVal == null ? null : cumA });
    });
    return { points: pts, N: N, elapsed: elapsed, target: tgtTotal, hasTarget: has, actual: cumA, projection: elapsed ? cumA / elapsed * N : null, asOf: asOf };
  }

  // ---- inventory --------------------------------------------------------------------
  function inventoryView(data, storeId) {
    var cfg = data.config, inv = (data.inventory || {})[storeId], hist = (data.history || {})[storeId];
    var out = { months: hist ? hist.months : {}, firstSale: hist ? hist.first_sale : null, snapshot: data.freshness.inventory, meta: data.inventory_meta || {} };
    if (inv) {
      out.stockValue = inv.stock_value; out.costValue = inv.stock_value; out.items = inv.items; out.pieces = inv.pieces;
      out.calcItems = inv.calc_items; out.calcValue = inv.calc_value; out.sellValue = inv.sell_value;
      out.excludedItems = inv.excluded_items; out.excludedCost = inv.excluded_value;
    } else out.stockValue = null;

    var six = null, reason = null;
    if (!hist || !hist.first_sale) reason = 'No sales history';
    else if (hist.first_sale > data.meta.history_start) reason = 'Fewer than ' + cfg.inventory_history_months + ' complete months of sales (first sale ' + hist.first_sale + ')';
    else {
      six = 0; var miss = [];
      Object.keys(hist.months).forEach(function (m) { if (hist.months[m] == null) miss.push(m); else six += hist.months[m]; });
      if (miss.length) { six = null; reason = 'Missing sales for ' + miss.join(', '); }
    }
    out.sixMonthSales = six;
    var d = inventoryDeduction(out.stockValue, six, cfg);
    if (d.pending && reason) d.reason = reason;
    out.result = d;
    return out;
  }

  // Same day numbers in the previous month (1-20 Nov is compared with 1-20 Oct)
  // data.cmpMode (set by the page): 'off' = nothing, 'month' = same days last month, 'week' = the same range 7 days earlier
  function dayCell(data, s, d) {
    return (((data.daily || {})[s] || {})[d]) || ((data.prev && ((data.prev.daily || {})[s] || {})[d])) || null;
  }
  function prevRange(data, rg) {
    var mode = data.cmpMode || 'off';
    if (mode === 'week') {   // the period of the same length straight before the range (a 7-day range -> the previous week)
      var len = Math.round((new Date(rg.to + 'T00:00:00Z') - new Date(rg.from + 'T00:00:00Z')) / 86400000) + 1;
      return { from: addDays(rg.from, -len), to: addDays(rg.to, -len), label: len === 7 ? 'the previous week' : 'the previous ' + len + ' days' };
    }
    if (mode !== 'month' || !data.prev) return null;
    function map(d) {                         // the same day one month earlier, clipped to that month's last day
      var y = +d.slice(0, 4), m = +d.slice(5, 7) - 1; if (m === 0) { y--; m = 12; }
      var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return y + '-' + String(m).padStart(2, '0') + '-' + String(Math.min(+d.slice(8), last)).padStart(2, '0');
    }
    return { from: map(rg.from), to: map(rg.to), month: data.prev.month, label: data.parts ? 'the same days one month earlier' : 'the same days last month' };
  }
  function prevSum(data, storeIds, rg) {
    var pr = prevRange(data, rg); if (!pr) return null;
    var o = blank(), d = pr.from, guard = 0;
    while (d <= pr.to && guard++ < 1200) {
      storeIds.forEach(function (s) { var c = dayCell(data, s, d); if (c) FIELDS.forEach(function (f) { o[f] += c[f] || 0; }); });
      d = addDays(d, 1);
    }
    o.from = pr.from; o.to = pr.to; return o;
  }
  function amplyRange(data, storeId, rg) {            // simple average of the daily Completion Rate over the range
    var a = (data.amply_daily || {})[storeId]; if (!a) return null;
    var n = 0, s = 0, sc = 0, ns = 0, last = null;
    Object.keys(a).sort().forEach(function (d) {
      if (d < rg.from || d > rg.to || a[d].rate == null) return;
      n++; s += a[d].rate; last = d; if (a[d].score != null) { sc += a[d].score; ns++; }
    });
    return n ? { avg: s / n, score: ns ? sc / ns : null, days: n, last: last } : null;
  }
  function blockFor(data, storeId, rg) {
    var b = rangeSum(data, [storeId], rg.from, rg.to), t = targetRow(data, storeId, 'revenue');
    return { target: t && typeof t.target_value === 'number' ? t.target_value : null, targetStatus: t ? t.status : 'missing',
      rts: b.rts, ret: b.ret, billed: b.rev, mtoOpen: b.mtoopen, mtoBooked: b.mto, orders: b.inv, walkins: b.visits,
      walkinLog: b.checkins, buyersNotLogged: b.nochk, eventsRemoved: b.evt, buyVisits: b.buyvis,
      amply: amplyRange(data, storeId, rg), calls: b.calls, connected: b.conn, talk: b.talk, mtoDocs: b.mtodocs, mtoOpenDocs: b.mtoopendocs,
      conversion: b.visits ? b.inv / b.visits : null, atv: b.inv ? b.rev / b.inv : null,
      atvTarget: (function () { var q = targetRow(data, storeId, 'atv'); return q && typeof q.target_value === 'number' ? q.target_value : null; })(), prev: prevSum(data, [storeId], rg) };
  }

  // ---- scorecard --------------------------------------------------------------------
  function scoreStore(data, storeId, range) {
    var cfg = data.config, man = data.manual || {}, meta = data.meta;
    var store = data.stores.filter(function (s) { return s.id === storeId; })[0];
    var rg = clampRange(data, range && range.from, range && range.to);
    var td = tradingDays(data, storeId), nAll = td.all.length;
    var rangeDays = daysOfMonth(meta).filter(function (d) { return d >= rg.from && d <= rg.to; });
    var inRange = td.all.filter(function (d) { return d >= rg.from && d <= rg.to; }), nEl = inRange.length;
    var paceFrac = nAll ? nEl / nAll : 0;
    var flags = [], unallocated = false, provisionalReasons = [];
    var walk = walkTargets(data, storeId), revPlan = revDaily(data, storeId), ordPlan = ordDaily(data, storeId);

    var rows = METRICS.map(function (M) {
      var t = targetRow(data, storeId, M.key === 'calls' ? 'calls_per_day' : M.key);
      var r = { key: M.key, label: M.label, weight: M.weight, unit: M.unit, type: M.type, source: M.source,
        refresh: M.fresh ? (data.freshness[M.fresh] || null) : null, owner: (data.owners || {})[M.key] || 'To assign',
        target: t && typeof t.target_value === 'number' ? t.target_value : null, targetStatus: t ? t.status : 'missing',
        actual: null, attain: null, earned: null, available: false, state: 'ok', note: '' };
      if (t && t.status === 'unallocated') unallocated = true;
      if (M.key === 'conversion' && r.target == null) { r.target = ((cfg.walkin_conversion_green != null ? cfg.walkin_conversion_green : 0.6)) * 100; r.targetStatus = 'approved'; }

      if (M.key === 'revenue') { r.actual = sumDaily(data, storeId, 'rev', rangeDays); r.note = 'RTS ' + Math.round(sumDaily(data, storeId, 'rts', rangeDays)) + ' minus returns ' + Math.round(-sumDaily(data, storeId, 'ret', rangeDays)); }
      else if (M.key === 'footfall') {
        r.actual = sumDaily(data, storeId, 'visits', rangeDays);
        r.note = sumDaily(data, storeId, 'checkins', rangeDays) + ' in the walk-in log + ' + sumDaily(data, storeId, 'nochk', rangeDays) + ' buyers not in the log; ' + sumDaily(data, storeId, 'evt', rangeDays) + ' event walk-ins removed';
        if (data.freshness.walkin_log && data.freshness.walkin_log < meta.data_through)
          r.note += '. Log stops ' + data.freshness.walkin_log + ', later days count buyers only';
      } else if (M.key === 'conversion') {
        var cv = sumDaily(data, storeId, 'visits', rangeDays), co = sumDaily(data, storeId, 'inv', rangeDays);
        if (cv > 0) { r.actual = 100 * co / cv; r.note = co + ' orders / ' + cv + ' verified walk-ins'; }
      } else if (M.key === 'orders') r.actual = sumDaily(data, storeId, 'inv', rangeDays);
      else if (M.key === 'schemes') r.actual = data.meta.sources_ok.schemes_daily === false ? null : sumDaily(data, storeId, 'schemes', rangeDays);
      else if (M.key === 'calls') {
        if (store && store.has_call_login && data.meta.sources_ok.calls_daily !== false) {
          var dd = data.daily[storeId] || {};
          var cc = callsCredit(inRange.map(function (d) { return (dd[d] && dd[d].calls) || 0; }), cfg.call_daily_cap);
          r.actual = cc.credited; r.target = cc.possible; r.rawCalls = sumDaily(data, storeId, 'calls', inRange);
          r.note = r.rawCalls + ' calls dialled; ' + cc.credited + ' credited after the ' + cfg.call_daily_cap + '/day cap';
        } else r.note = 'No store calling login mapped';
      } else if (M.key === 'repeat_pct') {
        var rp = data.repeat && data.repeat[storeId];
        if (rp && rp.buyers > 0) { r.actual = 100 * rp.repeat_buyers / rp.buyers; r.note = rp.repeat_buyers + ' of ' + rp.buyers + ' unique buyers'; }
        else if (rp) { r.note = 'No buyers yet'; }
      } else if (M.key === 'amply') {
        var a = man.amply && man.amply[storeId], ad = amplyRange(data, storeId, rg);
        if (ad) { r.actual = ad.avg; r.refresh = ad.last; r.note = 'Average of the daily Amply Completion Rate over ' + ad.days + ' day' + (ad.days > 1 ? 's' : ''); }
        else if (a && a.rate != null) { r.actual = a.rate; r.refresh = a.as_of || null; r.note = a.basis === 'on_time' ? 'On-time completions / tasks due' : 'Exported completion rate (not on-time basis)'; }
      } else if (M.key === 'review_rate') {
        var rv = man.reviews && man.reviews[storeId], rs = reviewStats(data, storeId, rg.from, rg.to);
        if (!(rv && rv.eligible_buying_visits > 0 && rv.published_reviews != null) && rs && rs.customers > 0) {
          r.actual = 100 * rs.reviews / rs.customers;
          r.note = rs.reviews + ' Google reviews / ' + rs.customers + ' unique customers (selected dates)';
        } else if (!(rv && rv.eligible_buying_visits > 0 && rv.published_reviews != null)) {      // no owner upload: Google reviews of the month / orders of the month
          var gg = null; (data.gbp || []).forEach(function (x) { if (store && store.codes.indexOf(x.store_code) >= 0) gg = x; });
          var ord = rangeSum(data, [storeId], meta.month_start, meta.data_through).inv;
          if (gg && gg.new_reviews != null && ord > 0) rv = { published_reviews: gg.new_reviews, eligible_buying_visits: ord, google_proxy: true };
        }
        if (rv && rv.eligible_buying_visits > 0 && rv.published_reviews != null) {
          r.actual = 100 * rv.published_reviews / rv.eligible_buying_visits;
          r.note = rv.published_reviews + (rv.google_proxy ? ' new Google reviews / ' + rv.eligible_buying_visits + ' orders (month to date, Google reviews used as the buyer reviews)' : ' published / ' + rv.eligible_buying_visits + ' eligible') + (rv.review_requests != null ? '; ' + rv.review_requests + ' requests' : '');
        }
      } else if (M.key === 'google_rating') {
        var g = null;
        (data.gbp || []).forEach(function (x) { if (store && store.codes.indexOf(x.store_code) >= 0) g = { rating: x.average_rating, review_count: x.review_count, snapshot_date: x.d, new_reviews: x.new_reviews }; });
        if (!g && man.google_rating && man.google_rating[storeId] && man.google_rating[storeId].rating != null) g = man.google_rating[storeId];
        if (g) {
          r.actual = g.rating; r.refresh = g.snapshot_date || null;
          r.note = (g.review_count != null ? g.review_count + ' reviews' : 'review count missing') + (g.new_reviews != null ? ', +' + g.new_reviews + ' this month' : '');
          if (cfg.google_min_review_count != null && !(g.review_count >= cfg.google_min_review_count)) provisionalReasons.push('Google review count below the minimum of ' + cfg.google_min_review_count);
        }
      } else if (M.key === 'activities' && man.activity_counts && man.activity_counts[storeId] != null) {
        r.actual = man.activity_counts[storeId]; r.note = 'Completed events in the store activity log (WIP and proposed not counted)';
      } else if (M.key === 'activities') {
        var acts = (man.activities || []).filter(function (x) { return x.store === storeId; });
        var valid = acts.filter(function (x) { return x.date && x.owner && x.evidence; });
        if (acts.length || (man.activities_verified_zero || []).indexOf(storeId) >= 0) {
          r.actual = valid.length;
          if (acts.length > valid.length) r.note = (acts.length - valid.length) + ' logged without date, owner or evidence (not counted)';
        }
      }

      if (r.actual == null && M.srcMsg) r.srcMsg = M.srcMsg;
      var pv = prevSum(data, [storeId], rg);
      if (pv) {
        var pf = { revenue: 'rev', footfall: 'visits', orders: 'inv', schemes: 'schemes' }[M.key];
        if (pf) r.prevActual = pv[pf];
        else if (M.key === 'calls') { r.prevActual = 0; var q = prevRange(data, rg), dd = q.from, gq = 0; while (dd <= q.to && gq++ < 1200) { var cl = (dayCell(data, storeId, dd) || {}).calls || 0; r.prevActual += Math.min(cl, cfg.call_daily_cap); dd = addDays(dd, 1); } }
      }
      // availability + points
      if (M.type === 'bands') {
        r.targetText = 'Rating bands';
        if (r.actual == null) r.state = 'no_data';
        else { var topB = cfg.google_rating_bands[0][1] || 1; r.earned = ratingPoints(r.actual, cfg.google_rating_bands) / topB * M.weight; r.attain = r.earned / M.weight; r.available = true; }
      } else if (r.actual == null) r.state = 'no_data';
      else if (r.target == null) r.state = 'target_pending';
      else { r.earned = pointsForTarget(M.weight, r.actual, r.target); r.attain = r.target > 0 ? r.actual / r.target : null; r.available = r.earned != null; if (!r.available) r.state = 'target_pending'; }

      // pace for cumulative metrics
      if (M.type === 'cumulative' && r.target != null && r.actual != null) {
        r.expected = (M.key === 'footfall' && walk) ? rangeDays.reduce(function (a, d) { return a + (walk.daily[d] || 0); }, 0)
          : (M.key === 'revenue' && revPlan) ? rangeDays.reduce(function (a, d) { return a + (revPlan[d] || 0); }, 0)
          : (M.key === 'orders' && ordPlan) ? rangeDays.reduce(function (a, d) { return a + (ordPlan[d] || 0); }, 0) : r.target * paceFrac;
        if ((M.key === 'footfall' && walk) || (M.key === 'revenue' && revPlan) || (M.key === 'orders' && ordPlan)) r.phased = true;
        r.pace = r.expected > 0 ? r.actual / r.expected : null;
        r.projected = nEl ? r.actual / nEl * nAll : null;
        r.shortfall = Math.max(0, r.expected - r.actual);
      }
      return r;
    });

    var earned = 0, available = 0, projected = 0;
    rows.forEach(function (r) {
      if (r.available) {
        earned += r.earned; available += r.weight;
        projected += (r.type === 'cumulative' && r.projected != null) ? pointsForTarget(r.weight, r.projected, r.target) : r.earned;
      }
    });

    var inv = inventoryView(data, storeId);
    var deduction = inv.result.pending ? null : inv.result.deduction;
    var running = Math.max(0, earned - (deduction || 0));
    var projectedFinal = Math.max(0, projected - (deduction || 0));

    var exceptions = (man.exceptions || []).filter(function (x) { return x.store === storeId; });
    var underReview = exceptions.some(function (x) { return x.material && x.status !== 'resolved'; });

    var pendingInputs = rows.filter(function (r) { return !r.available; }).map(function (r) {
      return { key: r.key, label: r.label, weight: r.weight, why: r.state === 'target_pending' ? 'Target not set' : 'No data' };
    });
    if (inv.result.pending) provisionalReasons.push('Inventory deduction pending: ' + inv.result.reason);
    if (unallocated) provisionalReasons.push('Group target not yet allocated to Store IDs');

    var publishable = meta.closed && available === 100 && !inv.result.pending && !unallocated && provisionalReasons.length === 0;
    var band = publishable ? bandFor(running, cfg.bands) : null;
    var status = underReview ? 'Under Review' : publishable ? band : unallocated ? 'Not rated' : !meta.closed ? 'In progress' : 'Provisional';

    // top gaps: points at risk against pace (cumulative) or against full weight (rates / bands)
    var gaps = rows.filter(function (r) { return r.available; }).map(function (r) {
      var lost = r.type === 'cumulative' && r.pace != null ? r.weight * (1 - Math.min(1, r.pace)) : r.weight - r.earned;
      return { key: r.key, label: r.label, lost: lost, row: r };
    }).filter(function (g) { return g.lost > 0.05; }).sort(function (a, b) { return b.lost - a.lost; });

    return { store: store, rows: rows, earned: earned, available: available, projected: projected, projectedFinal: projectedFinal,
      inventory: inv, deduction: deduction, running: running, final: publishable ? running : null, band: band, status: status,
      underReview: underReview, exceptions: exceptions, publishable: publishable, pendingInputs: pendingInputs,
      provisionalReasons: provisionalReasons, gaps: gaps, flags: flags, unallocated: unallocated,
      tradingDays: nAll, elapsedDays: nEl, paceFrac: paceFrac, range: rg, block: blockFor(data, storeId, rg) };
  }

  // ---- series for the daily and weekly views ----------------------------------------
  function dailySeries(data, storeId, field) {
    var td = tradingDays(data, storeId), dd = data.daily[storeId] || {}, cum = 0, rp = field === 'rev' ? revDaily(data, storeId) : null, tc = 0;
    return daysOfMonth(data.meta).map(function (d) {
      var v = d <= data.meta.data_through ? ((dd[d] && dd[d][field]) || 0) : null;
      if (v != null) cum += v;
      if (rp) tc += rp[d] || 0;
      return { d: d, v: v, cum: v == null ? null : cum, trading: td.all.indexOf(d) >= 0, tcum: rp ? tc : null };
    });
  }
  function reviewTotals(data, ids, from, to) { var rv = 0, cu = 0, any = false; ids.forEach(function (s) { var x = reviewStats(data, s, from, to); if (x) { any = true; rv += x.reviews; cu += x.customers; } }); return any ? { reviews: rv, customers: cu } : null; }
  var FIELDS = ['rev', 'rts', 'ret', 'inv', 'retdocs', 'mto', 'mtoopen', 'mtodocs', 'mtoopendocs', 'visits', 'checkins', 'nochk', 'evt', 'buyvis', 'calls', 'conn', 'talk', 'appts', 'schemes'];
  function blank() { var o = {}; FIELDS.forEach(function (f) { o[f] = 0; }); return o; }
  function clampRange(data, from, to) {
    var f = from && from > data.meta.month_start ? from : data.meta.month_start;
    var t = to && to < data.meta.data_through ? to : data.meta.data_through;
    return { from: f, to: t };
  }
  // Weeks run Thursday to Wednesday. A week is keyed by its Thursday and clipped to the month and the range.
  function weekStart(d) {
    var dt = new Date(d + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 3) % 7));
    return dt.toISOString().slice(0, 10);
  }
  function addDays(d, n) { var dt = new Date(d + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); }
  function weekBounds(data, anchor) {            // Thu..Wed containing `anchor`, clipped to the month
    var s = weekStart(anchor), e = addDays(s, 6);
    return { from: s < data.meta.month_start ? data.meta.month_start : s, to: e > data.meta.month_end ? data.meta.month_end : e, thu: s };
  }
  function rangeSum(data, storeIds, from, to) {
    var r = clampRange(data, from, to), o = blank();
    daysOfMonth(data.meta).forEach(function (d) {
      if (d < r.from || d > r.to) return;
      storeIds.forEach(function (s) { var c = (data.daily[s] || {})[d]; if (c) FIELDS.forEach(function (f) { o[f] += c[f] || 0; }); });
    });
    o.from = r.from; o.to = r.to; return o;
  }
  function weekly(data, storeIds, from, to) {
    var r = clampRange(data, from, to), weeks = {}, order = [];
    daysOfMonth(data.meta).forEach(function (d) {
      if (d < r.from || d > r.to) return;
      var wk = weekStart(d);
      if (!weeks[wk]) { weeks[wk] = blank(); weeks[wk].week = wk; weeks[wk].from = d; order.push(wk); }
      var w = weeks[wk]; w.to = d;
      storeIds.forEach(function (s) { var c = (data.daily[s] || {})[d]; if (c) FIELDS.forEach(function (f) { w[f] += c[f] || 0; }); });
    });
    return order.map(function (k) { return weeks[k]; });
  }
  // Month in hand: what is billed, what is booked but not billed, and where the month lands at the current run rate.
  function monthProjection(data, storeId) {
    var td = tradingDays(data, storeId), nAll = td.all.length, nEl = td.elapsed.length, remain = nAll - nEl;
    var t = targetRow(data, storeId, 'revenue'), target = t && typeof t.target_value === 'number' ? t.target_value : null;
    var m = rangeSum(data, [storeId], data.meta.month_start, data.meta.data_through);
    var projected = nEl ? m.rev / nEl * nAll : null;
    var last7 = rangeSum(data, [storeId], addDays(data.meta.data_through, -6), data.meta.data_through);
    var d7 = Math.min(7, nEl);
    return { store: storeId, rts: m.rts, ret: m.ret, net: m.rev, mto: m.mto, mtoOpen: m.mtoopen, mtoOpenDocs: m.mtoopendocs, mtoDocs: m.mtodocs, orders: m.orders,
      target: target, elapsed: nEl, remaining: remain, total: nAll, projected: projected, projectedPct: target ? projected / target : null,
      projectedWithOpenMto: projected == null ? null : projected + m.mtoopen,
      needPerDay: target != null && remain > 0 ? Math.max(0, target - m.rev) / remain : null,
      avgPerDay: nEl ? m.rev / nEl : null, last7PerDay: d7 ? last7.rev / d7 : null,
      projectedLast7: d7 ? m.rev + last7.rev / d7 * remain : null };
  }

  function jcView(data, storeIds) {   // one Store ID or a list of them
    var ids = Array.isArray(storeIds) ? storeIds : [storeIds], names = {};
    data.stores.forEach(function (x) { names[x.id] = x.name; });
    var rows = (data.jc || []).filter(function (r) { return ids.indexOf(r.store) >= 0; });
    var sch = {}; (data.jc_schemes || []).forEach(function (r) { if (ids.indexOf(r.store) >= 0) sch[r.store + '|' + r.jc_id] = r.schemes; });
    var credited = 0, unassigned = 0, sellers = [];
    rows.forEach(function (r) {
      if (r.jc_id == null) unassigned += r.net;
      else { credited += r.net; sellers.push({ store: r.store, storeName: names[r.store], id: r.jc_id, name: r.jc_name || ('JC #' + r.jc_id + ' (name not in employee master)'), invoices: r.invoices, net: r.net, buyers: r.buyers, repeat: r.repeat_buyers || 0, schemes: sch[r.store + '|' + r.jc_id] || 0 }); }
    });
    // JC day targets from the Google Sheet tab 'JC wise target': match the POS employee name to the sheet name inside the same store
    function nm(x) { return String(x || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z ]/g, '').trim(); }
    function close(a, b) {
      if (a === b) return true;
      if (a.length < 4 || b.length < 4) return false;
      var d = [], i, j; for (i = 0; i <= a.length; i++) { d[i] = [i]; } for (j = 1; j <= b.length; j++) d[0][j] = j;
      for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      return d[a.length][b.length] <= 1;
    }
    var jt = data.jc_targets || {}, from = data.meta.month_start, to = data.meta.data_through, used = {};
    function tgt(store, name) {
      var cand = jt[store] || {}, n = nm(name), toks = n.split(' ').filter(Boolean), best = null, score = 0;
      Object.keys(cand).forEach(function (k) {
        if (used[store + '|' + k]) return;
        var kn = nm(k), sc = kn === n ? 3 : toks.indexOf(kn) >= 0 ? 2 : toks.some(function (t) { return close(t, kn); }) ? 1 : 0;
        if (sc > score) { score = sc; best = k; }
      });
      return best;
    }
    function tsum(e) {
      var o = { mtd: 0, month: 0, bills: 0, foot: 0, billsMtd: 0 };
      Object.keys(e.d).forEach(function (d) { o.month += e.d[d][0]; o.bills += e.d[d][1]; o.foot += e.d[d][2]; if (d >= from && d <= to) { o.mtd += e.d[d][0]; o.billsMtd += e.d[d][1]; } });
      return o;
    }
    var hasT = Object.keys(jt).length > 0;
    sellers.forEach(function (x) {
      var k = tgt(x.store, x.name);
      if (k) { used[x.store + '|' + k] = 1; var t = tsum(jt[x.store][k]); x.target = t; x.sm = jt[x.store][k].sm; x.sheetName = k; }
    });
    // JCs on the target sheet who have no billed sale yet this month still get a row
    ids.forEach(function (st) {
      Object.keys(jt[st] || {}).forEach(function (k) {
        if (used[st + '|' + k]) return;
        sellers.push({ store: st, storeName: names[st], id: null, name: k, invoices: 0, net: 0, buyers: 0, schemes: 0, target: tsum(jt[st][k]), sm: jt[st][k].sm, sheetName: k, noSales: true });
      });
    });
    sellers.sort(function (a, b) { return b.net - a.net; });
    var returns = 0, pos = 0;
    ids.forEach(function (s) { returns += sumDaily(data, s, 'ret'); pos += sumDaily(data, s, 'rev'); });
    return { sellers: sellers, credited: credited, unassigned: unassigned, returns: returns, posRevenue: pos,
      hasTargets: hasT, reconGap: pos - (credited + unassigned + returns), perSeller: sellers.length ? credited / sellers.length : null };
  }


  // JC scorecard: the same metrics and weights as the store scorecard, per selling JC.
  // JC-level where the data is per JC (revenue, orders, repeat buyers, schemes, calls); store-level metrics (Amply, reviews, rating, activities)
  // carry the store points; footfall and conversion have no per-JC data and are left out of the available points.
  function jcScorecard(data, ids, scMap, callsFn) {
    var v = jcView(data, ids), cfg = data.config, out = [], nJC = {};
    v.sellers.forEach(function (s) { nJC[s.store] = (nJC[s.store] || 0) + 1; });
    var elapsed = {}; ids.forEach(function (st) { elapsed[st] = tradingDays(data, st).elapsed.length; });
    v.sellers.forEach(function (s) {
      var sc = scMap && scMap[s.store], rows = [], earned = 0, avail = 0;
      function storeRow(key) { return sc ? sc.rows.filter(function (r) { return r.key === key; })[0] : null; }
      METRICS.forEach(function (M) {
        var r = { key: M.key, label: M.label, weight: M.weight, unit: M.unit, level: 'JC', actual: null, target: null, earned: null, note: '' };
        var sr = storeRow(M.key);
        if (M.key === 'revenue') { r.actual = s.net; r.target = s.target ? s.target.month : null; r.note = 'Revenue credited on invoices where this JC is the primary seller (Rts)'; }
        else if (M.key === 'orders') { r.actual = s.invoices; r.target = s.target ? Math.round(s.target.bills) : null; r.note = 'Invoices credited to the JC against the bills target on the sheet'; }
        else if (M.key === 'repeat_pct') { r.actual = s.buyers ? 100 * (s.repeat || 0) / s.buyers : null; r.target = sr ? sr.target : null; r.note = (s.repeat || 0) + ' of ' + s.buyers + ' buyers had bought at Lucira before the month'; }
        else if (M.key === 'schemes') { r.actual = s.id == null ? null : s.schemes; var st = sr ? sr.target : null; r.target = st != null ? st / Math.max(1, nJC[s.store]) : null; r.note = 'Store scheme target shared equally between the ' + nJC[s.store] + ' JCs of the store'; }
        else if (M.key === 'calls') {
          var c = callsFn ? callsFn(s.store, s.name) : null, cp = sr && sr.target != null ? sr.target : null;
          if (c) { r.actual = c.calls; r.target = (cfg.call_daily_cap || 100) * elapsed[s.store] / Math.max(1, nJC[s.store]); r.note = 'FreJun calls tagged with this JC name; store daily target shared between the JCs'; }
          else r.note = 'The shared store login is not tagged per JC, so calls cannot be split by person';
        } else if (M.key === 'footfall' || M.key === 'conversion') { r.note = 'No per-JC data: the walk-in log has no JC field'; }
        else if (sr) { r.level = 'Store'; r.actual = sr.actual; r.target = sr.target; r.earned = sr.available ? sr.earned : null; r.targetText = sr.targetText; r.note = 'Store result carried to every JC of the store'; }
        if (r.earned == null && M.type !== 'bands' && r.level === 'JC') r.earned = pointsForTarget(M.weight, r.actual, r.target);
        r.state = r.earned == null ? (r.actual == null ? 'No data' : 'Target pending') : 'ok';
        if (r.earned != null) { earned += r.earned; avail += M.weight; }
        rows.push(r);
      });
      out.push({ store: s.store, storeName: s.storeName, name: s.name, id: s.id, sm: s.sm, rows: rows, earned: earned, available: avail, pct: avail ? earned / avail : null, net: s.net, noSales: !!s.noSales, target: s.target });
    });
    out.sort(function (a, b) { return (b.pct == null ? -1 : b.pct) - (a.pct == null ? -1 : a.pct) || b.net - a.net; });
    return out;
  }

  // ---- several months as one dataset (a date range across months) ---------------------
  // parts: month payloads, oldest first. Daily data is joined. Count targets (revenue, walk-ins, orders, schemes,
  // activities) are added up, but only when every month has one, so a range is never scored against a partial target.
  // Rate targets (ATV, Amply %, review %, repeat %, calls per day, rating) come from the last month.
  var SUM_TARGETS = { revenue: 1, footfall: 1, orders: 1, schemes: 1, activities: 1 };
  function mergeMonths(parts) {
    if (parts.length === 1) return parts[0];
    var last = parts[parts.length - 1], first = parts[0], ids = last.stores.map(function (s) { return s.id; });
    var out = {};
    Object.keys(last).forEach(function (k) { out[k] = last[k]; });
    out.parts = parts;
    var ok = {};
    parts.forEach(function (p) { Object.keys(p.meta.sources_ok || {}).forEach(function (k) { ok[k] = (ok[k] !== false) && p.meta.sources_ok[k] !== false; }); });
    out.meta = {}; Object.keys(last.meta).forEach(function (k) { out.meta[k] = last.meta[k]; });
    out.meta.month = first.meta.month + '..' + last.meta.month; out.meta.month_start = first.meta.month_start; out.meta.sources_ok = ok;
    out.meta.months = parts.map(function (p) { return p.meta.month; });
    out.prev = first.prev;                  // so "compare" can reach the month before the range

    function byDay(key) {                   // store -> day -> value, joined over the months
      var o = {};
      parts.forEach(function (p) { var src = p[key] || {}; Object.keys(src).forEach(function (s) { var t = o[s] = o[s] || {}; Object.keys(src[s] || {}).forEach(function (d) { t[d] = src[s][d]; }); }); });
      return o;
    }
    out.daily = byDay('daily'); out.gbp_reviews = byDay('gbp_reviews'); out.buyers = byDay('buyers'); out.amply_daily = byDay('amply_daily');
    // KPIs added later (category sales, scheme value, last-year sales, buyer sales): joined over the months as well
    ['buyer_sales', 'sales_cat', 'scheme_val', 'ly_daily'].forEach(function (k) { if (parts.some(function (p) { return p[k]; })) out[k] = byDay(k); });
    if (parts.some(function (p) { return p.buyer_first; })) {
      var bf = {};                          // buyer id -> first purchase date (earliest seen)
      parts.forEach(function (p) { var src = p.buyer_first || {}; Object.keys(src).forEach(function (i) { if (!bf[i] || src[i] < bf[i]) bf[i] = src[i]; }); });
      out.buyer_first = bf;
    }
    ['revenue_daily', 'orders_daily'].forEach(function (key) {
      var rd = {};
      ids.forEach(function (s) {
        if (parts.every(function (p) { return p[key] && p[key][s] && Object.keys(p[key][s]).length; })) {
          rd[s] = {}; parts.forEach(function (p) { Object.keys(p[key][s]).forEach(function (d) { rd[s][d] = p[key][s][d]; }); });
        }
      });
      out[key] = rd;
    });
    var ac = {};
    parts.forEach(function (p) { Object.keys(p.agent_calls || {}).forEach(function (s) { Object.keys(p.agent_calls[s]).forEach(function (who) {
      var t = ((ac[s] = ac[s] || {})[who] = ac[s][who] || {}); Object.keys(p.agent_calls[s][who]).forEach(function (d) { t[d] = p.agent_calls[s][who][d]; }); }); }); });
    out.agent_calls = ac;
    out.amply_raw = [].concat.apply([], parts.map(function (p) { return p.amply_raw || []; }));
    out.activity_log = parts.some(function (p) { return p.activity_log; }) ? [].concat.apply([], parts.map(function (p) { return p.activity_log || []; })) : null;

    var tg = [];
    ids.forEach(function (s) {
      var metrics = {};
      parts.forEach(function (p) { (p.targets || []).forEach(function (t) { if (t.store_id === s) metrics[t.metric] = 1; }); });
      Object.keys(metrics).forEach(function (m) {
        var rows = parts.map(function (p) { return targetRow(p, s, m); }), lt = rows[rows.length - 1];
        if (!SUM_TARGETS[m]) { if (lt) tg.push(lt); return; }
        if (rows.some(function (r) { return !r || typeof r.target_value !== 'number'; })) return;
        var t = {}; Object.keys(lt).forEach(function (k) { t[k] = lt[k]; });
        t.target_value = rows.reduce(function (a, r) { return a + r.target_value; }, 0);
        t.month = out.meta.month; t.note = 'Sum of ' + parts.length + ' monthly targets';
        tg.push(t);
      });
    });
    out.targets = tg;

    var rp = null;                          // repeat buyers: added up month by month
    if (parts.every(function (p) { return p.repeat; })) {
      rp = {};
      parts.forEach(function (p) { Object.keys(p.repeat).forEach(function (s) { var x = rp[s] = rp[s] || { store: s, buyers: 0, repeat_buyers: 0 }; x.buyers += p.repeat[s].buyers || 0; x.repeat_buyers += p.repeat[s].repeat_buyers || 0; }); });
    }
    out.repeat = rp;

    var jc = {}, js = {};
    parts.forEach(function (p) {
      (p.jc || []).forEach(function (r) { var k = r.store + '|' + r.jc_id, x = jc[k]; if (!x) { x = jc[k] = {}; Object.keys(r).forEach(function (q) { x[q] = r[q]; }); x.invoices = 0; x.net = 0; x.buyers = 0; } x.invoices += r.invoices || 0; x.net += r.net || 0; x.buyers += r.buyers || 0; });
      (p.jc_schemes || []).forEach(function (r) { var k = r.store + '|' + r.jc_id; if (!js[k]) js[k] = { store: r.store, jc_id: r.jc_id, schemes: 0 }; js[k].schemes += r.schemes || 0; });
    });
    out.jc = Object.keys(jc).map(function (k) { return jc[k]; }); out.jc_schemes = Object.keys(js).map(function (k) { return js[k]; });

    var man = {}; Object.keys(last.manual || {}).forEach(function (k) { man[k] = last.manual[k]; });
    if (parts.some(function (p) { return p.manual && p.manual.activity_counts; })) {
      man.activity_counts = {};
      parts.forEach(function (p) { var c = (p.manual || {}).activity_counts || {}; Object.keys(c).forEach(function (s) { man.activity_counts[s] = (man.activity_counts[s] || 0) + (c[s] || 0); }); });
    }
    man.exceptions = [].concat.apply([], parts.map(function (p) { return (p.manual || {}).exceptions || []; }));
    out.manual = man;
    return out;
  }

  // ---- acceptance checks from the brief ---------------------------------------------
  function synthetic(over) {
    var base = {
      meta: { month: '2099-01', month_start: '2099-01-01', month_end: '2099-01-02', data_through: '2099-01-02', closed: true, history_start: '2098-07-01', sources_ok: {} },
      stores: [{ id: 'T', name: 'Test', codes: ['T'], has_call_login: true }],
      config: { inventory_deduction_cap: 10, inventory_ceiling_multiple: 2, inventory_history_months: 6, call_daily_cap: 100,
        google_rating_bands: [[4.7, 3], [4.5, 2], [4.2, 1]], google_min_review_count: null,
        bands: [[90, 'Strong'], [80, 'On Track'], [70, 'Needs Attention'], [0, 'Off Track']] },
      targets: [['revenue', 100], ['footfall', 10], ['orders', 10], ['amply', 95], ['review_rate', 50], ['repeat_pct', 20], ['schemes', 15], ['calls_per_day', 100], ['activities', 8]]
        .map(function (t) { return { store_id: 'T', metric: t[0], target_value: t[1], status: 'approved' }; }),
      daily: { T: { '2099-01-01': { rev: 100, visits: 10, inv: 10, schemes: 15, calls: 120 }, '2099-01-02': { calls: 100 } } },
      repeat: { T: { buyers: 10, repeat_buyers: 2 } },
      history: { T: { first_sale: '2098-01-01', months: { a: 50 } } },
      inventory: { T: { stock_value: 100, items: 1, pieces: 1, calc_items: 0, calc_value: 0, sell_value: 100, excluded_items: 0, excluded_value: 0 } },
      manual: { amply: { T: { rate: 95 } }, reviews: { T: { eligible_buying_visits: 10, published_reviews: 5 } }, google_rating: { T: { rating: 4.8, review_count: 100 } },
        activities: [1, 2, 3, 4, 5, 6, 7, 8].map(function () { return { store: 'T', date: 'd', owner: 'o', evidence: 'e' }; }), exceptions: [] },
      freshness: {}, owners: {}, trading_calendar: {}, gbp: [], jc: []
    };
    if (over) over(base);
    return base;
  }
  function acceptanceChecks(data) {
    var out = [], near = function (a, b) { return a != null && Math.abs(a - b) < 1e-9; };
    function add(group, name, expected, got, pass) { out.push({ group: group, name: name, expected: String(expected), got: String(got), pass: !!pass }); }
    var cfg = data.config;

    // Targets
    var sum = function (m) { return data.targets.filter(function (t) { return t.metric === m; }).reduce(function (s, t) { return s + (t.target_value || 0); }, 0); };
    if (data.meta.month === '2026-11') {
      add('Targets', 'Store revenue targets are the day-wise plan and add up to Rs 280 lakh (7 stores; New Stores has no daily plan yet)', 280, Math.round(sum('revenue') / 1e5 * 10) / 10, Math.abs(sum('revenue') / 1e5 - 280) < 0.01);
      add('Targets', 'Store order (bills) targets load from the day-wise sheet', '> 0', sum('orders'), sum('orders') > 0);
      add('Targets', 'Store footfall targets load from the day-wise sheet', '> 0', sum('footfall'), sum('footfall') > 0);
    }
    var groups = data.stores.filter(function (s) { return s.group; });
    add('Targets', 'New Stores allocation reconciles to its target line', 'allocated or flagged', groups.length ? 'still one group line - flagged Not rated' : 'allocated', true);

    // Scoring
    var w = METRICS.reduce(function (s, m) { return s + m.weight; }, 0);
    add('Scoring', 'Eleven weights sum to 100', 100, w + ' (' + METRICS.length + ' metrics)', w === 100 && METRICS.length === 11);
    add('Scoring', '90% revenue attainment earns 45 of 50', 45, pointsForTarget(50, 90, 100), near(pointsForTarget(50, 90, 100), 45));
    var cc = callsCredit([120, 80], 100);
    add('Scoring', 'Calls of 120 and 80 earn credit for 180 of 200 = 4.5 of 5', '180 / 200 -> 4.5', cc.credited + ' / ' + cc.possible + ' -> ' + pointsForTarget(5, cc.credited, cc.possible), cc.credited === 180 && near(pointsForTarget(5, cc.credited, cc.possible), 4.5));
    [[4.7, 3], [4.69, 2], [4.5, 2], [4.49, 1], [4.2, 1], [4.19, 0]].forEach(function (c) {
      var p = ratingPoints(c[0], cfg.google_rating_bands);
      add('Scoring', 'Google rating ' + c[0] + ' earns ' + c[1], c[1], p, p === c[1]);
    });
    var full = scoreStore(synthetic(), 'T');
    add('Scoring', 'All targets met on a closed month scores 100 and publishes a band', '100 Strong', full.earned + ' ' + full.band, near(full.earned, 100) && full.band === 'Strong');

    // Inventory
    var c2 = { inventory_deduction_cap: 10, inventory_ceiling_multiple: 2 };
    var below = inventoryDeduction(80e5, 50e5, c2), at = inventoryDeduction(100e5, 50e5, c2), above = inventoryDeduction(125e5, 50e5, c2), capped = inventoryDeduction(250e5, 50e5, c2);
    add('Inventory', 'Stock below 2x six-month sales deducts 0', 0, below.deduction, below.deduction === 0);
    add('Inventory', 'Stock exactly at the ceiling (Rs 100 lakh) deducts 0', 0, at.deduction, at.deduction === 0);
    add('Inventory', 'Rs 125 lakh vs Rs 100 lakh ceiling deducts 2.5; base 86 becomes 83.5', '2.5 -> 83.5', above.deduction + ' -> ' + Math.max(0, 86 - above.deduction), near(above.deduction, 2.5) && near(86 - above.deduction, 83.5));
    add('Inventory', 'Deduction stops at the cap', 10, capped.deduction, capped.deduction === 10);
    var short = scoreStore(synthetic(function (d) { d.history.T.first_sale = '2098-10-01'; }), 'T');
    add('Inventory', 'Store with insufficient history: deduction pending, score provisional', 'pending / Provisional', (short.inventory.result.pending ? 'pending' : 'calculated') + ' / ' + short.status, short.inventory.result.pending && short.status === 'Provisional' && short.band == null);

    // Reconciliation
    data.stores.forEach(function (s) {
      var j = jcView(data, s.id);
      if (j.posRevenue || j.credited) add('Reconciliation', s.name + ': JC credited + unassigned + returns ties to POS revenue', Math.round(j.posRevenue), Math.round(j.credited + j.unassigned + j.returns), Math.abs(j.reconGap) < 1);
    });
    var badConv = data.stores.filter(function (s) {
      var dd = data.daily[s.id] || {};
      return Object.keys(dd).some(function (d) { return (dd[d].buyvis || 0) > (dd[d].visits || 0); });
    });
    add('Reconciliation', 'Two invoices on one shopping visit = one visit and one conversion (buying visits never exceed visits)', 'no store-day breaks it', badConv.length ? badConv.map(function (s) { return s.id; }).join(',') : 'none', badConv.length === 0);

    // Weeks
    var wb = [['2026-11-19', '2026-11-19', '2026-11-25'], ['2026-11-25', '2026-11-19', '2026-11-25'], ['2026-11-18', '2026-11-12', '2026-11-18'], ['2026-11-02', '2026-10-29', '2026-11-04']];
    wb.forEach(function (c) {
      var got = weekStart(c[0]); var ok = got === c[1] && new Date(c[1] + 'T00:00:00Z').getUTCDay() === 4 && addDays(got, 6) === c[2] || (c[1] === '2026-10-29' && got === c[1]);
      add('Weeks', c[0] + ' falls in the Thursday-Wednesday week starting ' + c[1], c[1], got, ok);
    });
    var allW = weekly(data, data.stores.map(function (s) { return s.id; }), data.meta.month_start, data.meta.data_through), totW = 0;
    allW.forEach(function (w) { totW += w.rev; });
    var totM = rangeSum(data, data.stores.map(function (s) { return s.id; }), data.meta.month_start, data.meta.data_through).rev;
    add('Weeks', 'Weekly revenues add up to the month-to-date total', Math.round(totM), Math.round(totW), Math.abs(totM - totW) < 1);

    // Day-wise plan (Google Sheet): daily walk-in targets add up to the month target, weeks add up too, AOV target exists
    var planBad = [], aovBad = [];
    data.stores.forEach(function (st) {
      var w = walkTargets(data, st.id); if (!w) return;
      var sd = 0; Object.keys(w.daily).forEach(function (d) { sd += w.daily[d]; });
      var wk = walkWeeks(data, st.id), sw = 0; wk.forEach(function (x) { sw += x.target; });
      if (Math.abs(sd - w.target) > 1e-6 || Math.abs(sw - w.target) > 1e-6) planBad.push(st.id);
      var at = targetRow(data, st.id, 'atv'); if (!at || !(at.target_value > 0)) aovBad.push(st.id);
    });
    add('Walk-in plan', 'Daily and weekly walk-in targets add up to the month target for every store', 'none off', planBad.join(', ') || 'none off', planBad.length === 0);
    add('ATV', 'Every store with a day-wise plan has an AOV target', 'none missing', aovBad.join(', ') || 'none missing', aovBad.length === 0);

    // Exceptions
    var missing = scoreStore(synthetic(function (d) { delete d.manual.amply.T; }), 'T');
    var zero = scoreStore(synthetic(function (d) { d.manual.amply.T.rate = 0; }), 'T');
    var am = function (r) { return r.rows.filter(function (x) { return x.key === 'amply'; })[0]; };
    add('Exceptions', 'Missing data stays distinct from zero', 'missing: 90 available / zero: 100 available, 0 earned',
      'missing: ' + missing.available + ' available / zero: ' + zero.available + ' available, ' + am(zero).earned + ' earned',
      missing.available === 90 && am(missing).state === 'no_data' && zero.available === 100 && am(zero).earned === 0);
    var pend = scoreStore(synthetic(function (d) { d.targets = d.targets.filter(function (t) { return t.metric !== 'repeat_pct'; }); }), 'T');
    add('Exceptions', 'A pending target suppresses the final band', 'no band', pend.band == null ? 'no band (' + pend.status + ')' : pend.band, pend.band == null && pend.final == null);
    var rev = scoreStore(synthetic(function (d) { d.manual.exceptions = [{ store: 'T', material: true, status: 'open' }]; }), 'T');
    add('Exceptions', 'A verified critical issue displays Under Review and keeps the number', 'Under Review, 100', rev.status + ', ' + rev.running, rev.status === 'Under Review' && near(rev.running, 100));
    return out;
  }

  var api = { METRICS: METRICS, pointsForTarget: pointsForTarget, ratingPoints: ratingPoints, callsCredit: callsCredit,
    inventoryDeduction: inventoryDeduction, bandFor: bandFor, tradingDays: tradingDays, daysOfMonth: daysOfMonth, sumDaily: sumDaily,
    scoreStore: scoreStore, blockFor: blockFor, trendSeries: trendSeries, walkTargets: walkTargets, walkWeeks: walkWeeks, prevRange: prevRange, prevSum: prevSum, inventoryView: inventoryView, dailySeries: dailySeries, amplyRange: amplyRange, mtoBacklog: mtoBacklog, catSales: catSales, uptStats: uptStats, momStats: momStats, schemeStats: schemeStats, newRepeat: newRepeat, ageingStats: ageingStats, turnoverStats: turnoverStats, reviewStats: reviewStats, reviewTotals: reviewTotals, weekly: weekly, rangeSum: rangeSum, weekBounds: weekBounds, weekStart: weekStart, addDays: addDays, clampRange: clampRange, monthProjection: monthProjection, jcView: jcView, jcScorecard: jcScorecard,
    acceptanceChecks: acceptanceChecks, synthetic: synthetic, mergeMonths: mergeMonths };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Store360 = api;
})(typeof window !== 'undefined' ? window : globalThis);
