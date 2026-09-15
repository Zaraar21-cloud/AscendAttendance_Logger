/* ============================================================
   Sreenidhi Ascend — Shared Logic (shared.js)
   ============================================================
   Loaded by both the member page (index.html) and the
   Incubation Centre computer's admin page (admin.html). Holds
   the pieces both
   need: the college-hours / 3-hour session bounds, the Google
   Sheets dispatcher, and the auto-checkout sweep.

   Expects a global `db` (Firestore) and `window.AppSecrets`.
   ============================================================ */

const Shared = {
  APPS_SCRIPT_URL: (window.AppSecrets && window.AppSecrets.appsScriptUrl) || '',

  /** Maximum session length before the sweep closes it (3 hours). */
  AUTO_CHECKOUT_LIMIT_MS: 3 * 60 * 60 * 1000,
};

// ──────────────────────────────────────────────────────────────
// TIME CONSTRAINTS
// ──────────────────────────────────────────────────────────────

/**
 * Incubation Centre hours as minutes past midnight: open 9:00–12:20, shut for
 * lunch, open again 13:10–16:10. Every other time rule on both pages
 * reads these, so the member page, the display and the sweep cannot drift.
 */
Shared.HOURS = {
  open: 9 * 60,
  lunchStart: 12 * 60 + 20,
  lunchEnd: 13 * 60 + 10,
  close: 16 * 60 + 10,
};

/** 790 -> '1:10 PM'. */
function formatCentreTime(minutes) {
  const d = new Date();
  d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}

/**
 * Why attendance cannot be logged right now, or null while the room is
 * open. The display blurs its QR over this and the member page refuses a
 * scan with it, so the screen never invites a scan that would bounce.
 * @returns {{title: string, detail: string}|null}
 */
function getClosedReason(date = new Date()) {
  const minutes = date.getHours() * 60 + date.getMinutes();
  const H = Shared.HOURS;

  if (minutes >= H.lunchStart && minutes < H.lunchEnd) {
    return {
      title: 'Lunch Time',
      detail: 'Please check in at ' + formatCentreTime(H.lunchEnd) + '.',
    };
  }

  if (minutes < H.open || minutes >= H.close) {
    return {
      title: 'Outside College Hours',
      detail: 'The Incubation Centre logs attendance from ' + formatCentreTime(H.open) +
        ' to ' + formatCentreTime(H.close) + '. Please come back at ' +
        formatCentreTime(H.open) + '.',
    };
  }

  return null;
}

function isWithinCollegeHours(date = new Date()) {
  return getClosedReason(date) === null;
}

/**
 * When a session that started at `checkinDate` must be closed:
 * three hours later, or the end of the current college block,
 * whichever comes first.
 */
function getAutoCheckoutTime(checkinDate) {
  const baseCheckout = new Date(checkinDate.getTime() + Shared.AUTO_CHECKOUT_LIMIT_MS);

  const noonBound = new Date(checkinDate);
  noonBound.setHours(0, Shared.HOURS.lunchStart, 0, 0);

  const afternoonBound = new Date(checkinDate);
  afternoonBound.setHours(0, Shared.HOURS.close, 0, 0);

  if (checkinDate < noonBound) {
    return baseCheckout > noonBound ? noonBound : baseCheckout;
  }
  return baseCheckout > afternoonBound ? afternoonBound : baseCheckout;
}

// ──────────────────────────────────────────────────────────────
// GOOGLE SHEETS SUBMISSION
// ──────────────────────────────────────────────────────────────

async function submitAttendance(payload) {
  if (!Shared.APPS_SCRIPT_URL) {
    console.warn('[Ascend] Apps Script URL not configured — payload:', payload);
    return false;
  }

  try {
    await fetch(Shared.APPS_SCRIPT_URL, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    // no-cors responses are opaque; Apps Script returns 200 on a good doPost.
    return true;
  } catch (err) {
    console.error('[Ascend] Submission error:', err);
    return false;
  }
}

// ──────────────────────────────────────────────────────────────
// ROSTER GROUPING
// ──────────────────────────────────────────────────────────────

/**
 * Heading order for the Incubation Centre roster, matching the Incubation Centre Role dropdown
 * on the member page. A role that is not listed — an older value, or one
 * added to the dropdown and not here — sorts to the bottom rather than
 * disappearing.
 */
Shared.ROLE_ORDER = [
  'Advisory Board', 'Operation Lead', 'IIC', 'Hardware Lead', 'Software Lead',
  'Branding & Media', 'Startup & Incubation', 'Research & Development',
  'Expo & Initiative', 'Community Lead', 'Campus Outreach Lead', 'Member',
];

/**
 * One accent colour per role, so a glance at the Incubation Centre display tells
 * you which teams are in without reading a single name. Hues are spaced
 * around the wheel rather than shaded by seniority — neighbouring roles
 * in the list must not read as the same colour from across the room.
 * Anything unlisted falls back to the muted brand purple, which is also
 * what plain Members get.
 */
Shared.ROLE_COLORS = {
  'Advisory Board': '#7c3aed',
  'Operation Lead': '#4f46e5',
  'IIC': '#b45309',
  'Hardware Lead': '#dc2626',
  'Software Lead': '#0091ea',
  'Branding & Media': '#d81b60',
  'Startup & Incubation': '#4d7c0f',
  'Research & Development': '#0891b2',
  'Expo & Initiative': '#ea580c',
  'Community Lead': '#059669',
  'Campus Outreach Lead': '#0d9488',
  'Member': '#6b5b95',
};

/** Accent colour for a role, falling back to the muted brand purple. */
function roleColor(role) {
  return Shared.ROLE_COLORS[role] || '#6b5b95';
}

/**
 * Who a session belongs to. The same name, branch and roll number is the
 * same person, so two rows carrying all three are one member checked in
 * twice, not two members. A check-in names its document after this, which
 * is what stops a second check-in creating a second row; the roster filters
 * on it too, for rows written before that was true. Slashes are not legal
 * in a Firestore document id.
 */
function sessionKey(data) {
  return ['name', 'branch', 'rollNumber']
    .map((field) => ((data[field] || '').trim().toLowerCase()))
    .join('|')
    .replace(/\//g, '-');
}

/** Repeat check-ins by one person collapsed to their earliest. */
function dedupeSessions(sessions) {
  const seen = new Set();
  return sessions.filter((data) => {
    const key = sessionKey(data);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Buckets open sessions under their role, in dropdown order.
 * @returns {{role: string, heading: string, members: object[]}[]}
 */
function groupSessionsByRole(sessions) {
  const byRole = new Map();

  sessions.forEach((data) => {
    const role = ((data.role || '').trim()) || 'Member';
    if (!byRole.has(role)) byRole.set(role, []);
    byRole.get(role).push(data);
  });

  const rank = (role) => {
    const i = Shared.ROLE_ORDER.indexOf(role);
    return i === -1 ? Shared.ROLE_ORDER.length : i;
  };

  return [...byRole.keys()]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((role) => {
      const members = byRole.get(role);
      // 'Software Lead' -> 'Software Leads'. Roles that are not a countable
      // noun ('Branding & Media', 'IIC') are left exactly as written.
      const heading = members.length > 1 && /(Lead|Member)$/.test(role) ? role + 's' : role;
      return { role: role, heading: heading, members: members };
    });
}

// ──────────────────────────────────────────────────────────────
// AUTO CHECK-OUT SWEEP
// ──────────────────────────────────────────────────────────────

/**
 * The tab a given day's rows live on: 'yyyy-MM-dd', matching how the Apps
 * Script names each day's sheet.
 */
function sheetDateKey(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

let isSweeping = false;

/**
 * Closes every open session that has passed its auto-checkout time.
 * Run continuously by the admin page on the Incubation Centre computer.
 * @returns {Promise<string[]>} roll numbers that were swept out
 */
async function runAutoCheckoutSweep() {
  if (isSweeping) return [];
  isSweeping = true;

  const sweptRolls = [];

  try {
    const snapshot = await db.collection('active_sessions').get();

    const jobs = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      const checkoutDate = getAutoCheckoutTime(new Date(data.clientTime));
      if (Date.now() < checkoutDate.getTime()) return;

      sweptRolls.push(data.rollNumber || 'Unknown');

      const checkinDate = new Date(data.clientTime);

      const payload = {
        timestamp: `${checkoutDate.toLocaleDateString('en-GB')}, ${checkoutDate.toLocaleTimeString('en-US')}`,
        action: 'CHECK-OUT',
        name: data.name || 'Unknown',
        branch: data.branch || '',
        rollNumber: data.rollNumber || 'Unknown',
        phone: data.phone || '',
        role: data.role || '',
        // The sweep only runs while the display is open, so a session that
        // ran past its limit after closing time is swept the next morning —
        // its check-in row is in an earlier day's tab. These three tell the
        // sheet where that row is, and what to write if it is gone.
        checkInDate: sheetDateKey(checkinDate),
        checkInTime: checkinDate.toLocaleTimeString('en-US'),
        purpose: data.purpose || '',
        verificationMethod: 'Auto (Time Limit Reached)',
      };

      jobs.push(
        submitAttendance(payload).then(() =>
          db.collection('active_sessions').doc(docSnap.id).delete()
        )
      );
    });

    await Promise.all(jobs);
  } catch (err) {
    console.error('[Ascend] Auto sweep error:', err);
  } finally {
    isSweeping = false;
  }

  return sweptRolls;
}

// ──────────────────────────────────────────────────────────────
// ACTIVE SESSION LOOKUP
// ──────────────────────────────────────────────────────────────

/**
 * The open session for a roll number, or null. This — not
 * localStorage — is what decides whether a scan checks you in or
 * out, so a cleared browser or a second device still behaves.
 */
async function findActiveSession(rollNumber) {
  const snapshot = await db
    .collection('active_sessions')
    .where('rollNumber', '==', rollNumber)
    .limit(1)
    .get();

  if (snapshot.empty) return null;
  const doc = snapshot.docs[0];
  return { id: doc.id, ...doc.data() };
}
