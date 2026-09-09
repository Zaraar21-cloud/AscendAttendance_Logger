/* ============================================================
   Sreenidhi Ascend — QR token rotation checks
   ============================================================
   The display must keep exactly one live code at all times: it
   mints on boot, mints again when a member spends one, and
   rotates the code away on a timer so a photograph of the
   screen stops working. Getting that wrong either leaves two
   valid codes alive at once — which is the hole the rotation
   exists to close — or spins minting forever. Run with:

       node test-qr-rotation.js

   No framework, no runner — it either prints OK or throws.
   ============================================================ */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// ── Pull the display's inline script out of the page ──────────

const html = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
const displayScript = html
  .split(/<script[^>]*>/)
  .find((block) => block.includes('Incubation Centre display'))
  .split('</script>')[0];

// ── A Firestore stand-in that records what the display does ───

const live = new Map();       // token id -> document data
const watchers = new Map();   // token id -> snapshot callback
let minted = 0;

function tokenRef(id) {
  return {
    id: id,
    async set(data) {
      live.set(id, data);
      minted += 1;
    },
    async delete() {
      live.delete(id);
      const cb = watchers.get(id);
      if (cb) cb({ exists: false });
    },
    onSnapshot(cb) {
      watchers.set(id, cb);
      return () => watchers.delete(id);
    },
  };
}

const db = {
  collection(name) {
    assert.ok(
      name === 'qr_tokens' || name === 'active_sessions',
      'display touched an unexpected collection: ' + name
    );
    return {
      doc: (id) => tokenRef(id || 'tok' + (live.size + minted + 1)),
      // The roster listener is never fired; the display only has to survive
      // registering it.
      onSnapshot: () => () => {},
    };
  },
};

/** Spend the current code the way a member's phone does. */
function spendToken(id) {
  live.delete(id);
  const cb = watchers.get(id);
  assert.ok(cb, 'no watcher on the live token ' + id);
  cb({ exists: false });
}

// ── Hand-cranked clock, so rotation is testable without waiting ─

let now = 0;
let pending = [];
let timerSeq = 0;

const clock = {
  setTimeout(fn, ms) {
    const id = ++timerSeq;
    pending.push({ id: id, at: now + ms, fn: fn });
    return id;
  },
  clearTimeout(id) {
    pending = pending.filter((t) => t.id !== id);
  },
  // The auto-checkout sweep is another file's job; swallow it here.
  setInterval: () => 0,
};

/** Run every timer due within `ms`, then let their promises settle. */
async function advance(ms) {
  now += ms;
  const due = pending.filter((t) => t.at <= now).sort((a, b) => a.at - b.at);
  pending = pending.filter((t) => t.at > now);
  for (const t of due) {
    t.fn();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  }
}

// ── Boot the display with everything else stubbed out ──────────

const element = () => ({
  style: {},
  classList: { add() {}, remove() {}, toggle() {} },
  addEventListener() {},
  focus() {},
  querySelector: () => null,
  set textContent(v) {},
  get textContent() { return ''; },
  set innerHTML(v) {},
  value: '',
});

const sandbox = {
  db: db,
  console: { log() {}, error() {} },
  // The background dot-field animation registers a DOMContentLoaded hook we
  // have no interest in firing.
  document: { getElementById: element, createElement: element, addEventListener() {} },
  localStorage: {
    store: new Map(),
    getItem(k) { return this.store.has(k) ? this.store.get(k) : null; },
    setItem(k, v) { this.store.set(k, String(v)); },
  },
  QRious: function () { return { value: '' }; },
  // mintToken builds the member URL the QR points at.
  URL: URL,
  location: { href: 'https://example.test/admin.html' },
  Date: Date,
  Promise: Promise,
  setTimeout: clock.setTimeout,
  clearTimeout: clock.clearTimeout,
  setInterval: clock.setInterval,
  runAutoCheckoutSweep: () => {},
  // shared.js: the display asks it whether to blur the code.
  getClosedReason: () => null,
  // admin-auth.js: pretend this browser signed in previously.
  loadCredentials: async () => ({}),
  browserRemembers: () => true,
  checkPassword: async () => true,
  rememberBrowser: () => {},
  forgetBrowser: () => {},
};
vm.createContext(sandbox);
vm.runInContext(displayScript, sandbox);

/** Ids of every code Firestore still considers valid. */
const liveIds = () => [...live.keys()];

(async () => {
  // The boot IIFE signs in and starts the display; let its awaits settle.
  for (let i = 0; i < 20; i++) await Promise.resolve();

  assert.strictEqual(liveIds().length, 1, 'boot puts exactly one code up');
  const first = liveIds()[0];

  // ── Spending a code replaces it, and only once ───────────────
  spendToken(first);
  for (let i = 0; i < 20; i++) await Promise.resolve();

  assert.strictEqual(liveIds().length, 1, 'a spent code is replaced by exactly one new code');
  const second = liveIds()[0];
  assert.notStrictEqual(second, first, 'the replacement is a different code');
  assert.strictEqual(live.has(first), false, 'the spent code is gone from Firestore');

  // ── An unspent code rotates away on the timer ────────────────
  // `const` at the top of the display script is lexical, so it never lands on
  // the sandbox object — read the knob from the source instead.
  const declared = displayScript.match(/const TOKEN_LIFETIME_MS = ([^;]+);/);
  assert.ok(declared, 'the display declares a rotation lifetime');
  const lifetime = vm.runInNewContext(declared[1]);
  assert.ok(lifetime > 0, 'the rotation lifetime is a positive number of ms');

  await advance(lifetime - 1);
  assert.deepStrictEqual(liveIds(), [second], 'the code is still valid just before its lifetime');

  await advance(2);
  assert.strictEqual(liveIds().length, 1, 'rotation leaves exactly one code live');
  const third = liveIds()[0];
  assert.notStrictEqual(third, second, 'rotation puts up a different code');
  assert.strictEqual(
    live.has(second),
    false,
    'the rotated-away code is deleted — this is what kills a photograph of the screen'
  );

  // A rotated code must be unusable, not merely off-screen.
  assert.strictEqual(watchers.has(second), false, 'the old code is no longer watched');

  // ── Rotation keeps rotating, and never doubles up ────────────
  for (let i = 0; i < 5; i++) {
    await advance(lifetime);
    assert.strictEqual(liveIds().length, 1, 'still exactly one code live after rotation ' + (i + 1));
  }

  // ── Spending mid-cycle does not leave the old timer minting ──
  const beforeSpend = liveIds()[0];
  spendToken(beforeSpend);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await advance(lifetime);
  assert.strictEqual(
    liveIds().length,
    1,
    'a spend followed by a rotation still leaves exactly one code — no stale timer minting a second'
  );

  console.log('OK — QR token rotation checks passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
