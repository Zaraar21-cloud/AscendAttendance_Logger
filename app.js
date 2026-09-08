/* ============================================================
   Sreenidhi Ascend — Member Page Controller (app.js)
   ============================================================
   The member's half of the QR flow. A one-time QR shown on the
   club computer opens this page as `index.html?t=<token>`.
   Consuming that token logs a check-in, or a check-out if the
   member already has an open session.
   ============================================================ */

const AppConfig = {
  LS_KEYS: {
    name: 'club_name',
    branch: 'club_branch',
    rollNumber: 'club_rollNumber',
    phone: 'club_phone',
    role: 'club_role',
    lastCheckinTime: 'club_last_checkin_time',
  },

  TOAST_DURATION: 4000,

  SCAN_PROMPT: 'Scan the QR code on the club room screen to log your attendance.',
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

// ──────────────────────────────────────────────────────────────
// INITIALIZATION
// ──────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  cacheDOMReferences();
  loadFromLocalStorage();
  bindEvents();

  scanToken = new URLSearchParams(location.search).get('t');

  const storedRoll = localStorage.getItem(AppConfig.LS_KEYS.rollNumber);
  if (storedRoll) {
    activeSession = await findActiveSession(storedRoll).catch(() => null);
  }

  if (!scanToken) {
    showGate(AppConfig.SCAN_PROMPT);
  } else if (!(await tokenExists(scanToken))) {
    showGate(AppConfig.SPENT_PROMPT);
  } else {
    showForm();
  }
});

function cacheDOMReferences() {
  const ids = [
    'input-name', 'input-branch', 'input-roll', 'input-phone', 'input-role', 'input-purpose',
    'btn-action', 'gate-card', 'gate-text', 'main-card', 'status-bar', 'status-text',
    'purpose-group', 'active-session', 'checkin-time-display', 'countdown-timer',
    'countdown-label', 'toast-container', 'success-overlay', 'success-title',
    'success-desc', 'success-okay-btn', 'btn-scan', 'scanner-overlay',
    'scanner-video', 'scanner-canvas', 'scanner-status', 'scanner-cancel',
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
  DOM.inputRoll.value = localStorage.getItem(k.rollNumber) || '';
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
  DOM.gateText.textContent = message;
  DOM.gateCard.style.display = 'block';
  DOM.mainCard.style.display = 'none';
  renderActiveSessionCard();
}

/** Token accepted: show the form, labelled for whichever action is next. */
function showForm() {
  DOM.gateCard.style.display = 'none';
  DOM.mainCard.style.display = 'block';
  DOM.activeSession.style.display = 'none';
  stopCountdownTimer();
  applyMode(activeSession ? 'CHECK-OUT' : 'CHECK-IN');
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
  DOM.checkinTimeDisplay.textContent = new Date(activeSession.clientTime)
    .toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  startCountdownTimer();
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

  DOM.btnScan.addEventListener('click', openScanner);
  DOM.scannerCancel.addEventListener('click', closeScanner);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && DOM.scannerOverlay.classList.contains('active')) closeScanner();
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

async function openScanner() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast('This browser cannot use the camera. Scan the code with your camera app instead.', 'error');
    return;
  }

  DOM.scannerStatus.textContent = 'Starting camera…';
  DOM.scannerOverlay.classList.add('active');

  try {
    scanStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    DOM.scannerVideo.srcObject = scanStream;
    await DOM.scannerVideo.play();

    const decode = await buildDecoder();
    DOM.scannerStatus.textContent = 'Point your camera at the code on the club room screen.';
    scanLoop(decode);
  } catch (err) {
    closeScanner();
    showToast(cameraErrorMessage(err), 'error');
  }
}

function scanLoop(decode) {
  const tick = async () => {
    if (!scanStream) return;

    let text = null;
    try {
      text = await decode();
    } catch (err) {
      console.error('[Ascend] Decode error:', err);
    }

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
    DOM.scannerStatus.textContent = 'That is not the club code — try the one on the club room screen.';
    return false;
  }

  DOM.scannerStatus.textContent = 'Code found — opening…';
  closeScanner();
  location.href = 'index.html?t=' + encodeURIComponent(token);
  return true;
}

function closeScanner() {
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

async function tokenExists(token) {
  try {
    const doc = await db.collection('qr_tokens').doc(token).get();
    return doc.exists;
  } catch (err) {
    console.error('[Ascend] Token lookup failed:', err);
    return false;
  }
}

/**
 * Spends the token. The read-then-delete runs in a transaction so that
 * two phones scanning the same code in the same second cannot both
 * succeed — exactly one wins, the other is told to scan the fresh code.
 * @returns {Promise<boolean>} true if this caller claimed the token
 */
async function consumeToken(token) {
  const ref = db.collection('qr_tokens').doc(token);
  try {
    await db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) throw new Error('TOKEN_SPENT');
      tx.delete(ref);
    });
    return true;
  } catch (err) {
    if (err.message !== 'TOKEN_SPENT') console.error('[Ascend] Token consume failed:', err);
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

async function handleAction() {
  const roll = DOM.inputRoll.value.trim();

  // Firestore, not the button label, is the authority: the member may have
  // typed a different roll number since the page loaded.
  activeSession = roll ? await findActiveSession(roll).catch(() => null) : null;
  const action = activeSession ? 'CHECK-OUT' : 'CHECK-IN';
  applyMode(action);

  if (!validateForm(action === 'CHECK-IN')) return;

  if (!isWithinCollegeHours()) {
    showToast('Attendance can only be logged between 9:00 AM – 12:20 PM and 1:00 PM – 4:10 PM.', 'error');
    return;
  }

  if (action === 'CHECK-IN') {
    const blocked = checkInCooldown();
    if (blocked) {
      showToast(blocked, 'warning');
      return;
    }
  }

  setButtonLoading(DOM.btnAction, true);

  if (!(await consumeToken(scanToken))) {
    setButtonLoading(DOM.btnAction, false);
    showGate(AppConfig.SPENT_PROMPT);
    showToast('QR code expired. Please scan the new code on the screen.', 'error');
    return;
  }

  const payload = buildPayload(action);
  const clientTime = Date.now();

  try {
    if (action === 'CHECK-IN') {
      const ref = await db.collection('active_sessions').add({
        name: payload.name,
        branch: payload.branch,
        rollNumber: payload.rollNumber,
        phone: payload.phone,
        role: payload.role,
        clientTime: clientTime,
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      });
      localStorage.setItem(AppConfig.LS_KEYS.lastCheckinTime, new Date(clientTime).toISOString());
      // Keep it locally so the gate can show the countdown straight away.
      activeSession = { id: ref.id, clientTime: clientTime };
    } else {
      await db.collection('active_sessions').doc(activeSession.id).delete();
      activeSession = null;
    }
  } catch (err) {
    console.error('[Ascend] Firestore session write failed:', err);
    showToast('Could not update your session. Please tell a club lead.', 'error');
  }

  submitAttendance(payload).then((ok) => {
    if (!ok) showToast('Attendance could not be sent to the sheet.', 'error');
  });

  scanToken = null;
  setButtonLoading(DOM.btnAction, false);
  showSuccessPopup(action);
}

function buildPayload(action) {
  const now = new Date();
  return {
    timestamp: now.toLocaleDateString('en-GB') + ', ' + now.toLocaleTimeString('en-US'),
    action: action,
    name: DOM.inputName.value.trim(),
    branch: DOM.inputBranch.value.trim(),
    rollNumber: DOM.inputRoll.value.trim(),
    phone: DOM.inputPhone.value.trim(),
    role: DOM.inputRole.value,
    purpose: action === 'CHECK-IN' ? DOM.inputPurpose.value.trim() : '',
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
