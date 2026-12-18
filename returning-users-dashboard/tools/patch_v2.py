# One-off: adds Yesterday preset, (i) info popovers, and the day-comparison table to page.html.
import html, os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
h = open('page.html', encoding='utf-8').read()


def rep(old, new):
    global h
    n = h.count(old)
    if n != 1:
        raise SystemExit(f'expected 1 got {n}: {old[:90]!r}')
    h = h.replace(old, new)


def info(en, hi, left=False):
    return ('<span class="lr-i' + (' lr-i--left' if left else '') + '"><button type="button" class="lr-ibtn" aria-label="What does this mean?">i</button>'
            '<span class="lr-ipop" role="tooltip"><span class="lr-ien">' + html.escape(en) + '</span><span class="lr-ihi">' + html.escape(hi) + '</span></span></span>')


KPI = {
    'Returning users': ('Users GA4 has seen before on the same browser or device. They are not repeat buyers. For the full 30 days this is unique users; for a shorter range it is the average per day. All users is an estimate: returning users divided by the returning share.',
                        'Wo users jinhe GA4 ne pehle isi browser ya device par dekha hai. Ye repeat buyer nahi hain. Poore 30 din me unique users, chhoti range me per-day average. All users ek andaza hai: returning users ÷ returning share.'),
    'Returning sessions': ('Visits started by returning users. One user can make several sessions.', 'Returning users ki visits. Ek user kai sessions bana sakta hai.'),
    'Product views': ('How many times returning users opened a product page (GA4 view_item event).', 'Returning users ne kitni baar product page khola (GA4 ka view_item event).'),
    'Add to cart': ('How many times a product was added to the cart. Since 1 Oct 2026 a phone-number step after add to cart lowers the tracked count.', 'Kitni baar product cart me daala gaya. 1 Oct 2026 se add to cart ke baad phone-number step hai, isliye count kam track hota hai.'),
    'Begin checkout': ('How many times a returning user started checkout.', 'Returning users ne kitni baar checkout shuru kiya.'),
    'Purchases': ('Orders GA4 recorded from returning users. GA4 under-counts orders, so check Shopify or the CRM before quoting it.', 'GA4 me record hue returning users ke orders. GA4 orders kam count karta hai, isliye asli number Shopify ya CRM se milayein.'),
    'Revenue': ('Value of those GA4 orders in rupees. Like purchases, it can be lower than Shopify.', 'Un GA4 orders ki value rupees me. Purchases ki tarah ye bhi Shopify se kam ho sakti hai.'),
    'Average order value': ('Revenue divided by purchases: the average value of one order.', 'Revenue ÷ purchases, yaani ek order ki average value.'),
}
for label, (en, hi) in KPI.items():
    if label in ('Purchases', 'Revenue'):
        old = f'<h3 class="lr-kpi-label">{label} <span class="lr-kpi-unit">GA4 tracked</span></h3>'
        new = f'<h3 class="lr-kpi-label"><span>{label} <span class="lr-kpi-unit">GA4 tracked</span></span>{info(en, hi)}</h3>'
    else:
        old = f'<h3 class="lr-kpi-label">{label}</h3>'
        new = f'<h3 class="lr-kpi-label"><span>{label}</span>{info(en, hi)}</h3>'
    rep(old, new)

HEAD = [
    ('<h2 class="lr-h2">Returning-user KPIs for the selected days</h2>',
     'Totals for the full 30 days, or per-day averages for a shorter range, each compared with the period before. Coloured tint: pink means lower than before, green means higher.',
     'Poore 30 din me total, chhoti range me per-day average, pichhle period se compare karke. Pink card = pehle se kam, green card = pehle se zyada.'),
    ('<h2 class="lr-h2">Day by day, with purchase days marked</h2>',
     'One point per day for the metric you pick. The dashed line is the comparison days, matched day for day. A gold diamond marks a day with a purchase; bigger means more revenue.',
     'Chuni hui metric ka roz ka ek point. Dotted line comparison ke din hain, din-ba-din milaye gaye. Gold diamond us din ko dikhata hai jab purchase hui; bada diamond = zyada revenue.'),
    ('<h2 class="lr-h2">From product view to purchase</h2>',
     'Product view, add to cart, checkout, purchase. The % under each step is the share that moved on from the step before. The shape uses a log scale so the small last steps stay visible.',
     'Product view se add to cart, checkout aur purchase tak. Har step ke neeche ka % batata hai pichhle step se kitne aage badhe. Shape log scale par hai taaki chhote steps bhi dikhen.'),
    ('<h3 class="lr-h2" style="font-size:20px;margin-bottom:4px">How much more a returning user does</h3>',
     'Actions per returning user divided by actions per new user over the 30 days. 7× means a returning user adds to cart seven times as often as a new user.',
     '30 din me ek returning user ke actions ÷ ek naye user ke actions. 7× matlab returning user naye user se saat guna zyada add to cart karta hai.'),
    ('<h2 class="lr-h2">Platform performance</h2>',
     'One row per ad platform; click a row to open its campaigns. Spend, clicks, CPC (spend ÷ clicks) and CTR are for the whole campaign. Users, sessions, add to cart, checkout, purchases and revenue are returning users only. ROAS is returning revenue ÷ spend. Spend / deal is spend ÷ Zoho deals.',
     'Har ad platform ki ek row; row par click karke uske campaigns kholein. Spend, clicks, CPC (spend ÷ clicks) aur CTR poore campaign ke hain. Users, sessions, add to cart, checkout, purchases aur revenue sirf returning users ke. ROAS = returning revenue ÷ spend. Spend / deal = spend ÷ Zoho deals.'),
    ('<h3 class="lr-h2" style="font-size:19px">Share of spend vs share of results</h3>',
     'Each bar adds up to 100% and shows each platform’s share of spend, returning users, Zoho deals and returning revenue.',
     'Har bar 100% hai aur dikhata hai spend, returning users, Zoho deals aur returning revenue me har platform ka hissa kitna hai.'),
    ('<h3 class="lr-h2" style="font-size:19px">Spend against returning users</h3>',
     'Each dot is a campaign. Further right means more spend, higher means more returning users, bigger means more Zoho deals. Point at a dot for its numbers.',
     'Har dot ek campaign hai. Right me = zyada spend, upar = zyada returning users, bada dot = zyada Zoho deals. Numbers ke liye dot par mouse le jaayein.'),
    ('<h2 class="lr-h2">Where returning users come from, and who adds to cart</h2>',
     'Source / medium is where a session came from, for example google / cpc is Google Ads. ATC / 1k sess. is add to carts per 1,000 sessions. Rev / user is revenue ÷ returning users. Δ vs prev compares returning users with 11 Oct to 9 Nov.',
     'Source / medium batata hai session kahan se aaya, jaise google / cpc = Google Ads. ATC / 1k sess. = har 1,000 sessions par add to cart. Rev / user = revenue ÷ returning users. Δ vs prev returning users ko 11 Oct se 9 Nov se compare karta hai.'),
    ('<h2 class="lr-h2">Top 25 pages where returning sessions start</h2>',
     'The first page of a returning session. Eng. rate is the share of sessions that were engaged: 10 seconds or more, two or more pages, or a conversion. Red means under 60%.',
     'Returning session jis page se shuru hua. Eng. rate = kitne sessions engaged the: 10 second ya zyada, 2 ya zyada pages, ya conversion. Laal = 60% se kam.'),
]
for old, en, hi in HEAD:
    rep(old, old.replace('</h2>', info(en, hi, True) + '</h2>').replace('</h3>', info(en, hi, True) + '</h3>'))

rep('<span class="lr-flabel" style="width:auto">Compare</span>',
    '<span class="lr-flabel" style="width:auto">Compare' + info(
        'Previous period means the same number of days just before your range. For all 30 days it is 11 Oct to 9 Nov from the report totals. The report has daily rows only from 10 Nov, so a short range near the start may have no comparison.',
        'Previous period = aapki range se theek pehle utne hi din. Poore 30 din ke liye ye report ke totals se 11 Oct se 9 Nov hai. Report me daily data 10 Nov se hi hai, isliye shuru ki chhoti range ka comparison nahi milega.', True) + '</span>')
rep('<label class="lr-srcpick" for="lr-src"><span>Session source / medium</span>',
    '<label class="lr-srcpick" for="lr-src"><span>Session source / medium' + info(
        'Pick one source to see its 30-day totals in the cards. The report has no daily split by source, so the date range does not apply, and only returning users have a comparison.',
        'Ek source chunein to cards me uske 30 din ke total dikhenge. Report me source ka daily data nahi hai, isliye date range lagu nahi hoti aur sirf returning users ka comparison milta hai.') + '</span>')

# Yesterday preset
rep('<button type="button" class="lr-hchip" data-preset="30">All 30 days</button>',
    '<button type="button" class="lr-hchip" data-preset="1">Yesterday (9 Dec)</button>\n          <button type="button" class="lr-hchip" data-preset="30">All 30 days</button>')

# Day comparison card, placed right under the platform table note
cmp_card = '''
      <div class="lr-card" id="day-compare" data-embeddable>
        <div class="lr-sec-head">
          <div>
            <h3 class="lr-h2" style="font-size:20px">Yesterday vs other days''' + info(
    'Compares one day (yesterday by default) with a day you pick, the same weekday a week earlier, the average of the 7 days before, and the 30-day average. It covers all traffic: the report has no daily split by platform or campaign.',
    'Ek din (default me kal) ko aapke chune din, pichhle hafte ke usi din, usse pehle ke 7 din ke average aur 30 din ke average se compare karta hai. Ye poori traffic ka hai: report me platform ya campaign ka daily data nahi hai.', True) + '''</h3>
            <p class="lr-sub">All traffic, from the daily returning-user rows. Green means the day was higher, pink means lower.</p>
          </div>
          <div class="lr-group">
            <label class="lr-srcpick" for="lr-yday"><span>Day</span><select class="dash-select lr-select lr-select--sm" id="lr-yday" data-draw="ydaysel" data-source="daily" aria-label="Day to look at"></select></label>
            <label class="lr-srcpick" for="lr-cday"><span>Compare with</span><select class="dash-select lr-select lr-select--sm" id="lr-cday" data-draw="cdaysel" data-source="daily" aria-label="Day to compare with"></select></label>
          </div>
        </div>
        <div class="lr-tablewrap lr-ctablewrap">
          <table class="lr-table lr-ctable">
            <thead><tr data-draw="ycmphead" data-source="ycmp"></tr></thead>
            <tbody data-draw="ycmp" data-source="ycmp"></tbody>
          </table>
        </div>
        <p class="lr-note" style="margin:10px 0 0">9 Dec was still in progress when the report ran, so it reads low against full days.</p>
      </div>'''
anchor = 'and Meta catalog and video campaigns without spend in the report show a dash.</p>'
rep(anchor, anchor + cmp_card)

css = '''.lr-i { position: relative; display: inline-flex; vertical-align: middle; margin-left: 6px; text-transform: none; letter-spacing: 0; }
.lr-ibtn { appearance: none; width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--lr-muted); background: var(--lr-paper); color: var(--lr-muted); font: italic 600 12px/1 Georgia, 'Times New Roman', serif; cursor: pointer; display: inline-grid; place-items: center; padding: 0; flex: none; }
.lr-ibtn:hover, .lr-i.is-open .lr-ibtn { background: var(--lr-brown); color: #FFFFFF; border-color: var(--lr-brown); }
.lr-ibtn:focus-visible { outline: 2px solid var(--lr-accent); outline-offset: 2px; }
.lr-ipop { display: none; position: absolute; top: calc(100% + 8px); right: -8px; z-index: 40; width: 310px; max-width: calc(100vw - 32px); background: var(--lr-paper); color: var(--lr-ink); border: 1px solid var(--lr-line); border-radius: 12px; box-shadow: 0 12px 32px rgba(60,25,25,.18); padding: 12px 14px; font: 400 13px/1.5 var(--lr-sans); text-align: left; white-space: normal; }
.lr-i--left .lr-ipop { left: -8px; right: auto; }
.lr-i.is-open .lr-ipop { display: grid; gap: 8px; }
@media (hover: hover) { .lr-i:hover .lr-ipop { display: grid; gap: 8px; } }
.lr-ien::before, .lr-ihi::before { display: block; font-size: 10.5px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--lr-accent); margin-bottom: 2px; }
.lr-ien::before { content: "English"; }
.lr-ihi::before { content: "Hinglish"; }
.lr-ihi { padding-top: 8px; border-top: 1px dashed var(--lr-line); }
.lr-kpi-label > span:first-child { min-width: 0; }
.lr-select { padding: 0 10px; }
.lr-select--sm { min-width: 190px; }
.lr-ctablewrap { max-height: none; }
.lr-ctable td.lr-metric { font-weight: 600; }
.lr-ctable th { padding: 10px 10px; }
.lr-ctable th small { display: block; font-weight: 400; color: var(--lr-muted); }
.lr-ctable td.lr-day { font-weight: 600; background: color-mix(in srgb, var(--lr-blush) 55%, var(--lr-paper)); }
.lr-ctable td.lr-dpos { color: var(--lr-good); background: color-mix(in srgb, var(--lr-good-bg) 60%, transparent); }
.lr-ctable td.lr-dneg { color: var(--lr-bad); background: color-mix(in srgb, var(--lr-bad-bg) 60%, transparent); }
'''
rep('/* Sections */', css + '/* Sections */')

js = r'''
<script>
/* Day comparison and info popovers */
dash.calc('ycmp', {
  inputs: ['daily'],
  title: 'One day against other days',
  description: 'The picked day (yesterday by default) against a chosen day, the same weekday a week earlier, the average of the 7 days before, and the average of all days in the report. Share changes are in points; others in %.',
  fn: (daily) => {
    const p = dash.params();
    const rows = [...daily].sort((a, b) => (a.date < b.date ? -1 : 1));
    if (rows.length < 2) return [];
    const dates = rows.map((r) => r.date), by = {};
    rows.forEach((r) => { by[r.date] = r; });
    const y = dates.includes(p.yday) ? p.yday : dates[dates.length - 1];
    const yi = dates.indexOf(y);
    const c = dates.includes(p.cday) && p.cday !== y ? p.cday : (yi > 0 ? dates[yi - 1] : dates[1]);
    const lw = yi - 7 >= 0 ? dates[yi - 7] : null;
    const prior = rows.slice(Math.max(0, yi - 7), yi);
    const M = [['returning_users', 'Returning users'], ['sessions', 'Sessions'], ['product_views', 'Product views'], ['add_to_cart', 'Add to cart'], ['begin_checkout', 'Begin checkout'], ['purchases', 'Purchases'], ['revenue', 'Revenue'], ['returning_share_pct', 'Returning share']];
    const avg = (set, k) => (set.length ? set.reduce((s, r) => s + Number(r[k]), 0) / set.length : null);
    const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
    const delta = (a, b, k) => (a == null || b == null ? null : k === 'returning_share_pct' ? Math.round((a - b) * 10) / 10 : (b ? Math.round((a / b - 1) * 1000) / 10 : null));
    return M.map(([k, label]) => {
      const yv = Number(by[y][k]), cv = Number(by[c][k]), lv = lw ? Number(by[lw][k]) : null, a7 = r1(avg(prior, k)), aa = r1(avg(rows, k));
      return { metric: k, label, day: y, day_value: yv, cmp_day: c, cmp_value: cv, cmp_change: delta(yv, cv, k), lw_day: lw, lw_value: lv, lw_change: delta(yv, lv, k),
        p7_from: prior.length ? prior[0].date : null, p7_to: prior.length ? prior[prior.length - 1].date : null, p7_days: prior.length,
        avg7: a7, avg7_change: delta(yv, a7, k), avg_all: aa, all_change: delta(yv, aa, k), change_unit: k === 'returning_share_pct' ? 'pts' : '%' };
    });
  }
});

(function () {
  const L = window.LR;
  const lastDate = () => { const d = dash.data('daily'); return d.status === 'ok' && d.data.length ? d.data.map((r) => r.date).sort().pop() : null; };
  const label = (iso) => L.dLong(L.parse(iso)) + (iso === lastDate() ? ' · yesterday' : '');
  dash.draw('ydaysel', (sel) => {
    const d = dash.data('daily');
    const dates = d.status === 'ok' ? d.data.map((r) => r.date).sort().reverse() : [];
    sel.replaceChildren(...dates.map((x) => new Option(label(x), x)));
    const c = dash.data('ycmp');
    sel.value = c.status === 'ok' && c.data[0] ? c.data[0].day : (dates[0] || '');
    sel.onchange = () => dash.setParams({ yday: sel.value, cday: '' });
  });
  dash.draw('cdaysel', (sel) => {
    const d = dash.data('daily'), c = dash.data('ycmp');
    const y = c.status === 'ok' && c.data[0] ? c.data[0].day : null;
    const dates = d.status === 'ok' ? d.data.map((r) => r.date).sort().reverse().filter((x) => x !== y) : [];
    sel.replaceChildren(...dates.map((x) => new Option(label(x), x)));
    sel.value = c.status === 'ok' && c.data[0] ? c.data[0].cmp_day : (dates[0] || '');
    sel.onchange = () => dash.setParams({ cday: sel.value });
  });
  const fmtV = (k, v, avg) => {
    if (v == null || isNaN(v)) return '—';
    if (k === 'revenue') return L.inr(v);
    if (k === 'returning_share_pct') return L.pct(v);
    return avg ? L.n1(v) : L.n0(v);
  };
  const fmtD = (v, unit) => (v == null ? '—' : (v > 0 ? '+' : '') + Number(v).toFixed(1) + (unit === 'pts' ? ' pts' : '%'));
  dash.draw('ycmphead', (tr) => {
    const c = dash.data('ycmp');
    tr.replaceChildren();
    const th = (main, sub, left) => { const e = document.createElement('th'); if (left) e.className = 'lr-l'; e.append(main); if (sub) { const s = document.createElement('small'); s.textContent = sub; e.appendChild(s); } tr.appendChild(e); };
    const r = c.status === 'ok' ? c.data[0] : null;
    const ds = (x) => (x ? L.dShort(L.parse(x)) : '—');
    th('Metric', null, true);
    th('Day', r ? label(r.day) : '—');
    th('Compared day', r ? label(r.cmp_day) : '—'); th('Change', 'day vs compared day');
    th('Same day last week', r && r.lw_day ? label(r.lw_day) : 'not in report'); th('Change', 'vs last week');
    th('Avg of days before', r && r.p7_days ? ds(r.p7_from) + ' – ' + ds(r.p7_to) + ' (' + r.p7_days + ' days)' : 'none in report'); th('Change', 'vs that average');
    th('30-day avg', '10 Nov – 9 Dec'); th('Change', 'vs 30-day avg');
  });
  dash.draw('ycmp', (tb) => {
    const c = dash.data('ycmp');
    tb.replaceChildren();
    if (c.status !== 'ok' || !c.data.length) { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 10; td.className = 'lr-l'; td.textContent = c.status === 'error' ? 'This comparison could not load.' : '—'; tr.appendChild(td); tb.appendChild(tr); return; }
    c.data.forEach((r) => {
      const tr = document.createElement('tr');
      const td = (text, field, cls) => { const e = document.createElement('td'); if (cls) e.className = cls; e.textContent = text; if (field && text !== '—') { e.dataset.source = 'ycmp'; e.dataset.field = field; e.dataset.where = 'metric=' + r.metric; } return e; };
      const dcls = (v) => (v == null ? 'lr-zero' : v > 0 ? 'lr-dpos' : v < 0 ? 'lr-dneg' : 'lr-zero');
      tr.append(
        td(r.label, null, 'lr-l lr-metric'),
        td(fmtV(r.metric, r.day_value), 'day_value', 'lr-day'),
        td(fmtV(r.metric, r.cmp_value), 'cmp_value'), td(fmtD(r.cmp_change, r.change_unit), 'cmp_change', dcls(r.cmp_change)),
        td(fmtV(r.metric, r.lw_value), 'lw_value'), td(fmtD(r.lw_change, r.change_unit), 'lw_change', dcls(r.lw_change)),
        td(fmtV(r.metric, r.avg7, true), 'avg7'), td(fmtD(r.avg7_change, r.change_unit), 'avg7_change', dcls(r.avg7_change)),
        td(fmtV(r.metric, r.avg_all, true), 'avg_all'), td(fmtD(r.all_change, r.change_unit), 'all_change', dcls(r.all_change))
      );
      tb.appendChild(tr);
    });
  });

  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest ? ev.target.closest('.lr-ibtn') : null;
    document.querySelectorAll('.lr-i.is-open').forEach((w) => { if (!btn || w !== btn.parentElement) w.classList.remove('is-open'); });
    if (btn) { ev.preventDefault(); ev.stopPropagation(); btn.parentElement.classList.toggle('is-open'); }
  }, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') document.querySelectorAll('.lr-i.is-open').forEach((w) => w.classList.remove('is-open')); });
})();
</script>
'''
last = h.rindex('</script>') + len('</script>')
h = h[:last] + '\n' + js + h[last:]
open('page.html', 'w', encoding='utf-8').write(h)
print('ok', len(h))
