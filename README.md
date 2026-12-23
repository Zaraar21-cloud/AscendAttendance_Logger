<div align="center">

<img src="ascend-logo.png" alt="Sreenidhi Ascend" width="110" />

# College Incubation Centre Attendance Logger

Attendance for the Sreenidhi Ascend Incubation Centre, replacing the paper register.
Members scan a single use QR code shown on the Incubation Centre computer, and each visit is
written into a Google Sheet.

[Current live version](https://ascend-attendance-logger.web.app/)

![Vanilla JS](https://img.shields.io/badge/Vanilla_JS-ES6%2B-f7df1e?style=flat-square&logo=javascript&logoColor=black)
![Firebase](https://img.shields.io/badge/Firebase-Hosting_%2B_Firestore-ffca28?style=flat-square&logo=firebase&logoColor=black)
![Apps Script](https://img.shields.io/badge/Google_Apps_Script-Backend-4285f4?style=flat-square&logo=google&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-6b5b95?style=flat-square)

</div>

## Member check-in

![Ascend check-in showing the QR scanner button, centre hours and automatic check-out time](docs/preview.webp)

[Desktop](docs/desktop.webp) · [Mobile](docs/mobile.webp)

The member page shows whether the centre is open and when a visit would end. At 10:30 AM, the three-hour limit would run into lunch, so the page shows **12:20 PM**. The afternoon session starts at **1:10 PM**.

Choose **Scan QR code** and point the camera at the centre display. Switch cameras if needed, or cancel with Escape. Cancelling also releases the camera if the browser grants permission after the scanner closes.

The preview uses a sample clock. The [live app](https://ascend-attendance-logger.web.app/) may show the earlier layout.

## Overview

The Incubation Centre computer runs a display page showing a QR code. A member scans it,
fills in their details once, and is checked in. Scanning again brings up those
same details, read only, with a single check-out button.
Every code works exactly one time and only for about thirty seconds: the moment
somebody uses it, or the moment it goes stale, the display replaces it with a
new one.

There is nothing to install and no account to create. The whole thing is static
HTML, CSS and JavaScript with no build step, hosted on Firebase, using Firestore
for live session state and a Google Apps Script endpoint to append rows to a
Google Sheet.

## How it works

```
   Incubation Centre computer (admin.html)   Member phone (index.html?t=...)
   ======================================   ===============================

   mints a token   ------> QR ---- scan ---->  page opens with the token
        ^                                                |
        |                                    token is spent immediately,
        |                                    inside a Firestore transaction
        |                                                |
        +---- token document deleted <-------------------+
        |     display mints the next one                 |
        |                                        fills in the form
        |                                                |
        |                                         checked in, or out if
        |                                         that roll number already
        |                                         has an open session
        |
        +---- or nobody scans for thirty seconds, and the display
              retires the code and puts up a fresh one
```

Spending the token is a read then delete inside a transaction, so if two phones
scan the same code at the same moment, exactly one of them wins. The other is
told to scan the fresh code now on screen.

A member who already has an open session never sees the form again. The page
reads their session document back and shows it as a read-only popup — name,
branch, roll number, phone, Incubation Centre role, purpose and the time they checked in —
with one check-out button. Nothing on the way out is re-typed, so a check-out
row can never disagree with the check-in row it closes. That is why the purpose
note is stored on the session document and not only sent to the sheet.

The token is spent when the member's page loads, not when they press the button.
That matters: it means a code stops working the instant the person standing in
front of the screen scans it, rather than staying live for however long they take
to fill in the form. The cost is that reloading the member page after a scan
needs a fresh scan.

The display also retires an unscanned code on a timer, set by `TOKEN_LIFETIME_MS`
in `admin.html`. Without it a photograph of the screen keeps working until
somebody happens to use it, which is long enough to send to a friend who is not
in the room. Shortening it makes a forwarded screenshot less useful and makes
genuine scans expire more often between pointing the camera and tapping the link,
so it is a knob to tune against how the room actually behaves.

Members can scan with their phone camera app, or press **Scan QR Code** on the
page to open the camera without leaving the browser. The second option exists
because checking out otherwise means hunting for the camera app. A web page
cannot launch the phone's own QR scanner, since no URL scheme exists for it, so
the scanner is built into the page. Where the browser provides `BarcodeDetector`
it is used directly, and jsQR is loaded on demand only where it is not.

A scanned code is treated as untrusted input. The page never navigates to
whatever it decodes. It accepts only a URL on its own origin, reads the token
parameter out of it, and rebuilds its own address, so a QR code posted anywhere
else cannot redirect anybody.

## Session rules

All time logic lives in `shared.js` and is shared by both pages.

| Rule | Value |
| :--- | :--- |
| Logging allowed | 09:00 to 12:20, and 13:10 to 16:10 |
| Maximum session | 3 hours |
| Auto checkout | 3 hours after check in, or the end of the current block (12:20 or 16:10), whichever comes first |
| Repeat check in | Blocked while the previous 3 hour window is still running |
| Outside those hours | The display blurs the QR code and shows why, and the member page refuses the scan |

The auto checkout sweep runs on the Incubation Centre computer once a minute. Sessions close
automatically only while the display page is open, so it needs to stay up
through Incubation Centre hours.

## Pages

| Path | Purpose |
| :--- | :--- |
| `/` | Member page. Scan gate, check in form, check out review popup, live countdown. |
| `/admin.html` | Incubation Centre display. Sign in, QR code, live roster, auto checkout sweep. |
| `/resetpassword` | Change the display username and password. |

## Why QR instead of GPS

An earlier version verified presence with browser geolocation. Indoors it needed
large accuracy tolerances to work at all, which made the radius check close to
meaningless, and it could be spoofed from the browser console in one line. A code
that is physically on a screen in the room, that stops working the moment it is
used, and that expires within seconds either way, is a better signal that
somebody actually walked in.

## Project structure

| File | Role |
| :--- | :--- |
| `index.html` | Member page structure and Firebase bootstrap |
| `app.js` | Member flow: token spending, camera scanner, session state, submission |
| `admin.html` | Incubation Centre display: sign in gate, QR code and rotation, roster, sweep |
| `admin-auth.js` | PBKDF2 credential check shared by the display and the reset page |
| `resetpassword.html` | Password change form, served at `/resetpassword` |
| `shared.js` | Time windows, Google Sheets dispatch, auto checkout sweep |
| `styles.css` | Claymorphism design system and brand palette |
| `dotfield.js` | Animated dot field background |
| `borderglow.js` | Cursor reactive border glow for inputs and buttons |
| `Code.gs` | Google Apps Script backend, pasted into the Sheet's script editor |
| `firestore.rules` | Firestore security rules |
| `config.example.js` | Configuration template, copied to `config.js` |
| `test-shared.js` | Session window checks, run with `node test-shared.js` |
| `test-qr-rotation.js` | QR rotation checks, run with `node test-qr-rotation.js` |
| `test-member-checkout.js` | Check-out popup checks, run with `node test-member-checkout.js` |

## Firestore collections

| Collection | Contents |
| :--- | :--- |
| `qr_tokens` | One document per live QR code. Created by the display, deleted when spent or when it expires. |
| `active_sessions` | One document per member currently checked in, including what they typed on the way in. |
| `admin_config/auth` | Display username, PBKDF2 hash, salt and iteration count. |

## Setup

**1. Clone and configure**

```bash
git clone https://github.com/Zaraar21-cloud/College-Club-Attendance-Logger.git
cd College-Club-Attendance-Logger
cp config.example.js config.js
```

Fill in `config.js`:

* `firebase`, from Firebase Console, Project settings, Your apps, Web app
* `appsScriptUrl`, filled in after step 2

`config.js` is git ignored. Leave it that way.

**2. Set up the Google Sheet backend**

Create a Google Sheet, open Extensions then Apps Script, paste in `Code.gs`, and
deploy it as a Web app with "Execute as" set to Me and "Who has access" set to
Anyone. Copy the resulting `/exec` URL into `appsScriptUrl` in `config.js`.

**3. Configure hosting**

`firebase.json` is git ignored, since it carries deployment specifics. Create it
with the following, which points at the rules file, keeps code out of the browser
cache, and routes `/resetpassword`:

```json
{
  "hosting": {
    "public": ".",
    "ignore": ["firebase.json", "**/.*", "**/.*/**", "**/node_modules/**", "test-*.js"],
    "rewrites": [
      { "source": "/resetpassword", "destination": "/resetpassword.html" }
    ],
    "headers": [
      { "source": "/", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] },
      { "source": "**/*.@(html|js|css)", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] },
      { "source": "**/*.@(png|jpg|jpeg|svg|ico|webp)", "headers": [{ "key": "Cache-Control", "value": "max-age=604800" }] }
    ]
  },
  "firestore": { "rules": "firestore.rules" }
}
```

Both dot patterns are needed. `**/.*` matches dot-prefixed *file names*, so it
hides `.git` itself but not `.git/objects/...`, whose names are ordinary — without
`**/.*/**` the whole repository history is uploaded and served publicly.

The cache headers matter. No filename in this project is content hashed, so
without them Firebase serves HTML and JavaScript with a one hour lifetime and
members keep running old code after a deploy.

**4. Deploy**

```bash
firebase login
firebase deploy --only firestore:rules
firebase deploy --only hosting
```

Hosting serves the project root, so `config.js` ships with the deploy even
though it is git ignored.

**5. Run the Incubation Centre display**

Open `/admin.html` on the Incubation Centre computer. The first time a browser opens it, it
asks for a username and password. The defaults are `admin` and `admin` until you
change them, which you should do before the Incubation Centre uses this.

That browser is then remembered and will not ask again. Change the password at
`/resetpassword`, which requires the current password first. Changing it signs
every other Incubation Centre computer out, and each is asked once more on its next load.

Leave the display open and full screen through Incubation Centre hours.

**6. Run locally**

```bash
python -m http.server 8000
```

The member page is at `http://localhost:8000` and the display at
`http://localhost:8000/admin.html`. The camera scanner and the password hashing
both need a secure context, which `localhost` counts as. The QR code encodes a
URL relative to wherever the display is served from, so a phone can only scan a
locally served code if it can reach that host.

## Tests

```bash
node test-shared.js
node test-qr-rotation.js
node test-member-checkout.js
node test-sheet-logging.js
node test-toasts.js
```

The member checks also simulate a delayed camera permission. The last two scripts cover sheet routing and visit notifications.

The first covers the session window boundaries: when logging is allowed, and
where the three hour limit gets clipped to the end of a college block.

The second runs the display's token logic against a fake Firestore and a
hand-cranked clock, and checks the invariant the whole scheme rests on: exactly
one code is live at any moment, whether the last one was spent or expired.

The third runs the member page against a stand-in DOM and checks the check-out
popup: that it lists every field the member filled in, that those values come
from the session document rather than from the form, that none of them is a
control anybody could edit, and that the row sent to the sheet is built from
the same source.

## Security

Worth stating plainly, because it is easy to get wrong.

**Everything in `config.js` is public once deployed.** This is a client side
app, so the browser downloads the Firebase configuration and anyone can read it
with developer tools. Keeping the file out of the repository stops forks
inheriting this Incubation Centre's project. It is not access control.

What actually helps:

* **`firestore.rules`** is the only real boundary on the database. Deploy it. The
  default test mode rules leave the whole project world writable.
* **API key restrictions.** In Google Cloud Console, under Credentials, restrict
  the Firebase browser key by HTTP referrer to your hosting domain.
* **`qr_tokens` can be fetched by id but never listed.** That rule is doing real
  work. The token id is a twenty character random string, so the only practical
  way to learn the live code is to look at the screen. Relaxing it to a plain
  `allow read` would let anyone read the current token from anywhere, and the QR
  code would mean nothing.

Known limits, stated honestly:

* **The display sign in is a deterrent, not access control.** There is no server,
  so the credential record has to be readable by the browser that checks it. The
  password itself is never stored, only a PBKDF2-SHA256 hash over a random salt
  at 210,000 iterations, but anyone who reads the record can attack the hash
  offline, and `admin` falls to the first dictionary guess. The gate stops a
  passer by opening the display. It does not stop a determined student.
* **Anyone can still write to `qr_tokens`.** Rules cannot tell the Incubation Centre computer
  apart from a member's phone without authentication, so a determined member
  could mint a token and check in from home.
* **Two people relaying a live code in real time still win.** Spending the token
  on arrival and expiring it after thirty seconds kills the easy version of this,
  where somebody photographs the screen and sends it to a friend who scans it
  later. It does not stop a pair who coordinate: one stands at the screen without
  scanning and passes the current code to a friend who uses it within seconds.
  Nothing running only in the browser can close that, because proving the phone
  is in the room needs a server that can see where the request came from. The
  live roster on the display is the practical check: a Incubation Centre lead glancing at it
  sees names appear for people who are not in the room.
* **`active_sessions` is world readable and holds names and phone numbers.** The
  sweep and the check in lookup both need to read it without a signed in user.

Use Firebase Authentication and enforce roles in Firestore rules before collecting real member details. Restrict token creation to the centre and limit session reads to authorised users. Those controls alone cannot prevent live code sharing.
Until then, treat the log as a good faith record rather than an audit trail.

## License

MIT. See [LICENSE](LICENSE).
