/* ============================================================
   Sreenidhi Ascend — check-in / check-out toast checks
   ============================================================
   The display announces arrivals and departures by watching
   Firestore document changes. Two things make that branchy:
   the very first snapshot is the room as it already stands and
   must stay silent, and the auto-checkout sweep can close many
   sessions at once, so the stack has to be capped. Run with:

       node test-toasts.js

   No framework, no runner — it either prints OK or throws.
   ============================================================ */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
const displayScript = html
  .split(/<script[^>]*>/)
  .find((block) => block.includes('Incubation Centre display'))
  .split('</script>')[0];

// ── Just enough DOM for the toast stack to be countable ───────

class FakeNode {
  constructor(tag) {
    this.tag = tag;
    this.className = '';
    this.children = [];
    this.parent = null;
    this.text = '';
    this.vars = {};
    this.classes = new Set();
    this.style = { setProperty: (k, v) => { this.vars[k] = v; } };
    this.classList = {
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      toggle: () => {},
    };
  }
  set textContent(v) { this.text = String(v); }
  get textContent() { return this.text; }
  set innerHTML(v) { if (!v) this.children = []; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  append(...kids) { kids.forEach((k) => { k.parent = this; this.children.push(k); }); }
  appendChild(kid) { this.append(kid); return kid; }
  prepend(kid) { kid.parent = this; this.children.unshift(kid); }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  addEventListener() {}
  focus() {}
  querySelector() { return null; }
}

const byId = new Map();
const document = {
  getElementById(id) {
    if (!byId.has(id)) byId.set(id, new FakeNode('div#' + id));
    return byId.get(id);
  },
  createElement: (tag) => new FakeNode(tag),
  addEventListener() {},
};

// ── Firestore stand-in: hand us the roster callback ───────────

let rosterCallback = null;

const db = {
  collection(name) {
    return {
      doc: () => ({
        id: 'tok1',
        async set() {},
        async delete() {},
        onSnapshot: () => () => {},
      }),
      onSnapshot(cb) {
        if (name === 'active_sessions') rosterCallback = cb;
        return () => {};
      },
    };
  },
};

// ── Hand-cranked clock ────────────────────────────────────────

let now = 0;
let pending = [];
let seq = 0;
const clock = {
  setTimeout(fn, ms) {
    const id = ++seq;
    pending.push({ id, at: now + (ms || 0), fn });
    return id;
  },
  clearTimeout(id) { pending = pending.filter((t) => t.id !== id); },
  setInterval: () => 0,
};

function advance(ms) {
  now += ms;
  const due = pending.filter((t) => t.at <= now).sort((a, b) => a.at - b.at);
  pending = pending.filter((t) => t.at > now);
  due.forEach((t) => t.fn());
}

const sandbox = {
  db,
  document,
  console: { log() {}, error() {} },
  localStorage: { getItem: () => null, setItem() {} },
  QRious: function () { return { value: '' }; },
  URL,
  location: { href: 'https://example.test/admin.html' },
  Date,
  Promise,
  setTimeout: clock.setTimeout,
  clearTimeout: clock.clearTimeout,
  setInterval: clock.setInterval,
  runAutoCheckoutSweep: () => {},
  getClosedReason: () => null,
  // Stubbed like the grouping above — the real filter is checked against
  // shared.js in test-shared.js; here it must only stay out of the way.
  dedupeSessions: (sessions) => sessions,
  groupSessionsByRole: (sessions) => [{ role: 'Member', heading: 'Members', members: sessions }],
  roleColor: () => '#6b5b95',
  loadCredentials: async () => ({}),
  browserRemembers: () => true,
  checkPassword: async () => true,
  rememberBrowser: () => {},
  forgetBrowser: () => {},
};
vm.createContext(sandbox);
vm.runInContext(displayScript, sandbox);

// ── Drive the roster listener ─────────────────────────────────

const member = (name, role) => ({
  data: () => ({ name, role, rollNumber: '21B81A0001', branch: 'AIML', clientTime: Date.now() }),
});

/** Fire a roster snapshot holding `docs`, reporting `changes`. */
function push(docs, changes) {
  rosterCallback({ empty: docs.length === 0, docs, docChanges: () => changes });
}

const stack = () => byId.get('toasts').children;
const toastText = (el) => el.children.map((c) => c.text || c.children.map((g) => g.text).join(' ')).join(' ');

(async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.ok(rosterCallback, 'the display subscribed to active_sessions');

  // ── The first snapshot is not news ───────────────────────────
  const alreadyIn = [member('Aarav Reddy', 'Software Lead'), member('Diya Sharma', 'Member')];
  push(alreadyIn, alreadyIn.map((doc) => ({ type: 'added', doc })));
  assert.strictEqual(stack().length, 0, 'a reload must not toast everybody already in the room');

  // ── A check-in is announced ──────────────────────────────────
  const kiran = member('Kiran Rao', 'Hardware Lead');
  push(alreadyIn.concat(kiran), [{ type: 'added', doc: kiran }]);
  assert.strictEqual(stack().length, 1, 'a check-in raises one toast');
  assert.match(toastText(stack()[0]), /Kiran Rao/, 'the toast names the member');
  assert.match(toastText(stack()[0]), /Checked in/, 'the toast says it was a check-in');
  assert.match(toastText(stack()[0]), /Hardware Lead/, 'the toast carries the role');
  assert.strictEqual(stack()[0].vars['--accent'], '#0091ea', 'check-ins use the blue accent');

  // ── A check-out is announced, and reads differently ──────────
  push(alreadyIn, [{ type: 'removed', doc: kiran }]);
  assert.strictEqual(stack().length, 2, 'a check-out raises its own toast');
  assert.match(toastText(stack()[0]), /Checked out/, 'the newest toast is the check-out');
  assert.strictEqual(stack()[0].vars['--accent'], '#f0533c', 'check-outs use the coral accent');

  // ── A 'modified' change is not an arrival or a departure ─────
  push(alreadyIn, [{ type: 'modified', doc: alreadyIn[0] }]);
  assert.strictEqual(stack().length, 2, 'an edited session raises no toast');

  // ── The sweep closing a full room cannot bury the screen ─────
  const crowd = ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => member(n, 'Member'));
  push([], crowd.map((doc) => ({ type: 'removed', doc })));
  const cap = Number(displayScript.match(/const MAX_TOASTS = (\d+);/)[1]);
  assert.strictEqual(stack().length, cap, 'the stack is capped at MAX_TOASTS');
  assert.match(toastText(stack()[0]), /\bF\b/, 'the newest toast survives the cap');

  // ── Toasts retire themselves ─────────────────────────────────
  const life = Number(displayScript.match(/const TOAST_MS = (\d+);/)[1]);
  advance(life + 1);
  assert.ok(stack().every((t) => t.classes.has('toast--leaving')), 'expired toasts animate out');
  // The removal is a second timer scheduled by the first, so crank again.
  advance(1000);
  assert.strictEqual(stack().length, 0, 'every toast clears itself off the screen');

  console.log('OK — check-in / check-out toast checks passed');
})();
