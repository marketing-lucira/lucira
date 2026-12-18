// Builds static/index.html from the dashboard page source (tools/page.html).
// Usage: node tools/assemble.js
const fs = require('fs');
const path = require('path');
let s = fs.readFileSync(path.join(__dirname, 'page.html'), 'utf8').split('\r\n').join('\n');
function rep(a, b) {
  const n = s.split(a).length - 1;
  if (n !== 1) throw new Error('expected 1 match, got ' + n + ' for: ' + a.slice(0, 90));
  s = s.replace(a, () => b);
}
rep('<meta name="dash-one-writer">\n', '');
rep('<meta name="dash-form" content="dashboard">\n', '');
rep("@import url('https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap');\n", '');
rep('#dash-root { --dash-gutter: 0; }', ':root { --font-anthropic-sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; --font-anthropic-serif: Georgia, serif; }\nhtml, body { margin: 0; padding: 0; background: #FBF6F2; min-height: 100%; }\n#dash-root { min-height: 100vh; }');
const head = `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Returning Users · Lucira</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='6' fill='%23A67B7C'/%3E%3Cpath d='M7 5h10l3 5-8 10-8-10z' fill='none' stroke='%23FFFFFF' stroke-width='1.4'/%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
<script src="https://cdnjs.cloudflare.com/ajax/libs/d3/7.9.0/d3.min.js"></script>
<script src="/static/dash.js?v=4"></script>
</head>
<body>
<div id="dash-root">
`;
s = head + s + '\n</div>\n</body>\n</html>\n';
const out = path.join(__dirname, '..', 'static', 'index.html');
fs.writeFileSync(out, s);
[...s.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach((m, i) => new Function('dash', 'd3', m[1]));
console.log('wrote', out, s.length);
