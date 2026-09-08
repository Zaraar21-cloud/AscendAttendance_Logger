/* ============================================================
   Sreenidhi Ascend — session window checks
   ============================================================
   The only genuinely branchy logic in the app is when a session
   is allowed to start and when it must be closed. Run with:

       node test-shared.js

   No framework, no runner — it either prints OK or throws.
   ============================================================ */

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

// shared.js is a browser script: give it the globals it reaches for.
const sandbox = { window: {}, console, db: null, fetch: null };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(require('path').join(__dirname, 'shared.js'), 'utf8'), sandbox);

const { isWithinCollegeHours, getAutoCheckoutTime, groupSessionsByRole } = sandbox;

/** A Date today at the given wall-clock time. */
const at = (h, m) => new Date(2026, 0, 15, h, m, 0, 0);
const hhmm = (d) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');

// ── College hours: 09:00–12:20 and 13:00–16:10 ────────────────
assert.strictEqual(isWithinCollegeHours(at(8, 59)), false, 'before opening');
assert.strictEqual(isWithinCollegeHours(at(9, 0)), true, 'morning opens at 09:00');
assert.strictEqual(isWithinCollegeHours(at(12, 19)), true, 'morning runs to 12:19');
assert.strictEqual(isWithinCollegeHours(at(12, 20)), false, 'lunch gap starts at 12:20');
assert.strictEqual(isWithinCollegeHours(at(13, 0)), true, 'afternoon opens at 13:00');
assert.strictEqual(isWithinCollegeHours(at(16, 9)), true, 'afternoon runs to 16:09');
assert.strictEqual(isWithinCollegeHours(at(16, 10)), false, 'after closing');

// ── Auto-checkout: 3 hours, clipped to the end of the block ───
assert.strictEqual(hhmm(getAutoCheckoutTime(at(9, 0))), '12:00', '3h fits inside the morning block');
assert.strictEqual(hhmm(getAutoCheckoutTime(at(10, 0))), '12:20', '3h overruns the morning, clipped to 12:20');
assert.strictEqual(hhmm(getAutoCheckoutTime(at(13, 0))), '16:00', '3h fits inside the afternoon block');
assert.strictEqual(hhmm(getAutoCheckoutTime(at(14, 0))), '16:10', '3h overruns the afternoon, clipped to 16:10');
assert.strictEqual(hhmm(getAutoCheckoutTime(at(12, 30))), '15:30', 'past noon uses the afternoon bound');

// ── Roster grouping: dropdown order, plurals, unknown roles last ──
const grouped = groupSessionsByRole([
  { name: 'A', role: 'Member' },
  { name: 'B', role: 'Software Lead' },
  { name: 'C', role: 'Ghost Role' },
  { name: 'D', role: 'Software Lead' },
  { name: 'E', role: '' },
  { name: 'F', role: 'Branding & Media' },
]);

// Arrays come back from the vm sandbox's own realm, so compare as strings
// rather than with deepStrictEqual, which also checks the prototype.
const names = (g) => g.members.map((m) => m.name).join(',');

assert.strictEqual(
  grouped.map((g) => g.heading).join('|'),
  'Software Leads|Branding & Media|Members|Ghost Role',
  'roles follow dropdown order, unknown last; only Lead/Member pluralise'
);
assert.strictEqual(names(grouped[0]), 'B,D', 'check-in order kept inside a group');
assert.strictEqual(names(grouped[2]), 'A,E', 'a blank role counts as Member');

console.log('OK — session window and roster grouping checks passed');
