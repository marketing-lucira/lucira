// Builds static/index.html from the dashboard page source (page.html).
// Usage: node tools/assemble.js <path-to-page.html>
const fs = require('fs');
const path = require('path');
const srcPath = process.argv[2];
let s = fs.readFileSync(srcPath, 'utf8');
function rep(a, b) {
  const n = s.split(a).length - 1;
  if (n !== 1) throw new Error('expected 1 match, got ' + n + ' for: ' + a.slice(0, 90));
  s = s.replace(a, () => b);
}
rep('<meta name="dash-one-writer">\n', '');
rep('<meta name="dash-form" content="dashboard">\n', '');
rep("@import url('https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600;700&family=Josefin+Sans:wght@600;700&display=swap');\n", '');
rep('#dash-root{--dash-gutter:0}', `html,body{margin:0;padding:0;background:#F6ECE6;min-height:100%}
#dash-root{min-height:100vh}
.dash-skeleton:empty::before{content:"";display:inline-block;width:5.5em;height:.8em;border-radius:6px;vertical-align:middle;
  background:linear-gradient(90deg,rgba(122,87,84,.10),rgba(122,87,84,.22),rgba(122,87,84,.10));background-size:200% 100%;animation:wxsh 1.2s linear infinite}
@keyframes wxsh{to{background-position:-200% 0}}
.wx-hero .dash-skeleton:empty::before{background:linear-gradient(90deg,rgba(255,248,240,.18),rgba(255,248,240,.4),rgba(255,248,240,.18));background-size:200% 100%}
html.wx-loading::before{content:"";position:fixed;top:0;left:0;right:0;height:3px;z-index:50;
  background:linear-gradient(90deg,transparent,#D9A7B4,#A05A64,transparent);background-size:50% 100%;background-repeat:no-repeat;animation:wxbar 1s linear infinite}
@keyframes wxbar{from{background-position:-50% 0}to{background-position:150% 0}}
html.wx-loading .wx-kpis,html.wx-loading .wx-sec{opacity:.6;transition:opacity .2s}`);
// The standalone runtime fills the default dates itself; drop the in-artifact auto-follow.
rep(`  /* follow the table forward when it gets newer data and the view is still on the stored default */
  if (bd && p.start === WX.DEF.start && p.end === WX.DEF.end && bd.max !== WX.DEF.end && !window.WXmoved) {
    window.WXmoved = true; const r = WX.presets(bd.min, bd.max).l7; WX.setRange(r[0], r[1], false); return;
  }
`, '');
rep(`dash.draw('rangelabel', (el) => {
  const p = dash.params(), d = WX.span(p.start, p.end);`, `dash.draw('rangelabel', (el) => {
  const p = dash.params(); if (!p.start) { el.textContent = '—'; return; }
  const d = WX.span(p.start, p.end);`);
rep(`dash.draw('prevlabel', (el) => {
  const p = dash.params(), d`, `dash.draw('prevlabel', (el) => {
  if (!dash.params().start) { el.textContent = '—'; return; }
  const p = dash.params(), d`);
rep('queried live each time the dashboard opens or a date changes.', 'queried live from BigQuery. Each date range is kept for 15 minutes, then read again.');
const head = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<!-- GA4: dashboard usage tracking -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-GYECB8NL2P"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}if(window.top===window.self){gtag('js',new Date());gtag('config','G-GYECB8NL2P',{dashboard_name:"WebEngage Pulse"});}</script>
<title>WebEngage · Lucira</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='6' fill='%237A5754'/%3E%3Cpath d='M7 5h10l3 5-8 10-8-10z' fill='none' stroke='%23FFF8F0' stroke-width='1.4'/%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600;700&family=Josefin+Sans:wght@600;700&display=swap" rel="stylesheet">
<script src="https://cdnjs.cloudflare.com/ajax/libs/d3/7.9.0/d3.min.js"></script>
<script src="/static/dash.js?v=3"></script>
</head>
<body>
<div id="dash-root">
`;
s = head + s + '\n</div>\n<script src="/static/lucira-doc-panel.js?v=1" data-doc="/static/doc.html" defer></script>\n</body>\n</html>\n';
const out = path.join(__dirname, '..', 'static', 'index.html');
fs.writeFileSync(out, s);
const js = s.split('<script>')[1].split('</script>')[0];
new Function('dash', 'd3', js);
console.log('wrote', out, s.length);
