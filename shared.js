/* ============================================================
   Sreenidhi Ascend — Shared Logic (shared.js)
   ============================================================
   Loaded by both the member page (index.html) and the club
   computer's admin page (admin.html). Holds the pieces both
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

/** Club is open 9:00–12:20 and 13:00–16:10. */
function isWithinCollegeHours(date = new Date()) {
  const minutes = date.getHours() * 60 + date.getMinutes();
  const isMorning = minutes >= 9 * 60 && minutes < 12 * 60 + 20;
  const isAfternoon = minutes >= 13 * 60 && minutes < 16 * 60 + 10;
  return isMorning || isAfternoon;
}

/**
 * When a session that started at `checkinDate` must be closed:
 * three hours later, or the end of the current college block,
 * whichever comes first.
 */
function getAutoCheckoutTime(checkinDate) {
  const baseCheckout = new Date(checkinDate.getTime() + Shared.AUTO_CHECKOUT_LIMIT_MS);

  const noonBound = new Date(checkinDate);
  noonBound.setHours(12, 20, 0, 0);

  const afternoonBound = new Date(checkinDate);
  afternoonBound.setHours(16, 10, 0, 0);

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
// AUTO CHECK-OUT SWEEP
// ──────────────────────────────────────────────────────────────

let isSweeping = false;

/**
 * Closes every open session that has passed its auto-checkout time.
 * Run continuously by the admin page on the club computer.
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

      const payload = {
        timestamp: `${checkoutDate.toLocaleDateString('en-GB')}, ${checkoutDate.toLocaleTimeString('en-US')}`,
        action: 'CHECK-OUT',
        name: data.name || 'Unknown',
        branch: data.branch || '',
        rollNumber: data.rollNumber || 'Unknown',
        phone: data.phone || '',
        role: data.role || '',
        purpose: '',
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
