import { planReview, RATINGS } from './scheduler.mjs';

const TAB = 'FSRS Cards';
const HEADER = ['ID', 'Prompt / 問題', 'Answer / 答え', 'Rate / 評価', 'Due / 次回', 'Count / 回数',
                'Last grade / 前回評価', 'Reviewed / 復習日時', 'FSRS-7 / state v1'];
const DEMO = [
  ['demo-1', 'apple', 'りんご'],
  ['demo-2', 'ocean', '海'],
  ['demo-3', 'morning', '朝'],
];

export function menu() {
  SpreadsheetApp.getUi().createMenu('FSRS')
    .addItem('初期設定 / Set up demo', 'fsrsSetup')
    .addItem('次のカード / Next due', 'fsrsNext')
    .addItem('選択行の評価を再処理 / Retry row', 'fsrsReviewSelected')
    .addToUi();
}

function locked(book, work) {
  const lock = LockService.getDocumentLock();
  if (!lock || !lock.tryLock(3000)) {
    book.toast('処理中です。評価が残ったら再処理してください / Busy; retry pending grades', 'FSRS');
    return;
  }
  try {
    work();
    SpreadsheetApp.flush();
  } catch (err) {
    book.toast(String(err.message), 'FSRS', 8);
    throw err;
  } finally {
    lock.releaseLock();
  }
}

function verify(sheet) {
  if (!sheet || sheet.getName() !== TAB) throw new Error('FSRS Cards タブを選択してください / Select the FSRS Cards tab');
  const header = sheet.getRange(1, 1, 1, HEADER.length);
  if (header.getValues()[0].some((v, i) => v !== HEADER[i]) || header.getFormulas()[0].some(Boolean)) {
    throw new Error('見出しが違います / Unexpected header');
  }
}

export function setup() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  locked(book, () => {
    if (book.getSheetByName(TAB)) {
      book.toast('既存のタブには変更を加えません / Tab already exists', 'FSRS');
      return;
    }
    const sheet = book.insertSheet(TAB);
    const rows = sheet.getMaxRows() - 1;
    sheet.getRange(1, 1, 1, HEADER.length).setValues([HEADER])
      .setBackground('#16324F').setFontColor('#FFFFFF').setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setColumnWidths(1, 8, 160);
    sheet.setColumnWidth(6, 100);
    sheet.getRange(2, 1, rows, 3).setNumberFormat('@');
    sheet.getRange(2, 1, DEMO.length, 3).setValues(DEMO);
    const rule = SpreadsheetApp.newDataValidation()
      .requireValueInList(RATINGS, true).setAllowInvalid(false).build();
    sheet.getRange(2, 4, rows, 1).setDataValidation(rule).setBackground('#E8F4F0');
    for (const col of [5, 8]) sheet.getRange(2, col, rows, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
    sheet.hideColumns(9);
    sheet.getRange(2, 4).activate();
    book.toast('D列で評価してください / Choose a rating in column D', 'FSRS');
  });
}

function record(book, sheet, n, expected) {
  locked(book, () => {
    verify(sheet);
    if (n < 2) return;
    const cells = sheet.getRange(n, 1, 1, HEADER.length);
    const row = cells.getValues()[0];
    if (row[3] === '' || (expected !== undefined && row[3] !== expected)) return;
    if (cells.getFormulas()[0].some(Boolean)) throw new Error('数式を含む行です / Formulas are not supported');
    const ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    if (ids.filter(([id]) => id === row[0]).length !== 1) {
      throw new Error('IDが重複しています / Duplicate ID');
    }
    const output = planReview(row, new Date());
    // Locks coordinate scripts, not people. Check for intervening edits too.
    if (JSON.stringify(cells.getValues()[0]) !== JSON.stringify(row) || cells.getFormulas()[0].some(Boolean)) {
      throw new Error('処理中に行が変更されました / Row changed; retry');
    }
    sheet.getRange(n, 4, 1, output.length).setValues([output]);
  });
}

// Only a single dropdown edit is an instruction to review. Pasting a block,
// clearing a cell, opening the sheet and editing unrelated tabs do not grade.
export function edit(e) {
  if (!e || !e.range || !e.value) return;
  const r = e.range;
  if (r.getNumRows() !== 1 || r.getNumColumns() !== 1 || r.getColumn() !== 4 || r.getRow() < 2) return;
  const sheet = r.getSheet();
  if (sheet.getName() === TAB) record(e.source, sheet, r.getRow(), e.value);
}

export function reviewSelected() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const r = book.getActiveRange();
  if (!r || r.getNumRows() !== 1) throw new Error('1行だけ選択してください / Select one row');
  record(book, r.getSheet(), r.getRow());
}

// Read-only navigation: oldest due first, then unseen items in sheet order.
export function nextCard() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheetByName(TAB);
  verify(sheet);
  const count = sheet.getLastRow() - 1;
  const rows = count > 0 ? sheet.getRange(2, 1, count, 5).getValues() : [];
  const now = Date.now();
  let unseen = 0, best = 0, oldest = Infinity;
  rows.forEach(([id, prompt, answer, pending, due], i) => {
    if (!id || prompt === '' || answer === '' || pending !== '') return;
    if (due === '' && !unseen) unseen = i + 2;
    if (due instanceof Date && +due <= now && +due < oldest) {
      best = i + 2;
      oldest = +due;
    }
  });
  if (!best && !unseen) {
    book.toast('期限到来・新規のカードはありません / Nothing due or new', 'FSRS');
    return;
  }
  sheet.activate();
  sheet.getRange(best || unseen, 2).activate();
}
