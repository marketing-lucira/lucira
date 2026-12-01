// node test_engine.js  -> runs the brief's acceptance checks against the current data
global.window = {}; require('./store360_data.js');
const E = require('./store360_engine.js');
const all = window.STORE360_DATA, data = all.months[all.latest];
const checks = E.acceptanceChecks(data);
let fail = 0;
for (const c of checks) { if (!c.pass) fail++; console.log((c.pass ? 'PASS' : 'FAIL') + ' [' + c.group + '] ' + c.name + '  | expected ' + c.expected + ' | got ' + c.got); }
console.log('\n' + (checks.length - fail) + '/' + checks.length + ' checks pass\n');
for (const s of data.stores) {
  const r = E.scoreStore(data, s.id);
  console.log(s.name.padEnd(14), 'earned', r.earned.toFixed(1), '/', r.available, '| ded', r.deduction == null ? 'pending' : r.deduction.toFixed(1), '| running', r.running.toFixed(1), '| proj', r.projectedFinal.toFixed(1), '|', r.status, '| gaps:', r.gaps.slice(0, 3).map(g => g.label + ' -' + g.lost.toFixed(1)).join('; '));
  const i = r.inventory; console.log('   stock', i.stockValue && (i.stockValue / 1e5).toFixed(1), 'six', i.sixMonthSales && (i.sixMonthSales / 1e5).toFixed(1), i.result.pending ? i.result.reason : 'excess ' + (i.result.excessPct * 100).toFixed(1) + '%');
}
process.exit(fail ? 1 : 0);
