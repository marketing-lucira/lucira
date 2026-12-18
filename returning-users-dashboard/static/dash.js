/* Small runtime for the Lucira Returning Users page: loads data from the BigQuery-backed API,
   works out calcs, runs drawings, and keeps filters in the URL. Emulates the dash.* API the page
   was written against.
   /api/daily          -> 'daily' (last 90 days)
   /api/range?from&to  -> everything that follows the picked dates; fetched again on every change */
(function () {
  const DEFAULTS = {from: '', to: '', cmp: 'prev', tm: 'returning_users', plat: 'all', grp: 'all', src: '', yday: '', cday: ''};
  const RANGE = ['totals', 'sources', 'campaigns', 'platforms', 'landing', 'newvsreturning', 'platforms7', 'campaigns7', 'rwin'];
  const qs = new URLSearchParams(location.search);
  const params = Object.assign({}, DEFAULTS);
  Object.keys(DEFAULTS).forEach((k) => { if (qs.has(k)) params[k] = qs.get(k); });
  const src = {};
  const calcs = {};
  const draws = {};
  const onDataFns = [];
  let calcCache = {};
  let dates = [];
  let first = ''; // the picker, the day strip and the ranges only go back 30 days; older daily rows feed comparisons only
  let rangeKey = '';
  let rangeSeq = 0;

  function setSrc(id, status, data, message) { src[id] = {status, data: data || [], message: message || '', refreshing: false, truncated: false, meta: []}; }
  setSrc('daily', 'loading', []);
  RANGE.forEach((id) => setSrc(id, 'loading', []));

  function getJSON(url) {
    return fetch(url, {credentials: 'same-origin'}).then((r) => r.json().catch(() => ({})).then((j) => {
      if (!r.ok) throw new Error(j.error || ('The server answered ' + r.status));
      return j;
    }));
  }

  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const day = 864e5;
  function clamp(d) { if (!dates.length) return d; return d < first ? first : d > dates[dates.length - 1] ? dates[dates.length - 1] : d; }
  function curRange() {
    if (!dates.length) return null;
    let f = clamp(params.from || DEFAULTS.from), t = clamp(params.to || DEFAULTS.to);
    if (f > t) { const s = f; f = t; t = s; }
    return [f, t];
  }

  function loadDaily() {
    setSrc('daily', 'loading', src.daily.data);
    return getJSON('/api/daily').then((rows) => {
      dates = rows.map((r) => r.date).sort();
      if (dates.length) {
        const last = dates[dates.length - 1];
        first = dates[Math.max(0, dates.length - 30)];
        DEFAULTS.to = last;
        DEFAULTS.from = clamp(iso(Date.parse(last + 'T00:00:00Z') - 29 * day));
        if (window.LR) { window.LR.FIRST = first; window.LR.LAST = last; }
        document.querySelectorAll('#lr-from, #lr-to').forEach((el) => { el.min = first; el.max = last; });
      }
      setSrc('daily', 'ok', rows);
      loadRange();
    }).catch((e) => { setSrc('daily', 'error', [], e.message); RANGE.forEach((id) => setSrc(id, 'error', [], e.message)); })
      .finally(schedule);
  }

  function loadRange(force) {
    const r = curRange();
    if (!r) return;
    const key = r.join('|');
    if (key === rangeKey && !force) return;
    rangeKey = key;
    const seq = ++rangeSeq;
    document.documentElement.classList.add('lr-busy');
    RANGE.forEach((id) => { if (src[id].status !== 'ok') setSrc(id, 'loading', []); });
    getJSON('/api/range?from=' + r[0] + '&to=' + r[1]).then((j) => {
      if (seq !== rangeSeq) return;
      RANGE.forEach((id) => setSrc(id, 'ok', id === 'rwin' ? [j.window] : j[id]));
    }).catch((e) => {
      if (seq !== rangeSeq) return;
      rangeKey = '';
      RANGE.forEach((id) => setSrc(id, 'error', [], e.message));
    }).finally(() => {
      if (seq === rangeSeq) document.documentElement.classList.remove('lr-busy');
      schedule();
    });
  }

  function syncURL() {
    const u = new URLSearchParams();
    Object.keys(params).forEach((k) => { if (params[k] && params[k] !== DEFAULTS[k]) u.set(k, String(params[k])); });
    const q = u.toString();
    try { history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash); } catch (e) { /* ignore */ }
  }

  function data(id) {
    if (src[id]) return src[id];
    const c = calcs[id];
    if (!c) return {status: 'missing', data: [], message: 'Unknown source ' + id};
    if (calcCache[id]) return calcCache[id];
    const ins = (c.inputs || []).map(data);
    let res;
    if (ins.some((d) => d.status === 'error')) res = {status: 'error', data: null, message: (ins.find((d) => d.status === 'error') || {}).message};
    else if (ins.some((d) => d.status !== 'ok')) res = {status: 'loading', data: null};
    else {
      try { res = {status: 'ok', data: c.fn.apply(null, ins.map((d) => d.data))}; } catch (e) { console.error('calc ' + id, e); res = {status: 'error', data: null, message: e.message}; }
    }
    calcCache[id] = res;
    return res;
  }

  let pending = false;
  function schedule() {
    if (pending) return; pending = true;
    requestAnimationFrame(() => { pending = false; render(); });
  }
  function runDraw(el, name) {
    const f = draws[name]; if (!f) return;
    try { f(el); } catch (e) { console.error('draw ' + name, e); }
  }
  function render() {
    calcCache = {};
    onDataFns.forEach((f) => { try { f(); } catch (e) { console.error('onData', e); } });
    calcCache = {};
    document.querySelectorAll('[data-draw]').forEach((el) => {
      if (el.closest('[hidden]')) return;
      runDraw(el, el.getAttribute('data-draw'));
    });
  }

  let lastW = 0;
  window.addEventListener('resize', () => {
    const w = document.documentElement.clientWidth;
    if (w !== lastW) { lastW = w; schedule(); }
  });

  window.dash = {
    loader() {},
    calc(id, o) { calcs[id] = o; },
    data,
    onData(fn) { onDataFns.push(fn); },
    draw(name, fn) {
      if (fn) { draws[name] = typeof fn === 'function' ? fn : (el) => fn.update ? fn.update(el, fn.mount ? fn.mount(el) : null) : null; return; }
      calcCache = {};
      document.querySelectorAll('[data-draw="' + name + '"]').forEach((el) => { if (!el.closest('[hidden]')) runDraw(el, name); });
    },
    params() { const p = Object.assign({}, params); if (!p.from) p.from = DEFAULTS.from; if (!p.to) p.to = DEFAULTS.to; return p; },
    setParams(o) {
      Object.keys(o).forEach((k) => { params[k] = o[k] == null ? DEFAULTS[k] : o[k]; });
      syncURL(); loadRange(); schedule();
    },
    resetParams() { Object.assign(params, DEFAULTS); syncURL(); loadRange(); schedule(); },
    refresh() { rangeKey = ''; loadDaily(); },
    setLink() {},
    colors: [],
  };

  document.addEventListener('DOMContentLoaded', () => {
    lastW = document.documentElement.clientWidth;
    loadDaily(); schedule();
  });
})();
