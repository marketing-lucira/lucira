/* Small runtime for the WebEngage Pulse page: loads data from this service's
   /api endpoints, works out calcs, runs drawings, and keeps filters in the URL. */
(function () {
  const DEFAULTS = {start: '', end: '', grain: 'DAY', type: 'all', channel: 'all', hidetest: true, cat: '', preset: '', view: 'dash'};
  const qs = new URLSearchParams(location.search);
  const params = Object.assign({}, DEFAULTS);
  Object.keys(DEFAULTS).forEach((k) => {
    if (!qs.has(k)) return;
    params[k] = k === 'hidetest' ? qs.get(k) !== 'false' : qs.get(k);
  });
  const src = {};
  const calcs = {};
  const draws = {};
  const onDataFns = [];
  let calcCache = {};
  const seq = {main: 0, trend: 0, funnel: 0};
  const FUNNEL_VIEWS = ['tof', 'mof', 'bof', 'notag'];
  let funnelKey = '';
  const busy = new Set();

  function setSrc(id, status, data, message) { src[id] = {status, data: data || [], message: message || '', refreshing: false, truncated: false, meta: []}; }
  ['bounds', 'summary', 'detail', 'trend', 'funnel', 'funnel_meta'].forEach((id) => setSrc(id, 'loading', []));

  async function getJSON(url) {
    const r = await fetch(location.origin + url, {credentials: 'same-origin'});
    let j = null;
    try { j = await r.json(); } catch (e) { j = {error: 'The server answered ' + r.status}; }
    if (!r.ok || j.error) throw new Error(j.error || ('The server answered ' + r.status));
    return j;
  }
  function setBusy(key, on) {
    if (on) busy.add(key); else busy.delete(key);
    document.documentElement.classList.toggle('wx-loading', busy.size > 0);
  }
  const q = () => 'start=' + encodeURIComponent(params.start) + '&end=' + encodeURIComponent(params.end);

  function loadBounds() {
    setBusy('bounds', true);
    getJSON('/api/bounds').then((j) => {
      setSrc('bounds', 'ok', j.rows);
      if (!params.start || !params.end) {
        const max = j.rows[0] && j.rows[0].max_date;
        if (max) {
          const d = new Date(max + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 6);
          const min = j.rows[0].min_date, s = d.toISOString().slice(0, 10);
          params.start = s < min ? min : s; params.end = max; params.preset = 'l7'; syncURL(); loadMain(); loadTrend(); loadFunnel();
        }
      }
    }).catch((e) => setSrc('bounds', 'error', [], e.message)).finally(() => { setBusy('bounds', false); schedule(); });
  }
  function loadMain() {
    if (!params.start) return;
    const n = ++seq.main; setBusy('main', true);
    ['summary', 'detail'].forEach((id) => { if (src[id].status !== 'ok') setSrc(id, 'loading', []); else src[id].refreshing = true; });
    schedule();
    getJSON('/api/data?' + q()).then((j) => {
      if (n !== seq.main) return;
      setSrc('summary', 'ok', j.summary); setSrc('detail', 'ok', j.detail);
    }).catch((e) => { if (n !== seq.main) return; setSrc('summary', 'error', [], e.message); setSrc('detail', 'error', [], e.message); })
      .finally(() => { if (n === seq.main) { setBusy('main', false); schedule(); } });
  }
  function loadTrend() {
    if (!params.start) return;
    const n = ++seq.trend; setBusy('trend', true);
    if (src.trend.status !== 'ok') setSrc('trend', 'loading', []); else src.trend.refreshing = true;
    schedule();
    getJSON('/api/trend?' + q() + '&grain=' + encodeURIComponent(params.grain)).then((j) => {
      if (n !== seq.trend) return;
      if (j.grain && j.grain !== params.grain) { params.grain = j.grain; syncURL(); }
      setSrc('trend', 'ok', j.rows);
    }).catch((e) => { if (n !== seq.trend) return; setSrc('trend', 'error', [], e.message); })
      .finally(() => { if (n === seq.trend) { setBusy('trend', false); schedule(); } });
  }
  /* TOF / MOF / BOF: joins WebEngage sends with GA4 visits, so it is only fetched while one of those tabs is open */
  function loadFunnel() {
    if (!params.start || !FUNNEL_VIEWS.includes(params.view)) return;
    const key = params.start + '|' + params.end;
    if (key === funnelKey && src.funnel.status !== 'error') return;
    funnelKey = key;
    const n = ++seq.funnel; setBusy('funnel', true);
    ['funnel', 'funnel_meta'].forEach((id) => { if (src[id].status !== 'ok') setSrc(id, 'loading', []); else src[id].refreshing = true; });
    schedule();
    getJSON('/api/funnel?' + q()).then((j) => {
      if (n !== seq.funnel) return;
      setSrc('funnel', 'ok', j.rows); setSrc('funnel_meta', 'ok', [j.untagged || {}]);
    }).catch((e) => { if (n !== seq.funnel) return; funnelKey = ''; setSrc('funnel', 'error', [], e.message); setSrc('funnel_meta', 'error', [], e.message); })
      .finally(() => { if (n === seq.funnel) { setBusy('funnel', false); schedule(); } });
  }
  function syncURL() {
    const u = new URLSearchParams();
    Object.keys(params).forEach((k) => { if (params[k] !== DEFAULTS[k] || k === 'start' || k === 'end') u.set(k, String(params[k])); });
    try { history.replaceState(null, '', location.pathname + '?' + u.toString()); } catch (e) { /* ignore */ }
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
      if (fn) { draws[name] = fn; return; }
      document.querySelectorAll('[data-draw="' + name + '"]').forEach((el) => runDraw(el, name));
    },
    params() { return Object.assign({}, params); },
    setParams(o) {
      const prev = Object.assign({}, params);
      Object.keys(o).forEach((k) => { params[k] = o[k] == null ? DEFAULTS[k] : o[k]; });
      syncURL();
      if (prev.start !== params.start || prev.end !== params.end) { loadMain(); loadTrend(); }
      else if (prev.grain !== params.grain) loadTrend();
      loadFunnel();
      schedule();
    },
    resetParams() { this.setParams(Object.assign({}, DEFAULTS, {start: params.start, end: params.end})); },
    refresh() { loadBounds(); loadMain(); loadTrend(); funnelKey = ''; loadFunnel(); },
    setLink() {},
    colors: [],
  };

  document.addEventListener('DOMContentLoaded', () => {
    lastW = document.documentElement.clientWidth;
    loadBounds(); loadMain(); loadTrend(); loadFunnel(); schedule();
  });
})();
