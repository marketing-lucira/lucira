// One-off patch (12 Dec 2026): moves tools/page.html from the PDF snapshot to the live BigQuery API.
// - every section follows the picked dates (platforms, sources, landing pages, new vs returning)
// - every KPI card gets "All ..." and "Returning share"
// - platform table: hidden "Last 7 days" columns, opened per column or all at once
// Usage: node tools/patch_v3_live.js   (then node tools/assemble.js)
const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, 'page.html');
let s = fs.readFileSync(file, 'utf8').split('\r\n').join('\n');
function rep(a, b, n) {
  const c = s.split(a).length - 1;
  if (c !== (n || 1)) throw new Error('expected ' + (n || 1) + ' match, got ' + c + ' for: ' + a.slice(0, 100));
  s = s.split(a).join(b);
}
const ip = (en, hi) => '<span class="lr-i lr-i--left"><button type="button" class="lr-ibtn" aria-label="What does this mean?">i</button><span class="lr-ipop" role="tooltip"><span class="lr-ien">' + en + '</span><span class="lr-ihi">' + hi + '</span></span></span>';
const ipR = (en, hi) => '<span class="lr-i"><button type="button" class="lr-ibtn" aria-label="What does this mean?">i</button><span class="lr-ipop" role="tooltip"><span class="lr-ien">' + en + '</span><span class="lr-ihi">' + hi + '</span></span></span>';
const RL = '<span data-draw="rlabel" data-source="rwin">—</span>';

// ---------------------------------------------------------------- CSS
rep('@media print {', `.lr-busy .lr-main, .lr-busy .lr-banner { opacity: .55; transition: opacity .2s; }
.lr-ptable th.lr-th { white-space: nowrap; }
.lr-ptable th .lr-th-in { display: inline-flex; align-items: center; gap: 5px; }
.lr-l7btn { appearance: none; border: 1px solid var(--lr-line); background: var(--lr-paper); color: var(--lr-brown); font: 600 10px/1 var(--lr-sans); padding: 3px 5px; border-radius: 6px; cursor: pointer; letter-spacing: .02em; }
.lr-l7btn:hover, .lr-l7btn.is-on { background: var(--lr-brown); color: #fff; border-color: var(--lr-brown); }
.lr-ptable th.lr-l7h { background: #F6ECEF; color: var(--lr-brown); }
.lr-ptable th.lr-l7h small { display: block; font-weight: 400; font-size: 10.5px; color: var(--lr-muted); }
.lr-ptable td.lr-l7 { background: #FBF4F6; color: var(--lr-brown); border-left: 1px dashed var(--lr-line); }
.lr-l7bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 10px; font-size: 13px; color: var(--lr-muted); }
.lr-l7bar .lr-csv { padding: 6px 11px; font-size: 12.5px; }
.lr-l7bar .lr-csv.is-on { background: var(--lr-brown); color: #fff; border-color: var(--lr-brown); }
@media print {`);

// ---------------------------------------------------------------- header
rep('<p class="lr-subhead">10 Nov to 9 Dec 2026 · 9 Dec partial · GA4 property 478308692</p>',
  '<p class="lr-subhead">Live from BigQuery · GA4 property 478308692 · <span data-draw="datathru" data-source="daily">—</span></p>');
rep('<span class="lr-built">Report generated 2026-12-10 IST</span>', '<span class="lr-built">GA4 refreshed every 6 hours</span>');

// ---------------------------------------------------------------- filter panel
rep(ip('Previous period means the same number of days just before your range. For all 30 days it is 11 Oct to 9 Nov from the report totals. The report has daily rows only from 10 Nov, so a short range near the start may have no comparison.', 'Previous period = aapki range se theek pehle utne hi din. Poore 30 din ke liye ye report ke totals se 11 Oct se 9 Nov hai. Report me daily data 10 Nov se hi hai, isliye shuru ki chhoti range ka comparison nahi milega.').replace('lr-i lr-i--left', 'lr-i lr-i--left'),
  ip('Previous period means the same number of days just before your range. Every card and table is compared with it.', 'Previous period = aapki range se theek pehle utne hi din. Har card aur table usi se compare hota hai.'));
rep('<button type="button" class="lr-hchip" data-preset="1">Yesterday (9 Dec)</button>', '<button type="button" class="lr-hchip" data-preset="1" data-draw="ydaychip" data-source="daily">Yesterday</button>');
rep('<button type="button" class="lr-hchip" data-preset="30">All 30 days</button>', '<button type="button" class="lr-hchip" data-preset="90">All 90 days</button>\n          <button type="button" class="lr-hchip" data-preset="60">Last 60 days</button>\n          <button type="button" class="lr-hchip" data-preset="30">Last 30 days</button>');

// ---------------------------------------------------------------- KPI section
rep(ip('Totals for the full 30 days, or per-day averages for a shorter range, each compared with the period before. Coloured tint: pink means lower than before, green means higher.', 'Poore 30 din me total, chhoti range me per-day average, pichhle period se compare karke. Pink card = pehle se kam, green card = pehle se zyada.'),
  ip('Totals for the days you picked, compared with the same number of days before. The box at the bottom of each card shows the same number for all users, new and returning, and the returning share of it. Coloured tint: pink means lower than before, green means higher.', 'Chune hue dinon ka total, utne hi pichhle dinon se compare karke. Har card ke neeche wala box wahi number sabhi users (naye + returning) ka dikhata hai, aur usme returning ka hissa. Pink card = pehle se kam, green card = pehle se zyada.'));
rep(ipR('Pick one source to see its 30-day totals in the cards. The report has no daily split by source, so the date range does not apply, and only returning users have a comparison.', 'Ek source chunein to cards me uske 30 din ke total dikhenge. Report me source ka daily data nahi hai, isliye date range lagu nahi hoti aur sirf returning users ka comparison milta hai.'),
  ipR('Pick one source to see its totals for the picked days in the cards. Only returning users have a comparison.', 'Ek source chunein to cards me chune hue dinon ke uske total dikhenge. Sirf returning users ka comparison milta hai.'));
rep(ipR('Users GA4 has seen before on the same browser or device. They are not repeat buyers. For the full 30 days this is unique users; for a shorter range it is the average per day. All users is an estimate: returning users divided by the returning share.', 'Wo users jinhe GA4 ne pehle isi browser ya device par dekha hai. Ye repeat buyer nahi hain. Poore 30 din me unique users, chhoti range me per-day average. All users ek andaza hai: returning users ÷ returning share.'),
  ipR('Users GA4 has seen before on the same browser or device. They are not repeat buyers. Unique users across the picked days. All users counts new and returning users together.', 'Wo users jinhe GA4 ne pehle isi browser ya device par dekha hai. Ye repeat buyer nahi hain. Chune hue dinon me unique users. All users = naye aur returning dono milakar.'));
rep('<span>All users ≈ <b', '<span>All users <b');
const allBox = (m, label) => `
          <div class="lr-allusers lr-v-all">
            <span>${label} <b data-draw="kv" data-metric="all_${m}" data-f="current" data-source="kpis">—</b></span>
            <span>Returning share <b data-draw="kv" data-metric="share_${m}" data-f="current" data-source="kpis">—</b></span>
          </div>`;
[['sessions', 'All sessions'], ['product_views', 'All product views'], ['add_to_cart', 'All add to cart'], ['begin_checkout', 'All checkouts'], ['purchases', 'All purchases'], ['revenue', 'All revenue']].forEach(([m, label]) => {
  const foot = `data-draw="kv" data-metric="${m}" data-f="previous" data-source="kpis" data-field="previous" data-where="metric=${m}">—</span></span></div>`;
  rep(foot, foot + allBox(m, label));
});

rep('<p class="lr-note" style="margin:8px 0 0">9 Dec was still in progress when the report ran, so its numbers are partial. Returning share is returning users as a share of all users that day.</p>',
  '<p class="lr-note" style="margin:8px 0 0">The latest day can still be filling in: GA4 keeps updating a day for up to 3 days. Returning share is returning users as a share of all users that day.</p>');

// ---------------------------------------------------------------- new vs returning
rep('<p class="lr-eyebrow">Returning vs new · 30 days</p>', '<p class="lr-eyebrow">Returning vs new · ' + RL + '</p>');
rep('Actions per returning user divided by actions per new user over the 30 days.', 'Actions per returning user divided by actions per new user over the picked days.');
rep('30 din me ek returning user ke actions', 'Chune hue dinon me ek returning user ke actions');

// ---------------------------------------------------------------- platforms
rep('<p class="lr-eyebrow">Paid campaigns · 10 Nov to 9 Dec</p>', '<p class="lr-eyebrow">Paid campaigns · ' + RL + '</p>');
rep('<p class="lr-sub">Google, Meta, Criteo and RTB House, top-of-funnel campaigns excluded. Click a platform to open its campaigns. The report has no daily split for campaigns, so the date filter does not change this section.</p>',
  '<p class="lr-sub">Google, Meta, Criteo and RTB House, top-of-funnel campaigns excluded. Click a platform to open its campaigns. Follows the date range above. Press <b>7D</b> on a column, or <b>Show last 7 days</b>, to see the last 7 days of the range next to it.</p>');
rep(`<table class="lr-table lr-ptable">
          <thead><tr>
            <th class="lr-l lr-th">Platform / campaign</th>
            <th class="lr-th">Campaigns</th>
            <th class="lr-th">Spend</th>
            <th class="lr-th">Clicks</th>
            <th class="lr-th">CPC</th>
            <th class="lr-th">CTR</th>
            <th class="lr-th">Ret. users</th>
            <th class="lr-th">Users Δ</th>
            <th class="lr-th">Sessions</th>
            <th class="lr-th">ATC</th>
            <th class="lr-th">Checkout</th>
            <th class="lr-th">Deals</th>
            <th class="lr-th">Spend / deal</th>
            <th class="lr-th">Purch.</th>
            <th class="lr-th">Revenue</th>
            <th class="lr-th">ROAS</th>
          </tr></thead>
          <tbody data-draw="plattable" data-source="platforms platx campaigns campx"></tbody>`,
  `<table class="lr-table lr-ptable">
          <thead><tr data-draw="plathead" data-source="rwin"></tr></thead>
          <tbody data-draw="plattable" data-source="platforms platx campaigns campx platforms7 campaigns7"></tbody>`);
rep('<div class="lr-tablewrap lr-ptablewrap" id="campaign-table">', '<div class="lr-l7bar" data-draw="l7bar" data-source="rwin"></div>\n      <div class="lr-tablewrap lr-ptablewrap" id="campaign-table">');
s = s.replace(/<p class="lr-note">Spend, clicks, CPC and CTR are for the whole campaign;[^\n]*<\/p>/, () =>
  '<p class="lr-note">Spend, clicks, CPC and CTR are for the whole campaign; users, sessions, add to cart, checkout, purchases and revenue count returning users only. ROAS is GA4 returning revenue divided by spend. Deals are Zoho deals created in the range, matched on UTM source and campaign. Meta clicks are link clicks. Meta UTM tags often carry the ad name, so Meta spend is matched by ad name where a GA4 campaign uses it and by campaign name otherwise; rows with spend and no returning users are ads or campaigns whose UTM tag does not match. Criteo "Rt" and "CartAbandoned" ad sets are matched to their GA4 campaigns; Criteo "Acquisition" is top of funnel and left out.</p>');
rep(ip('Compares one day (yesterday by default) with a day you pick, the same weekday a week earlier, the average of the 7 days before, and the 30-day average. It covers all traffic: the report has no daily split by platform or campaign.', 'Ek din (default me kal) ko aapke chune din, pichhle hafte ke usi din, usse pehle ke 7 din ke average aur 30 din ke average se compare karta hai. Ye poori traffic ka hai: report me platform ya campaign ka daily data nahi hai.'),
  ip('Compares one day (yesterday by default) with a day you pick, the same weekday a week earlier, the average of the 7 days before, and the average of the picked date range. It covers all traffic.', 'Ek din (default me kal) ko aapke chune din, pichhle hafte ke usi din, usse pehle ke 7 din ke average aur chuni hui date range ke average se compare karta hai. Ye poori traffic ka hai.'));
rep('<p class="lr-note" style="margin:10px 0 0">9 Dec was still in progress when the report ran, so it reads low against full days.</p>',
  '<p class="lr-note" style="margin:10px 0 0">The latest day can still be filling in, so it may read low against full days.</p>');
rep('<p class="lr-sub" style="margin-bottom:10px">Each bar is 100%. Criteo and RTB House take a third of spend and bring no tracked returning revenue.</p>',
  '<p class="lr-sub" style="margin-bottom:10px">Each bar is 100%. A platform whose spend share is far above its revenue or deals share is costing more than it brings back.</p>');
rep('One dot per campaign with spend in the report.', 'One dot per campaign with both spend and returning users in the picked days.');

// ---------------------------------------------------------------- sources and landing
rep('<p class="lr-eyebrow">Traffic sources · 10 Nov to 9 Dec</p>', '<p class="lr-eyebrow">Traffic sources · ' + RL + '</p>');
rep('Δ vs prev compares returning users with 11 Oct to 9 Nov.', 'Δ vs prev compares returning users with the same number of days before.');
rep('Δ vs prev returning users ko 11 Oct se 9 Nov se compare karta hai.', 'Δ vs prev returning users ko utne hi pichhle dinon se compare karta hai.');
rep('<p class="lr-sub">Top 30 of 60 source / medium rows in the report. The date filter does not change this section.</p>', '<p class="lr-sub">Source / medium rows for the picked days, biggest first. Follows the date range above.</p>');
rep('<p class="lr-eyebrow">Landing pages · 10 Nov to 9 Dec</p>', '<p class="lr-eyebrow">Landing pages · ' + RL + '</p>');
rep('<p class="lr-sub">Chain and solitaire product pages pull returning users in, but the home page and untracked landings carry most add-to-carts and every purchase. The date filter does not change this section.</p>',
  '<p class="lr-sub">The first page of each returning session, for the picked days. (not set) means GA4 logged no page view for the session. Follows the date range above.</p>');

// ---------------------------------------------------------------- footer notes
s = s.replace(/<summary>Definitions and data notes from the report<\/summary>\s*<ul>[\s\S]*?<\/ul>/, () => `<summary>Definitions and data notes</summary>
        <ul>
          <li>Returning user: a user with a GA4 session number above 1, so GA4 has seen the same browser or device before. It is not a repeat purchaser.</li>
          <li>All numbers are read live from BigQuery for the dates you pick and compared with the same number of days just before. Unique users are counted across the whole range, not added up day by day.</li>
          <li>GA4 numbers come from the raw GA4 export (property 478308692) through the table ga4_dashboard.returning_users_sessions, rebuilt every 6 hours by the scheduled query "Returning users sessions refresh". GA4's own reports estimate users, so their returning users and sessions run about 15 to 20% lower than these exact counts.</li>
          <li>Source, medium and campaign are GA4's session last-click attribution. Landing page is the first page view of the session.</li>
          <li>Add to cart: a phone-number gate after add to cart since 1 Oct 2026 lowers tracked add-to-cart counts.</li>
          <li>GA4 purchase capture under-counts. Use Shopify or the CRM for reconciliation-grade revenue.</li>
          <li>Spend: Google Ads from the Google Ads export, Meta from ds_imputed_reporting.meta_ad_lvl_spends, Criteo and RTB House from their BigQuery reports. Top-of-funnel campaigns (name contains "tof") and Criteo "Acquisition" are left out.</li>
          <li>Deals: Zoho CRM deals created in the range, matched to platform and campaign by UTM source and UTM campaign.</li>
        </ul>`);

// ---------------------------------------------------------------- calcs: window, period
rep(`    let prev_from = null, prev_to = null, prev_kind;
    if (p.cmp === 'off') prev_kind = 'off';
    else if (full) { prev_from = '2026-10-11'; prev_to = '2026-11-09'; prev_kind = 'report'; }
    else {
      const i = dates.indexOf(sel[0]);
      const start = Date.parse(sel[0] + 'T00:00:00Z');
      prev_from = iso(start - n * day); prev_to = iso(start - day);
      prev_kind = i - n >= 0 ? 'window' : 'outside';
    }
    return [{ from: sel[0], to: sel[n - 1], days: n, full, prev_from, prev_to, prev_kind }];`,
`    let prev_from = null, prev_to = null, prev_kind;
    if (p.cmp === 'off') prev_kind = 'off';
    else {
      const start = Date.parse(sel[0] + 'T00:00:00Z');
      prev_from = iso(start - n * day); prev_to = iso(start - day);
      prev_kind = 'window';
    }
    return [{ from: sel[0], to: sel[n - 1], days: n, full: true, all: full, prev_from, prev_to, prev_kind }];`);
rep(`  inputs: ['daily', 'totals', 'window'],
  title: 'KPIs for the selected days',
  description: 'Full 30 days: the report totals. Shorter range: daily rows added up, returning users as a daily average, compared with the same number of days before.',`,
`  inputs: ['daily', 'totals', 'window'],
  title: 'KPIs for the selected days',
  description: 'Totals for the picked days from BigQuery, unique returning users across the range, compared with the same number of days before.',`);
rep(`      if (w.full) { C[k] = T[k].current; P[k] = w.prev_kind === 'report' ? T[k].previous : null; }
      else { C[k] = sum(cur, k); P[k] = prev ? sum(prev, k) : null; }`,
`      C[k] = T[k] ? T[k].current : sum(cur, k); P[k] = w.prev_kind === 'window' && T[k] ? T[k].previous : null;`);
rep(`    if (w.full) {
      unit = 'unique';
      C.returning_users = T.returning_users.current;
      P.returning_users = w.prev_kind === 'report' ? T.returning_users.previous : null;
    } else {
      unit = 'avg per day';
      C.returning_users = Math.round(sum(cur, 'returning_users') / cur.length * 10) / 10;
      P.returning_users = prev ? Math.round(sum(prev, 'returning_users') / prev.length * 10) / 10 : null;
    }`,
`    unit = 'unique';
    C.returning_users = T.returning_users ? T.returning_users.current : null;
    P.returning_users = w.prev_kind === 'window' && T.returning_users ? T.returning_users.previous : null;`);
rep("description: 'Each selected day, with the matching comparison day (first with first, and so on) where the report has it.',", "description: 'Each selected day, with the matching comparison day (first with first, and so on) where the daily rows have it.',");
rep("description: 'Actions per returning user divided by actions per new user, over the 30 days.',", "description: 'Actions per returning user divided by actions per new user, over the picked days.',");
rep("const hasCmp = !!W && (W.prev_kind === 'report' || W.prev_kind === 'window');", "const hasCmp = !!W && W.prev_kind === 'window';");

// presets: also mark on for the 90-day button when the range is all days
rep(`    if (w.prev_kind === 'report') el.replaceChildren('Showing ', b(sel), ', compared with ', b(range(w.prev_from, w.prev_to)), ' using the report’s period totals.');
    else if (w.prev_kind === 'window')`, `    if (w.prev_kind === 'window')`);
rep(` fall outside the report’s daily data, so there is no comparison. Pick All 30 days, or a range that starts later.');`, ` fall outside the data, so there is no comparison.');`);

// ---------------------------------------------------------------- KPI cards calc
s = s.replace(/dash\.calc\('kpis', \{[\s\S]*?\n\}\);\n/, () => `dash.calc('kpis', {
  inputs: ['period', 'window', 'daily', 'totals', 'sources'],
  title: 'KPI cards',
  description: 'All sources: totals for the picked days with unique returning users, compared with the days before, plus the same count for all users and the returning share. One source / medium picked: that source for the picked days.',
  fn: (period, win, daily, totals, sources) => {
    const p = dash.params();
    const w = win && win[0];
    if (!w || !period.length) return [];
    const n = w.days;
    const P = {}; period.forEach((r) => { P[r.metric] = r; });
    const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
    const chg = (c, q) => (c != null && q ? Math.round((c / q - 1) * 1000) / 10 : null);
    const pd = (k, v) => (v == null ? null : (k === 'revenue' ? Math.round(v / n) : r1(v / n)));
    const counts = ['sessions', 'product_views', 'add_to_cart', 'begin_checkout', 'purchases', 'revenue'];
    const out = [];
    const s = p.src ? sources.find((x) => x.source_medium === p.src) : null;
    if (s) {
      const cp = s.change_pct == null ? null : Number(s.change_pct);
      out.push({ metric: 'returning_users', current: Number(s.returning_users), previous: cp == null ? null : Math.round(s.returning_users / (1 + cp / 100)), change_pct: cp, total: Number(s.returning_users), per_day: null, basis: 'source' });
      counts.forEach((k) => out.push({ metric: k, current: Number(s[k]), previous: null, change_pct: null, total: Number(s[k]), per_day: pd(k, Number(s[k])), basis: 'source' }));
      out.push({ metric: 'aov', current: s.purchases ? Math.round(s.revenue / s.purchases) : null, previous: null, change_pct: null, basis: 'source' });
      return out;
    }
    const ru = P.returning_users;
    out.push({ metric: 'returning_users', current: ru.current, previous: ru.previous, change_pct: ru.change_pct, total: null, per_day: r1(ru.current / n), basis: 'total' });
    counts.forEach((k) => {
      const r = P[k];
      out.push({ metric: k, current: r.current, previous: r.previous, change_pct: r.change_pct, total: r.current, per_day: pd(k, r.current), basis: 'total' });
    });
    out.push({ metric: 'aov', current: P.aov.current, previous: P.aov.previous, change_pct: P.aov.change_pct, basis: 'total' });
    const T = {}; totals.forEach((r) => { T[r.metric] = r; });
    const cmpOn = w.prev_kind === 'window';
    const share = (a, b) => (a == null || !b ? null : Math.round(a / b * 1000) / 10);
    [['users', 'returning_users']].concat(counts.map((k) => [k, k])).forEach(([k, rk]) => {
      const all = T['all_' + k], ret = T[rk];
      if (!all || !ret) return;
      const ac = all.current, ap = cmpOn ? all.previous : null;
      const sc = share(ret.current, ac), sp = cmpOn ? share(ret.previous, all.previous) : null;
      out.push({ metric: 'all_' + k, current: ac, previous: ap, change_pct: chg(ac, ap), basis: 'total' });
      out.push({ metric: k === 'users' ? 'returning_share' : 'share_' + k, current: sc, previous: sp, change_pct: chg(sc, sp), basis: 'total' });
    });
    return out;
  }
});
`);
rep(`    if (m === 'returning_share') return L.pct(v);
    if (m === 'all_users') return L.n0(v);`, `    if (m === 'returning_share' || m.indexOf('share_') === 0) return L.pct(v);
    if (m === 'all_revenue') return L.inr(v);
    if (m.indexOf('all_') === 0) return L.n0(v);`);
rep(`      if (r.per_day != null) el.replaceChildren('30-day total · ≈ ', b('per_day', L.fmtK(m, r.per_day, 'per day')), ' per day');
      else el.textContent = '30-day users from ' + src;`, `      if (r.per_day != null) el.replaceChildren(dd + ' total · ≈ ', b('per_day', L.fmtK(m, r.per_day, 'per day')), ' per day');
      else el.textContent = dd + ' users from ' + src;`);
rep(`      if (r.basis === 'total') el.replaceChildren('Unique in 30 days · ≈ ', b('per_day', L.n1(r.per_day)), ' per day');`, `      if (r.basis === 'total') el.replaceChildren('Unique in ' + dd + ' · ≈ ', b('per_day', L.n1(r.per_day)), ' a day');`);
rep(`    if (r.basis === 'total') el.replaceChildren('30-day total · ≈ ', b('per_day', L.fmtK(m, r.per_day, 'per day')), ' per day');`, `    if (r.basis === 'total') el.replaceChildren(dd + ' total · ≈ ', b('per_day', L.fmtK(m, r.per_day, 'per day')), ' per day');`);
rep(`    const src = dash.params().src;
    const b = (field, txt) =>`, `    const src = dash.params().src;
    const dd = n + (n === 1 ? ' day' : ' days');
    const b = (field, txt) =>`);
rep(`    if (src) el.textContent = src + ', 10 Nov – 9 Dec totals. The report has no daily split by source, so the date range does not apply here, and only returning users have a comparison.';
    else if (W.full) el.textContent = 'All sources, ' + range + '. Big numbers are 30-day totals; the line under each gives the per-day average.';`,
`    if (src) el.textContent = src + ', ' + range + '. Only returning users have a comparison for a single source.';
    else if (W.full) el.textContent = 'All sources, ' + range + ' (' + W.days + (W.days === 1 ? ' day' : ' days') + '). Big numbers are totals, with unique returning users across the range; the line under each gives the per-day average, and the box shows the same number for all users.';`);
rep("description: 'Spend divided by clicks, and spend divided by Zoho deals, for each campaign with spend in the report.',", "description: 'Spend divided by clicks, and spend divided by Zoho deals, for each campaign with spend in the picked days.',");

// ---------------------------------------------------------------- platform table with Last 7 days columns
s = s.replace(/  L\.open = L\.open \|\| \{\};\n  dash\.draw\('plattable', \(el\) => \{[\s\S]*?\n  \}\);\n\}\)\(\);\n<\/script>/, () => `  L.open = L.open || {};
  L.l7 = L.l7 || {};
  const cpcOf = (r) => (r && r.spend && r.clicks ? Math.round(r.spend / r.clicks * 100) / 100 : null);
  const cpdOf = (r) => (r && r.spend && r.deals ? Math.round(r.spend / r.deals) : null);
  const dCls = (v) => (v == null ? 'lr-zero' : v >= 0 ? 'lr-pos' : 'lr-neg');
  const roasCls = (v) => (v == null ? null : v >= 1 ? 'lr-pos' : v === 0 ? 'lr-neg' : null);
  L.PCOLS = [
    ['spend', 'Spend', (r) => (r.spend == null ? '—' : L.inr(r.spend))],
    ['clicks', 'Clicks', (r) => (r.clicks == null ? '—' : L.n0(r.clicks))],
    ['cpc', 'CPC', (r) => { const v = r.cpc != null ? r.cpc : cpcOf(r); return v == null ? '—' : '₹' + Number(v).toFixed(2); }],
    ['ctr_pct', 'CTR', (r) => (r.ctr_pct == null ? '—' : L.pct(r.ctr_pct, 2))],
    ['returning_users', 'Ret. users', (r) => L.n0(r.returning_users)],
    ['users_change_pct', 'Users Δ', (r) => L.signed(r.users_change_pct), (r) => dCls(r.users_change_pct)],
    ['sessions', 'Sessions', (r) => L.n0(r.sessions)],
    ['add_to_cart', 'ATC', (r) => L.n0(r.add_to_cart)],
    ['begin_checkout', 'Checkout', (r) => L.n0(r.begin_checkout)],
    ['deals', 'Deals', (r) => L.n0(r.deals)],
    ['cost_per_deal', 'Spend / deal', (r) => { const v = r.cost_per_deal != null ? r.cost_per_deal : cpdOf(r); return v == null ? '—' : L.inr(v); }],
    ['purchases', 'Purch.', (r) => L.n0(r.purchases)],
    ['revenue', 'Revenue', (r) => L.inr(r.revenue)],
    ['roas', 'ROAS', (r) => (r.roas == null ? '—' : L.x(r.roas)), (r) => roasCls(r.roas)],
  ];
  const l7win = () => { const w = dash.data('rwin'); return w.status === 'ok' && w.data[0] ? w.data[0] : null; };
  const l7label = () => { const w = l7win(); return w ? L.dShort(L.parse(w.l7_from)) + ' – ' + L.dShort(L.parse(w.l7_to)) : ''; };
  const anyL7 = () => L.PCOLS.some((c) => L.l7[c[0]]);
  const allL7 = () => L.PCOLS.every((c) => L.l7[c[0]]);
  const redrawPT = () => { dash.draw('plathead'); dash.draw('plattable'); dash.draw('l7bar'); };
  dash.draw('l7bar', (el) => {
    el.replaceChildren();
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'lr-csv' + (allL7() ? ' is-on' : '');
    btn.textContent = allL7() ? 'Hide last 7 days' : 'Show last 7 days';
    btn.setAttribute('aria-pressed', allL7() ? 'true' : 'false');
    btn.onclick = () => { const on = !allL7(); L.PCOLS.forEach((c) => { L.l7[c[0]] = on; }); redrawPT(); };
    const note = document.createElement('span');
    const w = l7win();
    note.textContent = w ? 'Last 7 days of the range: ' + l7label() + (w.l7_days < 7 ? ' (the range is only ' + w.l7_days + (w.l7_days === 1 ? ' day' : ' days') + ')' : '') + '. Users Δ in those columns compares with the 7 days before.' : '';
    el.append(btn, note);
  });
  dash.draw('plathead', (tr) => {
    tr.replaceChildren();
    const th = (text, cls) => { const e = document.createElement('th'); e.className = cls || 'lr-th'; if (text != null) e.textContent = text; tr.appendChild(e); return e; };
    th('Platform / campaign', 'lr-l lr-th'); th('Campaigns');
    L.PCOLS.forEach(([k, label]) => {
      const e = th(null); const wrap = document.createElement('span'); wrap.className = 'lr-th-in';
      const b = document.createElement('button'); b.type = 'button'; b.className = 'lr-l7btn' + (L.l7[k] ? ' is-on' : '');
      b.textContent = L.l7[k] ? '−7D' : '7D'; b.title = (L.l7[k] ? 'Hide' : 'Show') + ' ' + label + ' for the last 7 days'; b.setAttribute('aria-pressed', L.l7[k] ? 'true' : 'false');
      b.onclick = () => { L.l7[k] = !L.l7[k]; redrawPT(); };
      wrap.append(label, b); e.appendChild(wrap);
      if (L.l7[k]) { const h = th(null, 'lr-th lr-l7h'); h.append(label + ' · last 7 days'); const sm = document.createElement('small'); sm.textContent = l7label(); h.appendChild(sm); }
    });
  });
  dash.draw('plattable', (el) => {
    const p = dash.data('platforms'), x = dash.data('platx'), c = dash.data('campaigns');
    const p7 = dash.data('platforms7'), c7 = dash.data('campaigns7');
    el.replaceChildren();
    const nL7 = L.PCOLS.filter((col) => L.l7[col[0]]).length;
    const COLS = 2 + L.PCOLS.length + nL7;
    const msg = (text) => { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = COLS; td.className = 'lr-l'; td.textContent = text; tr.appendChild(td); el.appendChild(tr); };
    if (p.status !== 'ok') { msg(p.status === 'error' ? 'Platform rows could not load: ' + (p.message || '') : 'Loading…'); return; }
    if (!p.data.length) { msg('No paid platform data for these days.'); return; }
    const X = {}; if (x.status === 'ok') x.data.forEach((r) => { X[r.platform] = r; });
    const P7 = {}; if (p7.status === 'ok') p7.data.forEach((r) => { P7[r.platform] = r; });
    const C7 = {}; if (c7.status === 'ok') c7.data.forEach((r) => { C7[r.platform + '|' + r.campaign] = r; });
    const td = (text, cls) => { const e = document.createElement('td'); if (cls) e.className = cls; e.textContent = text; return e; };
    const metrics = (tr, r, r7) => {
      L.PCOLS.forEach(([k, , fmt, clsFn]) => {
        tr.appendChild(td(fmt(r), clsFn ? clsFn(r) : null));
        if (L.l7[k]) {
          const v = r7 ? fmt(r7) : '—';
          tr.appendChild(td(v, 'lr-l7' + (r7 && clsFn && clsFn(r7) ? ' ' + clsFn(r7) : '')));
        }
      });
    };
    const plats = [...p.data].sort((a, b) => (b.spend || 0) - (a.spend || 0));
    plats.forEach((r) => {
      const name = r.platform, open = !!L.open[name];
      const tr = document.createElement('tr'); tr.className = 'lr-prow' + (open ? ' is-open' : '');
      const first = document.createElement('td'); first.className = 'lr-l lr-pcell';
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'lr-expand'; btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      const caret = document.createElement('span'); caret.className = 'lr-caret'; caret.textContent = '›';
      const sw = document.createElement('i'); sw.className = 'lr-psw'; sw.style.background = L.platColor[name] || 'var(--lr-muted)';
      btn.append(caret, sw, name);
      btn.onclick = () => { L.open[name] = !L.open[name]; dash.draw('plattable'); };
      first.appendChild(btn); tr.appendChild(first);
      tr.appendChild(td(L.n0(r.campaigns)));
      const ex = X[name] || {};
      metrics(tr, Object.assign({}, r, { cost_per_deal: ex.cost_per_deal }), P7[name] || null);
      el.appendChild(tr);
      if (!open) return;
      const list = c.status === 'ok' ? c.data.filter((k) => k.platform === name).sort((a, b) => (b.returning_users - a.returning_users) || ((b.spend || 0) - (a.spend || 0))) : [];
      list.forEach((k) => {
        const ctr = document.createElement('tr'); ctr.className = 'lr-crow';
        const nm = document.createElement('td'); nm.className = 'lr-l lr-cname'; nm.textContent = k.campaign; nm.title = k.campaign;
        ctr.append(nm, td(''));
        metrics(ctr, k, C7[name + '|' + k.campaign] || null);
        el.appendChild(ctr);
      });
    });
    const t = X.Total;
    if (t) {
      const tr = document.createElement('tr'); tr.className = 'lr-trow';
      tr.append(td('All four platforms', 'lr-l'), td(L.n0(t.campaigns)));
      let t7 = null;
      if (p7.status === 'ok' && p7.data.length) {
        const sum = (k) => p7.data.reduce((a, b) => a + Number(b[k] || 0), 0);
        t7 = { spend: sum('spend'), clicks: sum('clicks'), returning_users: sum('returning_users'), sessions: sum('sessions'), add_to_cart: sum('add_to_cart'), begin_checkout: sum('begin_checkout'), deals: sum('deals'), purchases: sum('purchases'), revenue: sum('revenue'), users_change_pct: null, ctr_pct: null };
        t7.roas = t7.spend ? Math.round(t7.revenue / t7.spend * 100) / 100 : null;
      }
      metrics(tr, Object.assign({}, t, { users_change_pct: null, ctr_pct: null }), t7);
      el.appendChild(tr);
    }
  });
})();
</script>`);

// ---------------------------------------------------------------- shared helpers: range label, data-through, yesterday chip
rep(`  L.css = (el, name) => getComputedStyle(el).getPropertyValue(name).trim();`, `  L.css = (el, name) => getComputedStyle(el).getPropertyValue(name).trim();
  L.rwin = () => { const w = dash.data('rwin'); return w.status === 'ok' && w.data[0] ? w.data[0] : null; };
  L.rangeTxt = () => { const w = L.rwin(); return w ? L.dShort(L.parse(w.from)) + ' to ' + L.dShort(L.parse(w.to)) : '…'; };
  L.rangeSlug = () => { const w = L.rwin(); return w ? w.from + '_to_' + w.to : 'range'; };
  dash.draw('rlabel', (el) => { el.textContent = L.rangeTxt(); });
  dash.draw('datathru', (el) => { const d = dash.data('daily'); el.textContent = d.status === 'ok' && d.data.length ? 'data to ' + L.dShort(L.parse(d.data[d.data.length - 1].date)) + ' ' + d.data[d.data.length - 1].date.slice(0, 4) : d.status === 'error' ? 'data could not load' : 'loading…'; });
  dash.draw('ydaychip', (el) => { const d = dash.data('daily'); el.textContent = d.status === 'ok' && d.data.length ? 'Yesterday (' + L.dShort(L.parse(d.data[d.data.length - 1].date)) + ')' : 'Yesterday'; });`);

// ---------------------------------------------------------------- bubble chart: ticks and label for live data
rep(`const xt = [5000, 10000, 20000, 50000, 100000].filter`, `const xt = [100, 1000, 5000, 10000, 50000, 100000, 500000, 1000000].filter`);
rep(`const yt = [50, 100, 500, 1000, 5000, 10000].filter`, `const yt = [1, 10, 50, 100, 500, 1000, 5000, 10000, 50000].filter`);
rep(`    const rows = c.data.filter((r) => r.spend > 0 && r.returning_users > 0);
    const W = Math.max(260`, `    const rows = c.data.filter((r) => r.spend > 0 && r.returning_users > 0);
    if (!rows.length) { el.textContent = 'No campaign has both spend and returning users in these days.'; return; }
    const W = Math.max(260`);
rep(`.text('Brand search · ' + L.x(best.roas) + ' ROAS');`, `.text((best.campaign.length > 28 ? best.campaign.slice(0, 27) + '…' : best.campaign) + ' · ' + L.x(best.roas) + ' ROAS');`);

// ---------------------------------------------------------------- day comparison
rep("description: 'The picked day (yesterday by default) against a chosen day, the same weekday a week earlier, the average of the 7 days before, and the average of all days in the report. Share changes are in points; others in %.',",
  "description: 'The picked day (yesterday by default) against a chosen day, the same weekday a week earlier, the average of the 7 days before, and the average of the picked date range. Share changes are in points; others in %.',");
rep(`    const lw = yi - 7 >= 0 ? dates[yi - 7] : null;`, `    const lw = yi - 7 >= 0 ? dates[yi - 7] : null;
    const pp = dash.params();
    const inRange = rows.filter((r) => (!pp.from || r.date >= pp.from) && (!pp.to || r.date <= pp.to));
    const rangeRows = inRange.length ? inRange : rows;`);
rep(`aa = r1(avg(rows, k));`, `aa = r1(avg(rangeRows, k));`);
rep(`p7_days: prior.length,`, `p7_days: prior.length, rng_from: rangeRows[0].date, rng_to: rangeRows[rangeRows.length - 1].date, rng_days: rangeRows.length,`);
rep(`th('Same day last week', r && r.lw_day ? label(r.lw_day) : 'not in report');`, `th('Same day last week', r && r.lw_day ? label(r.lw_day) : 'no data');`);
rep(`' days)' : 'none in report');`, `' days)' : 'no data');`);
rep(`    th('30-day avg', '10 Nov – 9 Dec'); th('Change', 'vs 30-day avg');`, `    th('Range avg', r ? ds(r.rng_from) + ' – ' + ds(r.rng_to) + ' (' + r.rng_days + ' days)' : '—'); th('Change', 'vs range avg');`);

// ---------------------------------------------------------------- CSV
rep(`      const head = ['Level', 'Platform', 'Campaign', 'Campaigns', 'Spend (INR)', 'Clicks', 'CPC (INR)', 'CTR %', 'Returning users', 'Users change % vs prev', 'Sessions', 'Add to cart', 'Checkout', 'Zoho deals', 'Spend per deal (INR)', 'Purchases', 'Revenue (INR)', 'ROAS'];
      const line = (lvl, plat, camp, r, cpc, cpd) => [lvl, plat, camp, lvl === 'Campaign' ? null : r.campaigns, r.spend, r.clicks, cpc, r.ctr_pct, r.returning_users, r.users_change_pct, r.sessions, r.add_to_cart, r.begin_checkout, r.deals, cpd, r.purchases, r.revenue, r.roas];
      const rows = [];
      [...ok('platforms')].sort((a, b) => b.spend - a.spend).forEach((p) => {
        rows.push(line('Platform', p.platform, '', p, p.cpc, (X[p.platform] || {}).cost_per_deal));
        camps.filter((c) => c.platform === p.platform).sort((a, b) => b.returning_users - a.returning_users)
          .forEach((c) => { const cx = CX[c.campaign] || {}; rows.push(line('Campaign', p.platform, c.campaign, c, cx.cpc, cx.cost_per_deal)); });
      });
      const t = X.Total;
      if (t) rows.push(line('Total', 'All four platforms', '', Object.assign({}, t, { users_change_pct: null, ctr_pct: null }), t.cpc, t.cost_per_deal));
      return ['platform-performance_10Nov-9Dec', head, rows];`,
`      const w = L.rwin() || {};
      const P7 = byKey(ok('platforms7'), 'platform'), C7 = {};
      ok('campaigns7').forEach((r) => { C7[r.platform + '|' + r.campaign] = r; });
      const l7 = ['Spend', 'Clicks', 'CPC (INR)', 'CTR %', 'Returning users', 'Users change %', 'Sessions', 'Add to cart', 'Checkout', 'Zoho deals', 'Spend per deal (INR)', 'Purchases', 'Revenue (INR)', 'ROAS'].map((h) => 'Last 7 days ' + h);
      const head = ['Level', 'Platform', 'Campaign', 'Campaigns', 'Spend (INR)', 'Clicks', 'CPC (INR)', 'CTR %', 'Returning users', 'Users change % vs prev', 'Sessions', 'Add to cart', 'Checkout', 'Zoho deals', 'Spend per deal (INR)', 'Purchases', 'Revenue (INR)', 'ROAS'].concat(['Last 7 days from', 'Last 7 days to'], l7);
      const c7 = (r) => (r ? [r.spend, r.clicks, r.spend && r.clicks ? Math.round(r.spend / r.clicks * 100) / 100 : null, r.ctr_pct, r.returning_users, r.users_change_pct, r.sessions, r.add_to_cart, r.begin_checkout, r.deals, r.spend && r.deals ? Math.round(r.spend / r.deals) : null, r.purchases, r.revenue, r.roas] : l7.map(() => null));
      const line = (lvl, plat, camp, r, cpc, cpd, r7) => [lvl, plat, camp, lvl === 'Campaign' ? null : r.campaigns, r.spend, r.clicks, cpc, r.ctr_pct, r.returning_users, r.users_change_pct, r.sessions, r.add_to_cart, r.begin_checkout, r.deals, cpd, r.purchases, r.revenue, r.roas, w.l7_from, w.l7_to].concat(c7(r7));
      const rows = [];
      [...ok('platforms')].sort((a, b) => (b.spend || 0) - (a.spend || 0)).forEach((p) => {
        rows.push(line('Platform', p.platform, '', p, p.cpc, (X[p.platform] || {}).cost_per_deal, P7[p.platform]));
        camps.filter((c) => c.platform === p.platform).sort((a, b) => b.returning_users - a.returning_users)
          .forEach((c) => { const cx = CX[c.campaign] || {}; rows.push(line('Campaign', p.platform, c.campaign, c, cx.cpc, cx.cost_per_deal, C7[p.platform + '|' + c.campaign])); });
      });
      const t = X.Total;
      if (t) rows.push(line('Total', 'All four platforms', '', Object.assign({}, t, { users_change_pct: null, ctr_pct: null }), t.cpc, t.cost_per_deal, null));
      return ['platform-performance_' + L.rangeSlug(), head, rows];`);
rep(`'30-day avg (10 Nov - 9 Dec)', 'Change vs 30-day avg'`, `'Range avg from', 'Range avg to', 'Range avg', 'Change vs range avg'`);
rep(`r.avg7, r.avg7_change, r.avg_all, r.all_change,`, `r.avg7, r.avg7_change, r.rng_from, r.rng_to, r.avg_all, r.all_change,`);
rep(`return ['traffic-sources_' + (grp === 'all' ? 'All' : grp) + '_10Nov-9Dec', head, rows];`, `return ['traffic-sources_' + (grp === 'all' ? 'All' : grp) + '_' + L.rangeSlug(), head, rows];`);
rep(`return ['top-landing-pages_10Nov-9Dec', head, rows];`, `return ['top-landing-pages_' + L.rangeSlug(), head, rows];`);
rep(`platforms: ['platforms', 'campaigns', 'platx', 'campx'],`, `platforms: ['platforms', 'campaigns', 'platx', 'campx', 'platforms7', 'campaigns7'],`);

fs.writeFileSync(file, s);
console.log('patched', file, s.length);
