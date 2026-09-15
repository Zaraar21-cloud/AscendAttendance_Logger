/* ============================================================
   Sreenidhi Ascend — sheet check-out routing
   ============================================================
   The auto sweep closes a session that may have started on an
   earlier day, so the row it has to update is not always on
   today's tab. Run with:

       node test-sheet-logging.js

   No framework, no runner — it either prints OK or throws.
   ============================================================ */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const TODAY = '2026-09-11';
const YESTERDAY = '2026-09-10';

const HEADER = ['Date', 'Name', 'Branch', 'Roll Number', 'Phone Number', 'Role',
  'Purpose / Notes', 'Check-In Time', 'Check-Out Time', 'Verification Method'];

// Columns as the sheet numbers them, minus one.
const PURPOSE = 6, CHECK_IN = 7, CHECK_OUT = 8, METHOD = 9;

/** The smallest stand-in for a Sheet that Code.gs actually touches. */
function fakeSheet() {
  // Starts bare: Code.gs writes the header itself on a tab it creates.
  const rows = [];
  return {
    rows: rows,
    appendRow: (r) => rows.push(r.slice()),
    getDataRange: () => ({ getValues: () => rows }),
    getRange: (r, c) => ({
      setValue: (v) => { rows[r - 1][c - 1] = v; },
      setFontWeight: () => {},
    }),
    setFrozenRows: () => {},
  };
}

/** Loads Code.gs with just enough Apps Script around it to run doPost. */
function loadScript(tabs) {
  const sandbox = {
    console,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (n) => tabs[n] || null,
        insertSheet: (n) => (tabs[n] = fakeSheet()),
      }),
    },
    // Only ever asked for today's tab name.
    Utilities: { formatDate: () => TODAY },
    Session: { getScriptTimeZone: () => 'Asia/Kolkata' },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ setMimeType: () => JSON.parse(text) }),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'Code.gs'), 'utf8'), sandbox);
  return (payload) => sandbox.doPost({ postData: { contents: JSON.stringify(payload) } });
}

const checkIn = (extra) => Object.assign({
  timestamp: '11/09/2026, 9:30:00 AM',
  action: 'CHECK-IN',
  name: 'Asha R', branch: 'CSE', rollNumber: '21B81A0501', phone: '9000000000',
  role: 'Software Lead', purpose: 'Drone build', verificationMethod: 'QR',
}, extra || {});

const autoOut = (extra) => Object.assign({
  timestamp: '11/09/2026, 12:20:00 PM',
  action: 'CHECK-OUT',
  name: 'Asha R', branch: 'CSE', rollNumber: '21B81A0501', phone: '9000000000',
  role: 'Software Lead',
  checkInDate: TODAY, checkInTime: '9:30:00 AM', purpose: 'Drone build',
  verificationMethod: 'Auto (Time Limit Reached)',
}, extra || {});

// ── Same day: the sweep closes the row it finds, it does not blank it ──
{
  const tabs = {};
  const post = loadScript(tabs);
  post(checkIn());
  post(autoOut());

  const rows = tabs[TODAY].rows;
  assert.strictEqual(rows.length, 2, 'the auto check-out must not add a second row');
  assert.strictEqual(rows[1][PURPOSE], 'Drone build', 'purpose survives the sweep');
  assert.strictEqual(rows[1][CHECK_IN], '9:30:00 AM', 'check-in time survives the sweep');
  assert.strictEqual(rows[1][CHECK_OUT], '12:20:00 PM', 'check-out time is written');
  assert.strictEqual(rows[1][METHOD], 'Auto (Time Limit Reached)', 'the sweep marks how it closed');
}

// ── Overnight: the row lives on the check-in day's tab ────────
{
  const tabs = {};
  const post = loadScript(tabs);
  tabs[YESTERDAY] = fakeSheet();
  tabs[YESTERDAY].appendRow(HEADER);
  tabs[YESTERDAY].appendRow(['10/09/2026', 'Asha R', 'CSE', '21B81A0501', '9000000000',
    'Software Lead', 'Drone build', '3:00:00 PM', '', 'QR']);

  post(autoOut({ checkInDate: YESTERDAY, checkInTime: '3:00:00 PM' }));

  const yRows = tabs[YESTERDAY].rows;
  assert.strictEqual(yRows.length, 2, 'yesterday keeps its single row');
  assert.strictEqual(yRows[1][PURPOSE], 'Drone build', 'purpose survives an overnight sweep');
  assert.strictEqual(yRows[1][CHECK_IN], '3:00:00 PM', 'check-in time survives an overnight sweep');
  assert.strictEqual(yRows[1][CHECK_OUT], '12:20:00 PM', 'the open session is finally closed');
  assert.strictEqual(tabs[TODAY].rows.length, 1, "today's tab gains nothing but its header");
}

// ── A tab that does not exist is never created to look in ─────
{
  const tabs = {};
  const post = loadScript(tabs);
  post(autoOut({ checkInDate: '2026-01-02' }));

  assert.deepStrictEqual(Object.keys(tabs), [TODAY], 'no tab is invented for a stale date');
  const rows = tabs[TODAY].rows;
  assert.strictEqual(rows[1][PURPOSE], 'Drone build', 'a fallback row still carries the purpose');
  assert.strictEqual(rows[1][CHECK_IN], '9:30:00 AM', 'a fallback row still carries the check-in time');
}

// ── The member's own QR check-out behaves exactly as before ───
{
  const tabs = {};
  const post = loadScript(tabs);
  post(checkIn());
  post({
    timestamp: '11/09/2026, 11:00:00 AM', action: 'CHECK-OUT',
    name: 'Asha R', branch: 'CSE', rollNumber: '21B81A0501', phone: '9000000000',
    role: 'Software Lead', purpose: '', verificationMethod: 'QR',
  });

  const rows = tabs[TODAY].rows;
  assert.strictEqual(rows.length, 2, 'a QR check-out still updates in place');
  assert.strictEqual(rows[1][PURPOSE], 'Drone build', 'purpose is not wiped by a QR check-out');
  assert.strictEqual(rows[1][CHECK_IN], '9:30:00 AM', 'check-in time is not wiped by a QR check-out');
  assert.strictEqual(rows[1][CHECK_OUT], '11:00:00 AM', 'check-out time is written');
  assert.strictEqual(rows[1][METHOD], 'QR', 'a QR check-out stays labelled QR');
}

// ── The sweep sends the sheet what it needs to find the row ───
{
  const sandbox = { window: {}, console, db: null, fetch: null };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'shared.js'), 'utf8'), sandbox);
  assert.strictEqual(sandbox.sheetDateKey(new Date(2026, 8, 1, 15, 0)), '2026-09-01', 'tab name is zero padded');
}

console.log('OK — sheet check-out routing');
