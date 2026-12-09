// Every phrase the app shows must have its Spanish: this reads the code for T('…') and checks the dictionary.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const I = require('../js/i18n.js');

// the first argument of each T(…) or tr(…) call written as a plain string: '…', "…" or `…` without ${}
function phrases(src) {
  const out = new Set();
  const re = /\b(?:T|tr)\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\$]|\\.)*)`)/g;
  let m;
  while ((m = re.exec(src))) out.add((m[1] ?? m[2] ?? m[3]).replace(/\\(.)/g, '$1'));
  return out;
}
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('every phrase in the app has its Spanish', () => {
  const missing = [];
  for (const f of ['js/app.js', 'js/store.js']) for (const p of phrases(read(f))) if (!(p in I.ES)) missing.push(`${f}: ${p}`);
  assert.deepStrictEqual(missing, []);
});

test('the phrases the app puts together have their Spanish', () => {
  const src = read('js/app.js');
  // the words picked from a table and then translated: T(groupName[g]), T(kindName[a.kind]) and the like
  const tables = ['groupName', 'groupOne', 'groupAdd', 'kindName', 'fundKind'];
  const names = [];
  for (const t of tables) {
    const m = new RegExp(`const ${t} = \\{([^}]*)\\}`).exec(src);
    assert.ok(m, `${t} is in js/app.js`);
    for (const v of m[1].matchAll(/:\s*'((?:[^'\\]|\\.)*)'/g)) names.push(v[1].replace(/\\(.)/g, '$1'));
  }
  for (const v of /const FREQ = \[(.*?)\];/.exec(src)[1].matchAll(/\['\w+', '([^']+)'\]/g)) names.push(v[1]);
  for (const v of /const tabs = \[(.*?)\];/.exec(src)[1].matchAll(/\['\w+', '([^']+)', '\w+'\]/g)) names.push(v[1]);
  for (const v of /const kinds = \[\['spending'(.*?)\];/.exec(src)[0].matchAll(/\['\w+', '([^']+)'\]/g)) names.push(v[1]);
  for (const v of /const what = \{(.*?)\};/.exec(src)[1].matchAll(/\w+: (?:'((?:[^'\\]|\\.)*)'|"([^"]*)")/g)) names.push(v[1] || v[2]);
  names.push('Account', 'Fund', 'From the salary history', 'Pages');
  const missing = [...new Set(names)].filter((x) => !(x in I.ES));
  assert.ok(names.length > 30, 'the tables were read');
  assert.deepStrictEqual(missing, []);
});

test('each Spanish phrase keeps the blanks of its English one', () => {
  const blanks = (s) => (s.match(/\{\w+\}/g) || []).sort().join(' ');
  const wrong = Object.entries(I.ES).filter(([en, es]) => blanks(en) !== blanks(es));
  assert.deepStrictEqual(wrong, []);
});

test('Spanish fills the blanks and counts with the right noun', () => {
  I.setLang('es');
  try {
    assert.strictEqual(I.T('Left over'), 'Sobrante');
    assert.strictEqual(I.T('payday the {d}', { d: 25 }), 'pago el 25');
    assert.strictEqual(I.n(1, 'week'), '1 semana');
    assert.strictEqual(I.n(5, 'week'), '5 semanas');
    assert.strictEqual(I.n(2, 'time'), '2 veces');
    assert.strictEqual(I.T('A phrase nobody wrote'), 'A phrase nobody wrote');
  } finally { I.setLang('en'); }
});

test('English is the key and stays as written', () => {
  I.setLang('en');
  assert.strictEqual(I.T('Left over'), 'Left over');
  assert.strictEqual(I.T('{spent} of {budget}', { spent: '10', budget: '20' }), '10 of 20');
  assert.strictEqual(I.n(1, 'week'), '1 week');
  assert.strictEqual(I.n(4, 'week'), '4 weeks');
});
