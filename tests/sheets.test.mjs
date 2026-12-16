import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { DefaultScheduler } from 'ts-fsrs';

const script = readFileSync(new URL('../dist/Code.gs', import.meta.url), 'utf8');
const epoch = Date.parse('2026-01-01T00:00:00.000Z');
const reference = await DefaultScheduler({ version: 'FSRS-7', maximumInterval: 365, enableFuzz: false });

// Minimal in-memory Sheet API. Exercise the paste-ready file, not a copy of
// its business logic. User edits change cells directly; only script writes count.
function fixture() {
  const ctx = {
    now: epoch, row: 2, created: false, busy: false, active: null,
    title: 'FSRS Cards', writes: [], menu: [], messages: [], releases: 0,
    cells: Array.from({ length: 10 }, () => Array(9).fill('')),
    formulas: Array.from({ length: 10 }, () => Array(9).fill('')),
  };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [ctx.now])); }
    static now() { return ctx.now; }
  }
  function range(r, c, h = 1, w = 1) {
    const read = data => data.slice(r - 1, r - 1 + h).map(row => row.slice(c - 1, c - 1 + w));
    return {
      getSheet: () => sheet, getRow: () => r, getColumn: () => c,
      getNumRows: () => h, getNumColumns: () => w,
      getValues() {
        const result = read(ctx.cells);
        if (ctx.onRead) ctx.onRead(r, c, h, w);
        return result;
      },
      getFormulas: () => read(ctx.formulas),
      activate() { ctx.active = [r, c]; ctx.row = r; return this; },
      setValues(values) {
        assert.equal(values.length, h);
        if (ctx.failWrite) throw new Error('Write failed');
        ctx.writes.push([r, c, h, w]);
        values.forEach((row, i) => {
          assert.equal(row.length, w);
          ctx.cells[r - 1 + i].splice(c - 1, w, ...row);
        });
        return this;
      },
      setDataValidation(rule) { ctx.options = [...rule.values]; return this; },
      setNumberFormat() { return this; }, setBackground() { return this; },
      setFontColor() { return this; }, setFontWeight() { return this; },
    };
  }
  const sheet = {
    getName: () => ctx.title,
    getMaxRows: () => ctx.cells.length, getRange: range,
    getLastRow: () => ctx.cells.findLastIndex(row => row.some(x => x !== '')) + 1,
    setFrozenRows() {}, setColumnWidths() {}, setColumnWidth() {}, hideColumns() {}, activate() {},
  };
  const book = {
    getActiveRange: () => range(ctx.row, 4),
    getSheetByName: name => ctx.created && name === ctx.title ? sheet : null,
    insertSheet(name) { assert.equal(name, ctx.title); assert.equal(ctx.created, false); ctx.created = true; return sheet; },
    toast(message) { ctx.messages.push(message); },
  };
  const SpreadsheetApp = {
    getUi: () => ({
      createMenu: () => ({
        addItem(label, name) { ctx.menu.push(name); return this; }, addToUi() {},
      }),
    }),
    getActiveSpreadsheet: () => book, flush() {},
    newDataValidation: () => ({
      requireValueInList(values, show) { assert.equal(show, true); this.values = values; return this; },
      setAllowInvalid(flag) { assert.equal(flag, false); return this; },
      build() { return this; },
    }),
  };
  const LockService = { getDocumentLock: () => ({
    tryLock() { return !ctx.busy; }, releaseLock() { ctx.releases++; },
  }) };
  const gas = vm.createContext({ Date: Clock, SpreadsheetApp, LockService });
  vm.runInContext('Object.hasOwn = undefined;', gas);
  vm.runInContext(script, gas, { filename: 'Code.gs' });
  gas.onOpen();
  gas.fsrsSetup();
  const init = ctx.writes.splice(0);
  function event(n, value, c = 4, h = 1, w = 1) {
    return { source: book, range: range(n, c, h, w), value };
  }
  function rate(n, grade) {
    const value = ctx.options[grade - 1];
    ctx.row = n;
    ctx.cells[n - 1][3] = value;
    const e = event(n, value);
    gas.onEdit(e);
    return e;
  }
  return Object.assign(ctx, { gas, init, rate, event });
}

test('menu and onboarding: exactly one sample tab, no replacement on repeat', () => {
  const f = fixture();
  assert.deepEqual(f.menu, ['fsrsSetup', 'fsrsNext', 'fsrsReviewSelected']);
  assert.deepEqual(f.init, [[1, 1, 1, 9], [2, 1, 3, 3]]);
  assert.deepEqual(f.options.map(x => x.slice(2).split(' ')[0]), ['Again', 'Hard', 'Good', 'Easy']);
  f.cells[1][1] = 'changed';
  f.gas.fsrsSetup();
  assert.equal(f.cells[1][1], 'changed');
  assert.equal(f.writes.length, 0);
});

for (const grade of [1, 2, 3, 4]) {
  test('rating ' + grade + ' matches the independent upstream preset; repeating the event is harmless', () => {
    const f = fixture();
    const row = f.cells[1];
    const original = row.slice(0, 3);
    const now = new Date(f.now);
    const card = reference.newCard({ now, cardId: row[0] });
    const expected = reference.review({ card, grade, now }).card;
    const e = f.rate(2, grade);
    assert.deepEqual(JSON.parse(row[8]).card, JSON.parse(JSON.stringify(expected)));
    assert.deepEqual(JSON.parse(row[8]).events, [[f.now, grade]]);
    assert.deepEqual(row.slice(0, 3), original);
    assert.equal(row[3], '');
    assert.equal(+row[4], +expected.dueAt);
    assert.equal(row[5], 1);
    assert.equal(row[6], f.options[grade - 1]);
    assert.equal(+row[7], f.now);
    assert.equal(row[8].includes(original[1]), false);
    f.gas.onEdit(e);
    f.gas.fsrsReviewSelected();
    assert.deepEqual(f.writes, [[2, 4, 1, 6]]);
  });
}

test('100 reviews preserve state across JSON round trips, short steps and lapses', () => {
  const f = fixture();
  const row = f.cells[1];
  let card = reference.newCard({ now: new Date(epoch), cardId: row[0] });
  for (let i = 0; i < 100; i++) {
    const grade = [1, 3, 3, 2, 4, 3, 2, 1, 2, 3][i % 10];
    const now = new Date(f.now);
    card = reference.review({ card, grade, now }).card;
    f.rate(2, grade);
    const saved = JSON.parse(row[8]);
    assert.deepEqual(saved.card, JSON.parse(JSON.stringify(card)));
    assert.equal(saved.events.length, i + 1);
    if (!i) assert.equal(+row[4] - f.now, 60000);
    assert.ok(+row[4] - f.now <= 365 * 86400000 + 1);
    f.now = +row[4] + (i % 5) * 93000;
  }
});

test('wrong tab, unrelated columns, bulk operations, clears and stale events do nothing', () => {
  const f = fixture();
  const value = f.options[0];
  f.cells[1][3] = value;
  for (const e of [undefined, f.event(2, value, 3), f.event(2, value, 4, 2),
    f.event(2, value, 4, 1, 2), f.event(1, value), f.event(2, ''), f.event(2, f.options[1])]) {
    f.gas.onEdit(e);
  }
  f.title = 'Other tab';
  f.gas.onEdit(f.event(2, value));
  assert.equal(f.writes.length, 0);
  assert.equal(f.cells[1][3], value);
});

test('busy lock leaves the pending grade intact for a single manual retry', () => {
  const f = fixture();
  f.busy = true;
  f.rate(3, 4);
  assert.equal(f.writes.length, 0);
  assert.equal(f.cells[2][3], f.options[3]);
  f.busy = false;
  f.gas.fsrsReviewSelected();
  f.gas.fsrsReviewSelected();
  assert.deepEqual(f.writes, [[3, 4, 1, 6]]);
});

for (const [reason, damage] of [
  ['duplicate ID', f => { f.cells[2][0] = f.cells[1][0]; }],
  ['missing ID', f => { f.cells[1][0] = ''; }],
  ['missing answer', f => { f.cells[1][2] = ''; }],
  ['different header', f => { f.cells[0][0] = 'other'; }],
  ['formula', f => { f.formulas[1][5] = '=1'; }],
  ['malformed state', f => { f.cells[1][8] = '{'; }],
  ['missing state', f => { f.cells[1][8] = ''; }],
  ['ID change', f => { f.cells[1][0] = 'new-id'; }],
  ['count mismatch', f => { f.cells[1][5] = 999; }],
  ['bad date', f => { f.cells[1][4] = 'not a date'; }],
  ['non-increasing timestamp', f => { f.now = epoch; }],
  ['intervening edit', f => { f.onRead = (r, c, h, w) => { if (r === 2 && w === 9) f.cells[1][1] += ' edited'; }; }],
  ['write error', f => { f.failWrite = true; }],
]) {
  test(reason + ' never silently replaces state and releases the lock', () => {
    const f = fixture();
    f.rate(2, 1);
    f.now += 60000;
    damage(f);
    const before = f.cells[1][8];
    const released = f.releases;
    assert.throws(() => f.rate(2, 3));
    assert.equal(f.writes.length, 1);
    assert.equal(f.releases, released + 1);
    assert.equal(f.cells[1][8], before);
    assert.equal(f.cells[1][3], f.options[2]);
  });
}

test('Next due prioritizes expired cards, then new rows, and ignores pending grades', () => {
  const f = fixture();
  f.rate(2, 4);
  f.rate(3, 1);
  f.gas.fsrsNext();
  assert.deepEqual(f.active, [4, 2]);
  f.now += 60000;
  f.gas.fsrsNext();
  assert.deepEqual(f.active, [3, 2]);
  f.cells[2][3] = f.options[0];
  f.gas.fsrsNext();
  assert.deepEqual(f.active, [4, 2]);
  f.rate(4, 3);
  f.gas.fsrsNext();
  assert.match(f.messages.at(-1), /Nothing due or new/);
  assert.equal(f.writes.length, 3);
});
