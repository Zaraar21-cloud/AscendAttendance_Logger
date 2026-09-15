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

const { isWithinCollegeHours, getClosedReason, getAutoCheckoutTime, groupSessionsByRole,
  roleColor, sessionKey, dedupeSessions } = sandbox;

// `Shared` is a top-level `const` in shared.js, so it lands in the context's
// lexical scope rather than on the sandbox object. Ask the context for it.
const Shared = vm.runInContext('Shared', sandbox);

/** A Date today at the given wall-clock time. */
const at = (h, m) => new Date(2026, 0, 15, h, m, 0, 0);
const hhmm = (d) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');

// ── College hours: 09:00–12:20 and 13:10–16:10 ────────────────
assert.strictEqual(isWithinCollegeHours(at(8, 59)), false, 'before opening');
assert.strictEqual(isWithinCollegeHours(at(9, 0)), true, 'morning opens at 09:00');
assert.strictEqual(isWithinCollegeHours(at(12, 19)), true, 'morning runs to 12:19');
assert.strictEqual(isWithinCollegeHours(at(12, 20)), false, 'lunch gap starts at 12:20');
assert.strictEqual(isWithinCollegeHours(at(13, 9)), false, 'lunch gap runs to 13:09');
assert.strictEqual(isWithinCollegeHours(at(13, 10)), true, 'afternoon opens at 13:10');
assert.strictEqual(isWithinCollegeHours(at(16, 9)), true, 'afternoon runs to 16:09');
assert.strictEqual(isWithinCollegeHours(at(16, 10)), false, 'after closing');

// ── Closed-hours notice: what the display blurs the code behind ──
assert.strictEqual(getClosedReason(at(11, 0)), null, 'open hours have no notice');
assert.strictEqual(getClosedReason(at(12, 30)).title, 'Lunch Time', 'lunch is named as lunch');
assert.match(getClosedReason(at(12, 30)).detail, /1:10 ?\s?PM/, 'lunch points at the reopening time');
assert.strictEqual(getClosedReason(at(7, 0)).title, 'Outside College Hours', 'before opening');
assert.strictEqual(getClosedReason(at(18, 0)).title, 'Outside College Hours', 'after closing');

// ── Auto-checkout: 3 hours, clipped to the end of the block ───
assert.strictEqual(hhmm(getAutoCheckoutTime(at(9, 0))), '12:00', '3h fits inside the morning block');
assert.strictEqual(hhmm(getAutoCheckoutTime(at(10, 0))), '12:20', '3h overruns the morning, clipped to 12:20');
assert.strictEqual(hhmm(getAutoCheckoutTime(at(13, 10))), '16:10', '3h from the afternoon open runs into the close');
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

// ── Member identity: same name, branch and roll is the same person ──
// This is both the roster filter and the Firestore document id a check-in
// writes to, so a false match hides a real member and a false miss puts one
// on the display twice.
const member = (name, branch, roll) => ({ name: name, branch: branch, rollNumber: roll });

assert.strictEqual(
  sessionKey(member(' Rahul Sharma ', 'CSE', '21B91A0501')),
  sessionKey(member('rahul sharma', 'cse', '21b91a0501')),
  'spacing and case do not make a second person'
);
assert.notStrictEqual(
  sessionKey(member('Rahul Sharma', 'CSE', '21B91A0501')),
  sessionKey(member('Rahul Sharma', 'ECE', '21B91A0501')),
  'same name, different branch is a different person'
);
assert.notStrictEqual(
  sessionKey(member('Rahul Sharma', 'CSE', '21B91A0501')),
  sessionKey(member('Rahul Sharma', 'CSE', '21B91A0502')),
  'same name, different roll number is a different person'
);
assert.ok(!sessionKey(member('A/B', 'CSE', '21B91A0501')).includes('/'), 'no slash in a document id');

const deduped = dedupeSessions([
  { ...member('Rahul Sharma', 'CSE', '21B91A0501'), clientTime: 1, role: 'Software Lead' },
  { ...member('rahul sharma ', 'cse', '21b91a0501'), clientTime: 2, role: 'Software Lead' },
  { ...member('Rahul Sharma', 'ECE', '21B91A0501'), clientTime: 3, role: 'Software Lead' },
  { ...member('Diya Sharma', 'CSE', '21B91A0777'), clientTime: 4, role: 'Member' },
]);
assert.strictEqual(deduped.length, 3, 'the repeat check-in is dropped, the namesake is kept');
assert.strictEqual(deduped[0].clientTime, 1, 'the earliest check-in is the one kept');
assert.strictEqual(
  groupSessionsByRole(deduped)[0].members.length, 2,
  'the Software Lead card shows the two real people, not three rows'
);

// ── Role colours: one per role, none repeated ───────────────
// The display tells roles apart by colour alone, so a role added to the
// dropdown without a colour, or two roles sharing one, is a real bug.
Shared.ROLE_ORDER.forEach((role) =>
  assert.ok(Shared.ROLE_COLORS[role], 'no colour for role: ' + role)
);
const colors = Shared.ROLE_ORDER.map(roleColor);
assert.strictEqual(new Set(colors).size, colors.length, 'two roles share a colour');
assert.strictEqual(roleColor('Some Unlisted Role'), '#6b5b95', 'unlisted role falls back');

console.log('OK — session window, roster grouping, dedupe and role colour checks passed');
