/* ============================================================
   Sreenidhi Ascend — Member Page Controller (app.js)
   ============================================================
   The member's half of the QR flow. A one-time QR shown on the
   Incubation Centre computer opens this page as `index.html?t=<token>`, and
   the token is spent the moment this page loads — not when the
   form is submitted — so a photographed code dies as soon as
   the person actually in the room scans it. Whoever claims the
   token then logs a check-in, or a check-out if they already
   have an open session.
   ============================================================ */

const AppConfig = {
  // These keys keep the old `club_` prefix on purpose. They name data already
  // sitting in members' browsers, so renaming them would silently empty every
  // saved form on the next visit. The prefix is storage, not wording.
  LS_KEYS: {
    name: 'club_name',
    branch: 'club_branch',
    rollNumber: 'club_rollNumber',
    phone: 'club_phone',
    role: 'club_role',
    lastCheckinTime: 'club_last_checkin_time',
  },

  TOAST_DURATION: 4000,

  SCAN_PROMPT: 'Scan the QR code on the Incubation Centre screen to log your attendance.',
  SPENT_PROMPT: 'This QR code has already been used. Scan the new one on the screen.',

  // Pure QR decoder, pulled in only when the camera opens and only on
  // browsers without a native one — it is 130 KB and most visits never
  // need it.
  JSQR_URL: 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js',
};

const DOM = {};

/** Session the member currently has open, or null. Refreshed on submit. */
let activeSession = null;

/** The `?t=` token from the QR, if this page was opened by a scan. */
let scanToken = null;
let tokenFailure = null;

// ──────────────────────────────────────────────────────────────
// INITIALIZATION
// ──────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  cacheDOMReferences();
  loadFromLocalStorage();
  bindEvents();
  updateCentreHours();
  setInterval(updateCentreHours, 15000);
  if (!db) {
    showGate("Attendance is unavailable. Check the network or ask the centre team for help.");
    DOM.btnScan.disabled = true;
    return;
  }

  scanToken = new URLSearchParams(location.search).get('t');

  const storedRoll = localStorage.getItem(AppConfig.LS_KEYS.rollNumber);
  if (storedRoll) {
    activeSession = await findActiveSession(storedRoll).catch(() => null);
  }

  if (!scanToken) {
    showGate(AppConfig.SCAN_PROMPT);
  } else if (!(await consumeToken(scanToken))) {
    showGate(tokenFailure || AppConfig.SPENT_PROMPT);
  } else if (activeSession) {
    // Already checked in: there is nothing left to fill in, so show what
    // Firestore holds and offer the one action that remains.
    showCheckoutPopup();
  } else {
    showForm();
  }
});

function updateCentreHours() {
  const h = Shared.HOURS;
  const clock = formatCentreTime;
  const now = new Date();
  const reason = getClosedReason(now);
  const end = getAutoCheckoutTime(now);
  document.getElementById('session-limit').textContent = reason || activeSession ? '' :
    'Check in now for a visit until ' + formatClockTime(end.getTime()) + '.';
  const minutes = now.getHours() * 60 + now.getMinutes();
  const next = minutes < h.open ? h.open : minutes < h.lunchStart ? h.lunchStart
    : minutes < h.lunchEnd ? h.lunchEnd : minutes < h.close ? h.close : h.open;
  document.getElementById('entry-state').textContent = reason ? reason.title : 'Open now';
  document.getElementById('centre-schedule').textContent =
    clock(h.open) + ' – ' + clock(h.lunchStart) + '  /  ' + clock(h.lunchEnd) + ' – ' + clock(h.close);
  document.getElementById('next-change').textContent =
    (reason ? 'Opens at ' : next === h.lunchStart ? 'Lunch starts at ' : 'Closes at ') + clock(next);
}

function cacheDOMReferences() {
  const ids = [
    'input-name', 'input-branch', 'input-roll', 'input-phone', 'input-role', 'input-purpose',
    'btn-action', 'gate-card', 'gate-text', 'main-card', 'status-bar', 'status-text',
    'purpose-group', 'active-session', 'checkin-time-display', 'countdown-timer',
    'countdown-label', 'toast-container', 'success-overlay', 'success-title',
    'success-desc', 'success-okay-btn', 'btn-scan', 'scanner-overlay',
    'scanner-video', 'scanner-canvas', 'scanner-status', 'scanner-cancel',
    'checkout-overlay', 'checkout-details', 'checkout-cancel', 'checkout-confirm',
  ];
  ids.forEach((id) => {
    // 'input-name' -> DOM.inputName
    const key = id.replace(/-(\w)/g, (_, c) => c.toUpperCase());
    DOM[key] = document.getElementById(id);
  });
}

// ──────────────────────────────────────────────────────────────
// LOCAL STORAGE (form prefill only — session state lives in Firestore)
// ──────────────────────────────────────────────────────────────

function loadFromLocalStorage() {
  const k = AppConfig.LS_KEYS;
  DOM.inputName.value = localStorage.getItem(k.name) || '';
  DOM.inputBranch.value = localStorage.getItem(k.branch) || '';
  DOM.inputRoll.value = (localStorage.getItem(k.rollNumber) || '').toUpperCase();
  DOM.inputPhone.value = localStorage.getItem(k.phone) || '';
  DOM.inputRole.value = localStorage.getItem(k.role) || 'Member';
}

function saveFieldToLocalStorage(fieldId, value) {
  const keyMap = {
    'input-name': AppConfig.LS_KEYS.name,
    'input-branch': AppConfig.LS_KEYS.branch,
    'input-roll': AppConfig.LS_KEYS.rollNumber,
    'input-phone': AppConfig.LS_KEYS.phone,
    'input-role': AppConfig.LS_KEYS.role,
  };
  if (keyMap[fieldId]) localStorage.setItem(keyMap[fieldId], value);
}

// ──────────────────────────────────────────────────────────────
// VIEW SWITCHING
// ──────────────────────────────────────────────────────────────

/** No usable token: tell the member to scan, and show their live session if any. */
function showGate(message) {
  updateCentreHours();
  DOM.gateText.textContent = message;
  DOM.gateCard.style.display = 'block';
  DOM.mainCard.style.display = 'none';
  DOM.checkoutOverlay.classList.remove('active');
  renderActiveSessionCard();
}

/** Token accepted: show the form, labelled for whichever action is next. */
function showForm() {
  DOM.gateCard.style.display = 'none';
  DOM.mainCard.style.display = 'block';
  DOM.activeSession.style.display = 'none';
  DOM.checkoutOverlay.classList.remove('active');
  stopCountdownTimer();
  applyMode(activeSession ? 'CHECK-OUT' : 'CHECK-IN');
}

/**
 * The check-out review popup. Every row is read from the session document
 * rather than from the form or localStorage, so it shows what was actually
 * logged on the way in — and shows it as text, so none of it can be edited
 * on the way out.
 */
function showCheckoutPopup() {
  DOM.gateCard.style.display = 'none';
  DOM.mainCard.style.display = 'none';
  DOM.activeSession.style.display = 'none';
  stopCountdownTimer();

  const rows = [
    ['Name', activeSession.name],
    ['Branch', activeSession.branch],
    ['Roll Number', activeSession.rollNumber],
    ['Phone', activeSession.phone],
    ['Incubation Centre Role', activeSession.role],
    ['Purpose', activeSession.purpose],
    ['Checked In At', formatClockTime(activeSession.clientTime)],
  ];

  DOM.checkoutDetails.innerHTML = '';
  rows.forEach(([label, value]) => {
    // Sessions written before purpose was stored have no such field, and a
    // blank row reads worse than no row.
    if (!value) return;

    const row = document.createElement('div');
    row.className = 'session-details__row';

    const dt = document.createElement('dt');
    dt.className = 'session-details__label';
    dt.textContent = label;

    const dd = document.createElement('dd');
    dd.className = 'session-details__value';
    dd.textContent = value;

    row.append(dt, dd);
    DOM.checkoutDetails.append(row);
  });

  DOM.checkoutOverlay.classList.add('active');
}

function closeCheckoutPopup() {
  DOM.checkoutOverlay.classList.remove('active');
  showGate(AppConfig.SCAN_PROMPT);
}

function applyMode(action) {
  const isCheckout = action === 'CHECK-OUT';

  DOM.btnAction.textContent = isCheckout ? 'Check-Out' : 'Check-In';
  DOM.btnAction.className = isCheckout ? 'btn btn--checkout' : 'btn btn--checkin';
  DOM.btnAction.dataset.action = action;

  // Purpose is asked on the way in, not on the way out.
  DOM.purposeGroup.style.display = isCheckout ? 'none' : 'block';

  DOM.statusBar.className = isCheckout ? 'status-bar status--in' : 'status-bar status--out';
  DOM.statusText.textContent = isCheckout ? 'Checked In' : 'Not Checked In';
}

function renderActiveSessionCard() {
  if (!activeSession) {
    DOM.activeSession.style.display = 'none';
    stopCountdownTimer();
    return;
  }

  DOM.activeSession.style.display = 'block';
  DOM.checkinTimeDisplay.textContent = formatClockTime(activeSession.clientTime);
  startCountdownTimer();
}

function formatClockTime(ms) {
  return new Date(ms).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
}

// ──────────────────────────────────────────────────────────────
// COUNTDOWN
// ──────────────────────────────────────────────────────────────

let countdownIntervalId = null;

function startCountdownTimer() {
  stopCountdownTimer();
  updateCountdownDisplay();
  countdownIntervalId = setInterval(updateCountdownDisplay, 1000);
}

function stopCountdownTimer() {
  clearInterval(countdownIntervalId);
  countdownIntervalId = null;
}

function updateCountdownDisplay() {
  if (!activeSession) return;

  const remainingMs = getAutoCheckoutTime(new Date(activeSession.clientTime)).getTime() - Date.now();

  if (remainingMs <= 0) {
    DOM.countdownTimer.textContent = '00:00:00';
    DOM.countdownLabel.textContent = '(Auto check-out imminent)';
    stopCountdownTimer();
    return;
  }

  const totalSec = Math.floor(remainingMs / 1000);
  const pad = (n) => String(n).padStart(2, '0');
  DOM.countdownTimer.textContent =
    pad(Math.floor(totalSec / 3600)) + ':' + pad(Math.floor((totalSec % 3600) / 60)) + ':' + pad(totalSec % 60);
  DOM.countdownLabel.textContent = '(Auto check-out in this time)';
}

// ──────────────────────────────────────────────────────────────
// EVENT BINDINGS
// ──────────────────────────────────────────────────────────────

function bindEvents() {
  // Roll numbers are stored, matched and written to the sheet in upper case,
  // so fold the letters as they are typed. Same length, so the caret holds.
  DOM.inputRoll.addEventListener('input', () => {
    const caret = DOM.inputRoll.selectionStart;
    DOM.inputRoll.value = DOM.inputRoll.value.toUpperCase();
    DOM.inputRoll.setSelectionRange(caret, caret);
  });

  [DOM.inputName, DOM.inputBranch, DOM.inputRoll, DOM.inputPhone, DOM.inputRole]
    .forEach((el) => {
      el.addEventListener('input', () => saveFieldToLocalStorage(el.id, el.value));
      el.addEventListener('change', () => saveFieldToLocalStorage(el.id, el.value));
    });

  DOM.btnAction.addEventListener('click', handleAction);

  DOM.successOkayBtn.addEventListener('click', () => {
    DOM.successOverlay.classList.remove('active');
    showGate(AppConfig.SCAN_PROMPT);
  });

  DOM.checkoutConfirm.addEventListener('click', handleCheckout);
  DOM.checkoutCancel.addEventListener('click', closeCheckoutPopup);

  DOM.btnScan.addEventListener('click', () => openScanner());
  document.getElementById('switch-camera').addEventListener('click', () => {
    const next = cameraFacing === 'environment' ? 'user' : 'environment';
    closeScanner();
    openScanner(next);
  });
  window.addEventListener('pagehide', closeScanner);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && DOM.scannerOverlay.classList.contains('active')) closeScanner();
  });
  DOM.scannerCancel.addEventListener('click', closeScanner);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (DOM.scannerOverlay.classList.contains('active')) closeScanner();
    else if (DOM.checkoutOverlay.classList.contains('active')) closeCheckoutPopup();
  });
}

// ──────────────────────────────────────────────────────────────
// CAMERA SCANNER
// ──────────────────────────────────────────────────────────────
//  A phone cannot be sent to its own camera app from a web page —
//  there is no URL scheme for "open the QR scanner" — so the scan
//  happens here instead, and members never have to leave the tab
//  to check out.

let scanStream = null;
let scanFrameId = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error('Could not load the QR decoder.'));
    document.head.appendChild(el);
  });
}

/**
 * Returns a function that reads one frame and gives back the decoded text,
 * or null. Prefers the browser's own decoder — on Android Chrome that means
 * nothing extra is downloaded at all — and falls back to jsQR for Safari.
 */
async function buildDecoder() {
  if ('BarcodeDetector' in window) {
    const formats = await BarcodeDetector.getSupportedFormats().catch(() => []);
    if (formats.includes('qr_code')) {
      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      return async () => {
        const [found] = await detector.detect(DOM.scannerVideo).catch(() => []);
        return found ? found.rawValue : null;
      };
    }
  }

  await loadScript(AppConfig.JSQR_URL);
  const ctx = DOM.scannerCanvas.getContext('2d', { willReadFrequently: true });

  return () => {
    const video = DOM.scannerVideo;
    if (!video.videoWidth) return null;

    DOM.scannerCanvas.width = video.videoWidth;
    DOM.scannerCanvas.height = video.videoHeight;
    ctx.drawImage(video, 0, 0);

    const frame = ctx.getImageData(0, 0, video.videoWidth, video.videoHeight);
    const result = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: 'dontInvert' });
    return result ? result.data : null;
  };
}

// Ignore late camera permissions and decodes after cancel, switch or page exit.
let scannerGeneration = 0;
let cameraFacing = 'environment';
async function openScanner(facing = 'environment') {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast('This browser cannot use the camera. Scan the code with your camera app instead.', 'error');
    return;
  }

  const generation = ++scannerGeneration;
  cameraFacing = facing;
  DOM.scannerStatus.textContent = 'Starting camera…';
  DOM.scannerOverlay.classList.add('active');
  DOM.scannerCancel.focus();

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facing } },
      audio: false,
    });
    if (generation !== scannerGeneration) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    scanStream = stream;
    DOM.scannerVideo.srcObject = stream;
    document.getElementById('switch-camera').hidden = false;
    await DOM.scannerVideo.play();

    if (generation !== scannerGeneration) return;
    const decode = await buildDecoder();
    if (generation !== scannerGeneration) return;
    DOM.scannerStatus.textContent = 'Point your camera at the code on the Incubation Centre screen.';
    scanLoop(decode, generation);
  } catch (err) {
    if (generation !== scannerGeneration) return;
    closeScanner();
    showToast(cameraErrorMessage(err), 'error');
  }
}

function scanLoop(decode, generation) {
  const tick = async () => {
    if (!scanStream || generation !== scannerGeneration) return;

    let text = null;
    try {
      text = await decode();
    } catch (err) {
      console.error('[Ascend] Decode error:', err);
    }

    if (generation !== scannerGeneration) return;
    if (text && handleScannedText(text)) return;

    scanFrameId = requestAnimationFrame(tick);
  };
  scanFrameId = requestAnimationFrame(tick);
}

/**
 * A scanned code is untrusted input, so nothing from it is ever navigated to
 * directly. We accept only a URL on this same origin, pull the token out of
 * it, and rebuild our own address — a poster in the corridor cannot use this
 * to send anybody somewhere else.
 * @returns {boolean} true if the code was ours and navigation has started
 */
function handleScannedText(text) {
  let token = null;
  try {
    const url = new URL(text, location.href);
    if (url.origin === location.origin) token = url.searchParams.get('t');
  } catch (err) {
    // Not a URL at all — some other QR code wandered into frame.
  }

  if (!token) {
    DOM.scannerStatus.textContent = 'That is not the Incubation Centre code. Try the one on the screen.';
    return false;
  }

  DOM.scannerStatus.textContent = 'Code found — opening…';
  closeScanner();
  location.href = 'index.html?t=' + encodeURIComponent(token);
  return true;
}

function closeScanner() {
  scannerGeneration++;
  document.getElementById('switch-camera').hidden = true;
  if (DOM.scannerOverlay.classList.contains('active')) DOM.btnScan.focus();
  cancelAnimationFrame(scanFrameId);
  scanFrameId = null;

  if (scanStream) {
    scanStream.getTracks().forEach((track) => track.stop());
    scanStream = null;
  }

  DOM.scannerVideo.srcObject = null;
  DOM.scannerOverlay.classList.remove('active');
}

function cameraErrorMessage(err) {
  if (err.name === 'NotAllowedError' || err.name === 'SecurityError') {
    return 'Camera permission denied. Allow it in your browser settings, or scan the code with your camera app.';
  }
  if (err.name === 'NotFoundError' || err.name === 'OverconstrainedError') {
    return 'No camera found on this device.';
  }
  return err.message || 'Could not start the camera.';
}

// ──────────────────────────────────────────────────────────────
// QR TOKEN
// ──────────────────────────────────────────────────────────────

/**
 * Spends the token. The read-then-delete runs in a transaction so that
 * two phones scanning the same code in the same second cannot both
 * succeed — exactly one wins, the other is told to scan the fresh code.
 * @returns {Promise<boolean>} true if this caller claimed the token
 */
async function consumeToken(token) {
  tokenFailure = null;
  try {
    const ref = db.collection('qr_tokens').doc(token);
    await db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) throw new Error('TOKEN_SPENT');
      tx.delete(ref);
    });
    return true;
  } catch (err) {
    if (err.message !== 'TOKEN_SPENT') tokenFailure = 'Could not check this code. Check your connection and scan the current code again.';
    return false;
  }
}

// ──────────────────────────────────────────────────────────────
// FORM VALIDATION
// ──────────────────────────────────────────────────────────────

function validateForm(needsPurpose) {
  const checks = [
    [DOM.inputName.value.trim(), DOM.inputName, 'Please enter your name.'],
    [DOM.inputBranch.value.trim(), DOM.inputBranch, 'Please select your branch.'],
    [DOM.inputRoll.value.trim(), DOM.inputRoll, 'Please enter your roll number.'],
    [/^\d{10}$/.test(DOM.inputPhone.value.trim()), DOM.inputPhone, 'Please enter a valid 10-digit phone number.'],
  ];

  if (needsPurpose) {
    checks.push([DOM.inputPurpose.value.trim(), DOM.inputPurpose, 'Please enter your purpose or notes.']);
  }

  for (const [ok, el, message] of checks) {
    if (!ok) {
      showToast(message, 'warning');
      el.focus();
      return false;
    }
  }
  return true;
}

/**
 * Blocks a second check-in inside an existing 3-hour window, so a single
 * visit cannot be logged as several.
 * @returns {string|null} an explanation if blocked, null if allowed
 */
function checkInCooldown() {
  const last = localStorage.getItem(AppConfig.LS_KEYS.lastCheckinTime);
  if (!last) return null;

  const lastDate = new Date(last);
  if (isNaN(lastDate.getTime())) return null;

  const remainingMs = getAutoCheckoutTime(lastDate).getTime() - Date.now();
  if (remainingMs <= 0) return null;

  const mins = Math.ceil(remainingMs / 60000);
  const timeMsg = mins >= 60 ? Math.floor(mins / 60) + ' hr ' + (mins % 60) + ' min' : mins + ' min';
  return 'You have already checked in today. Please wait ' + timeMsg + ' before checking in again.';
}

// ──────────────────────────────────────────────────────────────
// ACTION HANDLER
// ──────────────────────────────────────────────────────────────

/** Check-in from the form: work out which way this is going, then commit. */
async function handleAction() {
  const roll = DOM.inputRoll.value.trim().toUpperCase();

  // Firestore, not the button label, is the authority: the member may have
  // typed a different roll number since the page loaded.
  activeSession = roll ? await findActiveSession(roll).catch(() => null) : null;
  const action = activeSession ? 'CHECK-OUT' : 'CHECK-IN';
  applyMode(action);

  if (!validateForm(action === 'CHECK-IN')) return;

  await commitAttendance(action, formFields(), DOM.btnAction);
}

/** Check-out from the review popup: the details are already known. */
async function handleCheckout() {
  if (!activeSession) {
    closeCheckoutPopup();
    return;
  }
  await commitAttendance('CHECK-OUT', activeSession, DOM.checkoutConfirm);
}

/**
 * The one path that writes attendance, shared by the form and the review
 * popup so the college-hours check, the spent-token guard and the Firestore
 * write cannot drift apart between them.
 * @param {string} action        'CHECK-IN' or 'CHECK-OUT'
 * @param {object} fields        name/branch/rollNumber/phone/role/purpose
 * @param {HTMLElement} button   the control to show the loading state on
 */
async function commitAttendance(action, fields, button) {
  const closed = getClosedReason();
  if (closed) {
    showToast(closed.title + ' — ' + closed.detail, 'error');
    return;
  }

  if (action === 'CHECK-IN') {
    const blocked = checkInCooldown();
    if (blocked) {
      showToast(blocked, 'warning');
      return;
    }
  }

  setButtonLoading(button, true);

  // The token was already spent on arrival; this only stops a second
  // submission off one scan.
  if (!scanToken) {
    setButtonLoading(button, false);
    showGate(AppConfig.SPENT_PROMPT);
    showToast('QR code expired. Please scan the new code on the screen.', 'error');
    return;
  }

  const payload = buildPayload(action, fields);
  const clientTime = Date.now();

  try {
    if (action === 'CHECK-IN') {
      const session = {
        name: payload.name,
        branch: payload.branch,
        rollNumber: payload.rollNumber,
        phone: payload.phone,
        role: payload.role,
        // Stored so the check-out popup can read the visit back in full.
        purpose: payload.purpose,
        clientTime: clientTime,
      };
      // Named after the member rather than auto-generated, so a second
      // check-in — a stale lookup, a second device, a double tap — lands on
      // the same document and replaces it instead of adding a second row.
      const ref = db.collection('active_sessions').doc(sessionKey(session));
      await ref.set({
        ...session,
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      });
      localStorage.setItem(AppConfig.LS_KEYS.lastCheckinTime, new Date(clientTime).toISOString());
      // Keep it locally so the gate can show the countdown straight away.
      activeSession = { id: ref.id, ...session };
    } else {
      await db.collection('active_sessions').doc(activeSession.id).delete();
      activeSession = null;
    }
  } catch (err) {
    console.error('[Ascend] Firestore session write failed:', err);
    showToast('Could not update your session. Please tell an Incubation Centre lead.', 'error');
  }

  submitAttendance(payload).then((ok) => {
    if (!ok) showToast('Attendance could not be sent to the sheet.', 'error');
  });

  scanToken = null;
  setButtonLoading(button, false);
  DOM.checkoutOverlay.classList.remove('active');
  showSuccessPopup(action);
}

/** What the member typed into the form. */
function formFields() {
  return {
    name: DOM.inputName.value.trim(),
    branch: DOM.inputBranch.value.trim(),
    rollNumber: DOM.inputRoll.value.trim().toUpperCase(),
    phone: DOM.inputPhone.value.trim(),
    role: DOM.inputRole.value,
    purpose: DOM.inputPurpose.value.trim(),
  };
}

function buildPayload(action, fields) {
  const now = new Date();
  return {
    timestamp: now.toLocaleDateString('en-GB') + ', ' + now.toLocaleTimeString('en-US'),
    action: action,
    name: fields.name,
    branch: fields.branch,
    rollNumber: fields.rollNumber,
    phone: fields.phone,
    role: fields.role,
    // The purpose belongs to the visit, so it is written on the way in and
    // left off the check-out row.
    purpose: action === 'CHECK-IN' ? (fields.purpose || '') : '',
    verificationMethod: 'QR',
  };
}

// ──────────────────────────────────────────────────────────────
// SUCCESS POPUP
// ──────────────────────────────────────────────────────────────

function showSuccessPopup(action) {
  // Replaying the SVG animation means re-inserting the node.
  const svg = DOM.successOverlay.querySelector('.checkmark-svg');
  if (svg) svg.parentNode.replaceChild(svg.cloneNode(true), svg);

  DOM.successTitle.textContent = action === 'CHECK-IN' ? 'You have Checked In!' : 'You have Checked Out!';
  DOM.successDesc.textContent = 'Your attendance has been logged successfully.';
  DOM.successOverlay.classList.add('active');
}

// ──────────────────────────────────────────────────────────────
// BUTTON LOADING STATE
// ──────────────────────────────────────────────────────────────

function setButtonLoading(btn, isLoading) {
  btn.classList.toggle('loading', isLoading);
  btn.disabled = isLoading;
}

// ──────────────────────────────────────────────────────────────
// TOASTS
// ──────────────────────────────────────────────────────────────

function showToast(message, type = 'info') {
  const icons = { success: '✓', error: '✕', warning: '⚠', info: 'ℹ' };

  const toast = document.createElement('div');
  toast.className = 'toast toast--' + type;
  toast.innerHTML = '<span class="toast__icon">' + (icons[type] || icons.info) + '</span><span></span>';
  toast.lastElementChild.textContent = message;

  DOM.toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('removing');
    toast.addEventListener('animationend', () => toast.remove());
  }, AppConfig.TOAST_DURATION);
}
