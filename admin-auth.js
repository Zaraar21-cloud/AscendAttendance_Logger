/* ============================================================
   Sreenidhi Ascend — Admin Gate (admin-auth.js)
   ============================================================
   Shared by the Incubation Centre display and the password reset page.

   READ THIS BEFORE TRUSTING IT. The app has no server: the
   credential record lives in Firestore and is checked here, in
   the browser. Anyone who can open DevTools can read the record
   and skip the check, and the Firestore rules cannot tell an
   admin apart from anyone else. This gate stops a passer-by
   opening the display and fiddling with it. It is not access
   control. The real fix is Firebase Authentication — see the
   note at the bottom of README.md.

   The password is never stored anywhere in plain text: what
   Firestore holds is a PBKDF2-SHA256 hash and a random salt,
   computed with the browser's own WebCrypto.

   Expects a global `db` (Firestore).
   ============================================================ */

const AdminAuth = {
  DEFAULT_USERNAME: 'admin',
  DEFAULT_PASSWORD: 'admin',

  // Cost of one guess. High enough to be felt in a loop, low enough
  // that unlocking the display stays instant.
  ITERATIONS: 210000,

  // Remembers *which* credential this browser was unlocked against, not
  // merely that it was unlocked — so changing the password on the reset
  // page logs every other machine out on its next load.
  LS_KEY: 'ascend_admin_unlocked_hash',
};

function authDoc() {
  return db.collection('admin_config').doc('auth');
}

// ──────────────────────────────────────────────────────────────
// HASHING (WebCrypto — no library)
// ──────────────────────────────────────────────────────────────

const toB64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function hashPassword(password, saltB64, iterations) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: fromB64(saltB64), iterations: iterations, hash: 'SHA-256' },
    key,
    256
  );

  return toB64(bits);
}

function newSalt() {
  return toB64(crypto.getRandomValues(new Uint8Array(16)));
}

/** Length-independent compare, so timing says nothing about the hash. */
function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ──────────────────────────────────────────────────────────────
// CREDENTIAL RECORD
// ──────────────────────────────────────────────────────────────

/**
 * The stored credential, seeding it with admin / admin the first time
 * anybody opens the display on a fresh project.
 */
async function loadCredentials() {
  const snap = await authDoc().get();
  if (snap.exists) return snap.data();

  const seeded = await buildCredentials(AdminAuth.DEFAULT_USERNAME, AdminAuth.DEFAULT_PASSWORD);
  await authDoc().set(seeded);
  return seeded;
}

async function buildCredentials(username, password) {
  const salt = newSalt();
  return {
    username: username,
    salt: salt,
    iterations: AdminAuth.ITERATIONS,
    hash: await hashPassword(password, salt, AdminAuth.ITERATIONS),
  };
}

async function checkPassword(cred, username, password) {
  if (username.trim().toLowerCase() !== (cred.username || '').toLowerCase()) return false;
  const attempt = await hashPassword(password, cred.salt, cred.iterations);
  return constantTimeEquals(attempt, cred.hash);
}

async function saveCredentials(username, password) {
  const cred = await buildCredentials(username, password);
  await authDoc().set(cred);
  return cred;
}

// ──────────────────────────────────────────────────────────────
// PER-BROWSER MEMORY
// ──────────────────────────────────────────────────────────────

function rememberBrowser(cred) {
  try {
    localStorage.setItem(AdminAuth.LS_KEY, cred.hash);
  } catch (err) {
    // Private mode, or storage disabled — the display simply asks again.
    console.warn('[Ascend] Could not remember this browser:', err);
  }
}

function browserRemembers(cred) {
  try {
    return localStorage.getItem(AdminAuth.LS_KEY) === cred.hash;
  } catch (err) {
    return false;
  }
}

function forgetBrowser() {
  try {
    localStorage.removeItem(AdminAuth.LS_KEY);
  } catch (err) {
    /* nothing to forget */
  }
}
