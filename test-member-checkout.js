/* ============================================================
   Sreenidhi Ascend — check-out popup checks
   ============================================================
   A member who is already checked in never sees the form again:
   the page reads their session document back and shows it as a
   read-only popup. Two things have to hold. The popup must show
   what was actually logged on the way in, and the row that goes
   to the sheet must be built from those same values rather than
   from whatever is sitting in the form. Run with:

       node test-member-checkout.js

   No framework, no runner — it either prints OK or throws.
   ============================================================ */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// ── A DOM stand-in, just rich enough for the popup ────────────

function fakeElement(tag) {
  return {
    tag: tag,
    style: {},
    className: '',
    textContent: '',
    children: [],
    value: '',
    classList: {
      names: new Set(),
      add(n) { this.names.add(n); },
      remove(n) { this.names.delete(n); },
      contains(n) { return this.names.has(n); },
    },
    append(...nodes) { this.children.push(...nodes); },
    addEventListener() {},
    focus() {},
    querySelector: () => null,
    // The popup clears the list by assigning an empty string.
    set innerHTML(v) { assert.strictEqual(v, '', 'innerHTML is only ever cleared'); this.children = []; },
    get innerHTML() { return ''; },
  };
}

const elements = new Map();
const byId = (id) => {
  if (!elements.has(id)) elements.set(id, fakeElement(id));
  return elements.get(id);
};

const sandbox = {
  console: { log() {}, error() {} },
  document: { getElementById: byId, createElement: fakeElement, addEventListener() {} },
  localStorage: { getItem: () => null, setItem() {} },
  location: { search: '' },
  Date: Date,
  clearInterval() {},
  setInterval: () => 0,
  URLSearchParams: URLSearchParams,
  cancelAnimationFrame() {},
};
vm.createContext(sandbox);

// `const DOM` and `let activeSession` are lexical, so they never land on the
// sandbox object — hand them out from inside the script's own scope instead.
const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
vm.runInContext(
  source +
    '\n;globalThis.__app = {' +
    '  DOM: DOM, openScanner, closeScanner,' +
    '  cacheDOMReferences: cacheDOMReferences,' +
    '  showCheckoutPopup: showCheckoutPopup,' +
    '  buildPayload: buildPayload,' +
    '  formFields: formFields,' +
    '  setActiveSession: (s) => { activeSession = s; },' +
    '};',
  sandbox
);

const app = sandbox.__app;
app.cacheDOMReferences();

// ── The popup shows the session, not the form ─────────────────

const session = {
  id: 'sess1',
  name: 'Rahul Sharma',
  branch: 'CSE',
  rollNumber: '21B91A0501',
  phone: '9876543210',
  role: 'Software Lead',
  purpose: 'Smart India Hackathon',
  clientTime: new Date(2026, 0, 15, 10, 5, 0).getTime(),
};

// Whatever is in the form must not leak into the popup.
app.DOM.inputName.value = 'Somebody Else';
app.DOM.inputRoll.value = '99Z99Z9999';

app.setActiveSession(session);
app.showCheckoutPopup();

const rows = app.DOM.checkoutDetails.children.map((row) => {
  const [label, value] = row.children;
  return [label.textContent, value.textContent];
});

assert.deepStrictEqual(
  rows.map((r) => r[0]),
  ['Name', 'Branch', 'Roll Number', 'Phone', 'Incubation Centre Role', 'Purpose', 'Checked In At'],
  'every field the member filled in is shown, in check-in order'
);
assert.deepStrictEqual(
  rows.slice(0, 6).map((r) => r[1]),
  ['Rahul Sharma', 'CSE', '21B91A0501', '9876543210', 'Software Lead', 'Smart India Hackathon'],
  'values come from the session document, not from the form inputs'
);
assert.match(rows[6][1], /^10:05\s?AM$/, 'the check-in time is shown as a wall clock');

assert.ok(app.DOM.checkoutOverlay.classList.contains('active'), 'the popup is opened');
assert.strictEqual(app.DOM.mainCard.style.display, 'none', 'the form stays hidden behind it');
assert.strictEqual(app.DOM.gateCard.style.display, 'none', 'the scan gate stays hidden behind it');

// Nothing in the popup is an input the member could edit.
app.DOM.checkoutDetails.children.forEach((row) => {
  row.children.forEach((cell) => {
    assert.ok(
      cell.tag === 'dt' || cell.tag === 'dd',
      'popup rows are description text, never form controls — found <' + cell.tag + '>'
    );
  });
});

// ── A session written before purpose was stored skips that row ─

app.setActiveSession({ ...session, purpose: '' });
app.showCheckoutPopup();
assert.deepStrictEqual(
  app.DOM.checkoutDetails.children.map((row) => row.children[0].textContent),
  ['Name', 'Branch', 'Roll Number', 'Phone', 'Incubation Centre Role', 'Checked In At'],
  'an empty purpose is left out rather than shown as a blank row'
);

// ── The sheet row is built from the session on the way out ────

const out = app.buildPayload('CHECK-OUT', session);
assert.strictEqual(out.action, 'CHECK-OUT');
assert.strictEqual(out.name, 'Rahul Sharma', 'the check-out row carries the checked-in name');
assert.strictEqual(out.rollNumber, '21B91A0501', 'not the roll number left in the form');
assert.strictEqual(out.purpose, '', 'purpose belongs to the visit, so it is not repeated on the way out');
assert.strictEqual(out.verificationMethod, 'QR');

const into = app.buildPayload('CHECK-IN', {
  name: 'Asha Rao', branch: 'IT', rollNumber: '21B91A1234',
  phone: '9000000000', role: 'Member', purpose: 'Robotics build',
});
assert.strictEqual(into.purpose, 'Robotics build', 'the purpose is recorded on the way in');

// ── formFields still reads the form, for the check-in path ────

Object.assign(app.DOM.inputName, { value: '  Asha Rao  ' });
Object.assign(app.DOM.inputRoll, { value: ' 21B91A1234 ' });
Object.assign(app.DOM.inputPurpose, { value: ' Robotics build ' });
const typed = app.formFields();
assert.strictEqual(typed.name, 'Asha Rao', 'form values are trimmed');
assert.strictEqual(typed.rollNumber, '21B91A1234');
assert.strictEqual(typed.purpose, 'Robotics build');

console.log('OK — check-out popup checks passed');

async function cancelPendingCamera() {
  let grant;
  let stops = 0;
  sandbox.navigator = {
    mediaDevices: { getUserMedia: () => new Promise(resolve => { grant = resolve; }) },
  };
  const opening = app.openScanner();
  app.closeScanner();
  grant({ getTracks: () => [{ stop() { stops++; } }] });
  await opening;
  assert.strictEqual(stops, 1, 'late stream is released immediately');
  assert.strictEqual(app.DOM.scannerVideo.srcObject, null);
  assert(!app.DOM.scannerOverlay.classList.contains('active'));
  console.log('OK — cancelled camera stays closed');
}

cancelPendingCamera().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
