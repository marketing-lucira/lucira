// Local preview only: serves static/index.html and answers /api/data from saved `bq --format=json` output
// (the sample plan). Usage: node tools/mock-server.js <dir-with-out_*.json> [port]
const http = require('http'), fs = require('fs'), path = require('path');
const dir = process.argv[2], port = +(process.argv[3] || 8091), prefix = process.argv[4] || 'out_';
const NUM = /^-?\d+(\.\d+)?$/;
const fix = rows => rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) =>
  [k, v === 'true' ? true : v === 'false' ? false : typeof v === 'string' && NUM.test(v) && !/(_id|mobile|pincode|name)$/.test(k) ? +v : v])));
const read = n => fix(JSON.parse(fs.readFileSync(path.join(dir, prefix + n + '.json'), 'utf8').replace(/^﻿/, '')));
http.createServer((req, res) => {
  if (req.url.startsWith('/api/data')) {
    const settings = read('settings').map(s => ({ ...s, data: JSON.parse(s.data) }));
    const body = { plans: read('plans'), installments: read('installments'), payment_orders: read('payment_orders'),
      pending_orders: read('pending'), settings, sample: prefix !== 'live_', sync: prefix === 'live_' ? read('sync') : [], read_at: new Date().toISOString() };
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(body));
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(path.join(__dirname, '..', 'static', 'index.html')));
}).listen(port, () => console.log('http://localhost:' + port + '/?sample=1'));
