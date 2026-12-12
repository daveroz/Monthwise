/*
 * Checks a backup made by tools/import_workbook.py against the values Excel saved in the workbook: every line of
 * every planner, a month at a time, the totals and shares, what is left over, the debt capacity, the budgets, and
 * the balance (what you have, what is set aside, what is free, each pot's estimate).
 *
 *   node tests/check_import.js budgetwise-backup.json        (reads budgetwise-backup.json.check.json beside it)
 *
 * Not one of the tests (it needs your workbook); run by hand after an import.
 */
const fs = require('fs');
require('../js/model.js');
const M = globalThis.MonthModel;

const file = process.argv[2];
if (!file) { console.error('usage: node tests/check_import.js backup.json'); process.exit(2); }
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
const want = JSON.parse(fs.readFileSync(file + '.check.json', 'utf8'));
let bad = 0, good = 0;
const near = (a, b) => (a == null && (b === 0 || b == null)) || Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
function check(what, got, exp) {
  if (near(got, exp)) { good++; return; }
  bad++;
  console.log(`  ${what}: app ${got}, workbook ${exp}`);
}

for (const plan of state.plans) {
  const c = M.computePlan(plan, state.settings);
  const w = want.plans[String(plan.year)];
  console.log(`Planner ${plan.year}`);
  w.lines.forEach(([name, vals], i) => {
    const line = plan.lines[i];
    vals.forEach((v, m) => check(`${name} ${m + 1}`, c.values[line.id][m], v));
  });
  for (const [k, vals] of Object.entries(w.months)) vals.forEach((v, m) => check(`${k} ${m + 1}`, c.months[m][k], v));
}

const today = new Date(want.today + 'T12:00:00');
const b = M.computeBalance(state, today);
console.log(`Expense Control (${b.spending.key})`);
for (const e of b.spending.envelopes) {
  const [budget, spent, left] = want.envelopes[e.name];
  check(`${e.name} budget`, e.budget, budget);
  check(`${e.name} spent`, e.spent, spent);
  check(`${e.name} left`, e.left, left);
}
console.log('Balance Tracker');
const wb = want.balance;
check('current balance', b.have, wb.have);
check('credit card', b.owed, wb.owed);
check('savings', b.saved, wb.saved);
check('still to spend', b.spending.left + b.spending.unpaid, wb.stillToSpend);
check('savings + expenses', b.setAside, wb.setAside);
check('surplus', b.free, wb.free);
check('funds', b.fundsTotal, wb.fundsTotal);
check('latest salary', b.latestSalary, wb.latestSalary);
b.pots.forEach((p, i) => check(`${p.name} estimate`, p.estimate, wb.estimates[i]));
console.log(bad ? `${bad} of ${good + bad} figures differ` : `All ${good} figures match the workbook`);
process.exit(bad ? 1 : 0);
