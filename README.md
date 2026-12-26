# Pree Bolta Sunta Khata v7 — Billing, Stock & E-Way Bill portal (production)

Static frontend (Tailwind + Supabase JS, no build step) + Vercel API functions in `/api`.
**No demo data anywhere** — clients, warehouses, items, parties and staff are added from the app.

```
index.html          app shell (sidebar, header, login screen container)
theme.js            applies the saved theme / font / custom CSS (all users + login page)
config.js           Supabase client, roles, router, fresh-token API helper, Server check
shell.js            mobile sidebar, global search, notification bell
auth.js             login: User/Client/Staff  +  "Login as admin" (email or admin username)
parser.js           natural Hindi / Hinglish / English bill understanding (offline, instant)
bot-actions.js      WhatsApp chat actions + cards (stock, item, rate, godown, party, udhaar, staff, E-Way) + offline router
whatsapp-bot.js     Dashboard: shop hero, KPIs, Voice/Chat Billing, Live Bills (Collect · Print · Edit · Delete)
masters.js          Stock & Warehouses (add/edit/delete) · Parties / Udhaar (add/edit/delete, jama, reminder)
reports.js          Warehouse / Day / Staff / Client sales · Warehouse stock
eway-bill.js        E-Way Bills: generate · change vehicle · cancel · print
staff.js            Staff Logins (shop owner + admin)
admin-portal.js     Super Admin (loaded only for admins): clients, Login as Client, logins, admins, brand, E-Way config
appearance.js       Super Admin: 8 themes, custom colours, .json/.css import/export, fonts + font upload
api/admin.js        clients create/delete, owner logins, admin accounts, E-Way config + test
api/staff.js        staff logins (owner: own shop only)
api/eway.js         NIC E-Way Bill via GSP (or simulator)
api/ai-chat.js      Gemini function calling for the WhatsApp chat (fallback = offline parser)
api/health.js       configuration check (no secrets returned)
api/_lib/common.js  token verification + env checks      api/_lib/nic-ewb.js  NIC encryption + config
api/_lib/gemini.js  Gemini REST helper + key check (server only)
supabase/setup.sql           run first (safe to re-run)
supabase/v5-upgrade.sql      v5: purchase rate column + udhaar function + permissions (run once if you already ran an older setup.sql)
supabase/fix-grants.sql      table permissions for the API (fixes "permission denied for table …")
supabase/fix-admin.sql       make preeimportexportco@gmail.com the Super Admin
supabase/clean-demo-data.sql wipe all demo/test business data, keep admins
```

## 1. Supabase
1. SQL Editor → run **`supabase/setup.sql`** (v4; re-run safe, inserts no demo data).
2. Authentication → Users → Add user → `preeimportexportco@gmail.com` + password (Auto Confirm).
3. Run **`supabase/fix-admin.sql`**.
   - If you ever see **"permission denied for table profiles"** (or any table), run **`supabase/fix-grants.sql`** once. New Supabase projects (since 2026) no longer give the API access to new tables automatically. `setup.sql` now includes these grants too, and running it again is safe.
4. *(Optional, once)* Run **`supabase/clean-demo-data.sql`** to remove old demo clients (e.g. Gupta Traders), bills, items, warehouses, parties and staff logins. Admins are kept. It stops safely if the admin is missing.
5. Authentication → Sign In / Providers → Email → turn **off** "Allow new users to sign up".
6. *(Optional)* Database → Publications → `supabase_realtime` → enable `bills` (live refresh).

## 2. Code → GitHub → Vercel
- `config.js` → paste your **publishable** key (`sb_publishable_…` or legacy anon key) in `SUPABASE_KEY`.
- Push the folder to GitHub → import in Vercel (Framework: *Other*, no build command).

## 3. Vercel → Settings → Environment Variables (then **Redeploy**)
| Name | Value |
|---|---|
| `SUPABASE_URL` | exactly the same URL as in `config.js`, e.g. `https://abcdefghijklmnopqrst.supabase.co` (no `/rest/v1`, no trailing `/`) |
| `SUPABASE_SERVICE_ROLE_KEY` | the **secret** key (`sb_secret_…` or legacy `service_role`) of the **same** project |
| `LOGIN_EMAIL_DOMAIN` | `login.preekhata.app` (must equal `PK.LOGIN_DOMAIN` in config.js) |
| `GEMINI_API_KEY` | *(recommended)* Google AI Studio key — the WhatsApp chat understands messy voice/text with Gemini function calling. Stays on the server, never sent to browsers |
| `GEMINI_MODEL` | *(optional)* default `gemini-2.5-flash` (if Google retires it, the app tries newer flash models) |
| `EWB_*` | *(optional)* see section 6 — or fill the panel instead |

### "Session expired" fixed
The browser always sends a **fresh** token (auto-refreshes and retries once). The server verifies it directly with Supabase Auth and tells you exactly what's wrong instead of "Session expired":
- the login comes from a **different project** than `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` is the **public** key, or a key from another project
- the URL format is wrong
- env changes were made but **not redeployed**

Click **Super Admin → Server check** (or open `/api/health`) for a ✓ / ✕ list.

## 4. Roles & CRUD
| | Super Admin | Shop Owner | Staff |
|---|---|---|---|
| Clients (add with User ID + password, edit, delete, **Login as Client**) | ✓ | – | – |
| Staff logins (add, edit, reset, disable, delete) | any shop | own shop | – |
| Warehouses / Items / Parties — add & edit | ✓ | ✓ | ✓ |
| Warehouses / Items / Parties — delete | ✓ | ✓ | – |
| Bills — create, Collect payment | ✓ | ✓ | ✓ |
| Bills — Edit / Delete (stock & udhaar auto-restored) | ✓ | ✓ | – |
| Appearance, brand, E-Way config, admin accounts | ✓ | – | – |

Every bill shows **Generated by** (and **Edited by**). These are set by the database from the real login, so they can't be faked.

## 5. Voice / Chat billing
- Speak or type naturally: *"aaj humne ramesh ko 10 carton c8i ev engine 10000 rupay ke diye"*. Filler words are ignored, items and parties are fuzzy-matched, and unsure matches get a pick-list or **+ Add new item / party** right in the chat.
- **Price meaning:** if it's unclear whether a price is per unit or the total, the card shows a **per unit / poora total** toggle.
- **"udhaar" said** → the bill is saved as Udhaar and added to the party ledger.
- **"udhaar" not said** → the bill is saved as *Payment pending* and the chat asks **"Ramesh ne [ ____ ] diye"**:
  - full amount → **Paid**
  - partial amount → the rest goes to udhaar
  - 0 → everything goes to udhaar
- Sale, stock, udhaar and payment are saved together in **one database transaction** (`pk_create_sale`, `pk_record_payment`, `pk_edit_invoice`, `pk_delete_invoice`).
- **With `GEMINI_API_KEY`:** the AI is asked only when the offline parser is unsure. Without the key, the offline parser alone handles everything.

## 6. E-Way Bill API (plug-and-play)
Fill **Super Admin → E-Way Bill API Config** (or Vercel env). Env values win and show as "locked":

| Panel field | Env variable |
|---|---|
| Mode `simulator` / `sandbox` / `live` | `EWB_MODE` |
| Provider / GSP base URL | `EWB_PROVIDER_URL` |
| Client ID / Client Secret | `EWB_CLIENT_ID` / `EWB_CLIENT_SECRET` |
| Auth path / API path | `EWB_AUTH_PATH` / `EWB_API_PATH` |
| Auth style `v103` / `legacy` | `EWB_AUTH_STYLE` |
| Public key (PEM) | `EWB_PUBLIC_KEY` |
| Extra headers (JSON) | `EWB_GSP_HEADERS` |

Then, for each client:
1. Get the client's E-Way API username and password from ewaybillgst.gov.in → Registration → For GSP.
2. Enter them under Super Admin → client → **Edit**.
3. Click **Test connection** in the E-Way config panel.

Bills are stamped SIMULATOR / GSP SANDBOX / NIC LIVE, so test bills are never mistaken for real ones.

## 7. Appearance (Super Admin only)
- **Themes:** 8 presets (Ocean Blue default, Emerald Vyapar, Royal Indigo, Midnight Dark Pro, Charcoal Gold, Teal Mint, Warm Amber, Crimson Enterprise) plus custom colours (primary, background, sidebar, card, text).
- **Import / export:** import a `.json` theme or a `.css` file, export the current theme, add custom CSS, or reset to default.
- **Fonts:** Inter, Poppins, Plus Jakarta Sans, Roboto, Noto Sans, any Google Fonts URL, or upload `.ttf/.otf/.woff/.woff2` (max 1 MB).
- **Saving:** settings are saved in `app_settings.appearance` and apply to everyone, including the login page. Preview changes stay on your screen only until you click **Save for everyone**.
- **Brand:** Super Admin → *Change my logo / name* · *Reset logo & name*.


## WhatsApp chat (voice + text) — v5
Everything happens inside the chat on the Dashboard; the shop never has to leave it.
- **Mic**: tap **हिं / EN** to switch voice between Hindi (`hi-IN`) and English (`en-IN`). Typing always works too.
- **Greeting and every action use the shop being viewed** — the owner's own shop, or the shop the Super Admin opened with *Login as Client*.
- **Gemini** (`/api/ai-chat`): the server sends the message + this shop's item / party / godown names to Gemini with 14 functions and returns the chosen actions. The browser shows a card; nothing is saved until you press Save or say **"haan" / "1"** ("nahi" / "2" cancels). Without `GEMINI_API_KEY` the offline router + parser handle the same commands.
- **Server check** (Super Admin) now verifies the Gemini key and shows setup steps if it is missing.

| Say / type (examples) | What happens |
|---|---|
| `Ramesh ko 10 bori cement 380 ka diya` · `… cash` · `… online` · `… 2000 diye baaki udhaar` · `… udhaar` | Bill card → stock minus, udhaar updated → **Bill card** with Print · Share · Generate E-Way Bill · E-Way portal |
| `Ramesh ne 2000 jama kiye` | Payment card (amount + Cash/UPI/Bank editable) |
| `Ramesh ka udhaar kitna hai` · `sab ka udhaar` · `Ramesh ke khate mein 5000 udhaar jodo` | Balance + pending bills + reminder · list of dues · manual udhaar |
| `cement ka stock` · `kam stock dikhao` · `poora stock` | Live stock |
| `naya item tiles 50 box 450 rate` · `cement ka rate 400 kar do` · `cement ka purchase rate 350 kar do` | Add item · change rate (fuzzy name match, all godowns) |
| `naya godown Sadar banao` · `sab godown dikhao` | Godowns |
| `nayi party Sharma Traders 9876543210` · `sab party dikhao` | Parties (phone, GSTIN, address, pincode) |
| `naya staff Suresh banao` | Staff User ID + password created on the server (owner / admin only), shown once with Copy + WhatsApp |
| `e-way bill banao` · `Ramesh ke bill ka e-way bill` · `e-way portal kholo` | Generate in-app (NIC/GSP or simulator) or open ewaybillgst.gov.in with the bill details **copied** — the government portal has no pre-fill link, so you paste them there |

**Upgrading from v4:** run `supabase/v5-upgrade.sql` once (adds `items.purchase_rate` and `pk_add_udhaar`). Until then, adding udhaar from chat and purchase rates show a message asking you to run it; everything else works.


## v6 — what's new and how to switch it on

### 1. Order: code first, then the database update
1. Upload the files to GitHub (everything in the ZIP; keep your own `config.js`) → wait for Vercel **Ready**. The new code works on the old database too.
2. Supabase → SQL Editor → New query → paste **`supabase/v6-upgrade.sql`** → Run. Last line should say `v6 upgrade done`. Safe to run again. Old bills keep their old numbers; new bills start the series (GT-0001 …).
3. Everyone logs in again (or presses refresh) — that registers their device. Don't run the SQL while the OLD code is still live: old pages don't register devices and would see empty data.

### 2. Gmail for the Super Admin 2-step codes and alerts (free)
1. Use any Gmail account as the **sender** (e.g. a new `pree.alerts@gmail.com`). Turn on **2-Step Verification** for it (Google Account → Security).
2. Open **myaccount.google.com/apppasswords** → name it "Pree Khata" → copy the 16-letter App Password.
3. Vercel → Project → Settings → Environment Variables (Production):
   | Name | Value |
   |---|---|
   | `GMAIL_USER` | the sender Gmail address |
   | `GMAIL_APP_PASSWORD` | the 16 letters (spaces don't matter) |
4. **Redeploy.** Super Admin → *Server check* should show "Security email … verified". In **Access → Send test email**.
Codes go to every **protected email** (starts with `nickchaudhary3173@gmail.com`; add more in Access).
Until Gmail is set, 2-step is OFF (Access shows a red warning). **Emergency only:** if Gmail ever stops working and you're locked out, set `ADMIN_2STEP=off` in Vercel → Redeploy → log in → fix Gmail → remove it → Redeploy.

### 3. Features
| # | Feature | Where |
|---|---|---|
| 1 | Continuous invoice series per shop (`GT-0001`…). Prefix / digits / start number editable. Deleted bill **without** E-Way Bill → its number is reused by the next bill; **with** E-Way Bill → number retired forever. Edit the whole bill incl. invoice number, date, party, add / remove items. E-Way Bill generated → bill locked, only Vehicle No. + Transport ID (sent to NIC too). | Dashboard → Live Bills · Access → Invoice series |
| 2 | **Access** menu: per-login Edit / Delete bill switches, active devices (name, OS, browser, model, IP, last active, count per ID), Remove / Block / Logout all, editable device names | Access (Super Admin + Shop Owner) |
| 3 | Login lives only in its browser tab — shared links, new tabs, other devices always ask to sign in (refresh keeps you in). Idle 12 h → expires. | everywhere |
| 4 | Super Admin 2-step (email code on a new device, trusted 30 days), approval codes for critical changes (add / remove admin, admin passwords / IDs, delete a client, protected emails) with email showing **what + who + device + IP**; after removing a device → "Create New Password / Ignore this time" pop-up | login · Access · Admin Accounts |
| 5 | Multiple protected owner emails, saved in Supabase (`pk_protected_emails`) | Access → Super Admin security |
| 6 | Master logo "Pree · Bolta Sunta Khata" (`brand/`) in the Super Admin brand card, login page, sidebar corner of every Admin / Client / Staff page and the mobile header. *Change my logo / name* still replaces it; *Reset* brings it back. | — |
| 7 | Clients have no logo upload: monogram badge (e.g. **GT**) in the theme colour, auto from the name, editable in Edit client | Super Admin → Edit |
| 8 | Plans Essential (≤5 users, ₹149) · Elite (6–10, ₹129) · Exclusive (11+, ₹111) per user / month + 18% GST — all editable; auto-picked by user count or fixed per client; shown to the owner in Access | Super Admin → Subscription Plans |
| 9 | AI wallet: each AI chat / voice command costs the client's rate + GST (default ₹0.10 + 18% = ₹0.118). Super Admin adds / deducts / sets rate per client and sees history. Wallet empty → AI + mic stop, typed commands still work offline. Super Admin's own use is free. | Wallet menu · Super Admin panel box |

### 4. New / changed files
New: `session-guard.js`, `pk-security.js`, `branding.js`, `invoice-tools.js`, `access.js`, `brand/*`, `api/security.js`, `api/_lib/guard.js`, `api/_lib/mailer.js`, `supabase/v6-upgrade.sql`
Changed: `index.html`, `auth.js`, `shell.js`, `whatsapp-bot.js`, `admin-portal.js`, `api/_lib/common.js`, `api/_lib/nic-ewb.js`, `api/admin.js`, `api/staff.js`, `api/ai-chat.js`, `api/transcribe.js`, `api/eway.js`, `api/health.js`, `package.json` (adds `nodemailer`), `supabase/setup.sql`
**`config.js` is not changed** (and is not in the ZIP — keep yours).

## v7 — what's new and how to switch it on

**Deploy order:** upload the files (drag whole folders so `api/` and `supabase/` keep their paths) → wait for Vercel **Ready** →
Supabase → SQL Editor → run **`supabase/v7-upgrade.sql`** once (safe to run again) → log out and log in again.

1. **Speed**
   - `app.css` = pre-built Tailwind styles (the in-browser Tailwind compiler is gone — the page paints much sooner and every chat message / page draws faster). After changing classes in a `.js` file, rebuild once: `npx tailwindcss@3.4 -c tailwind.config.cjs -i tailwind.in.css -o app.css --minify`.
   - `perf.js`: items, parties and godowns stay in memory; Supabase is read again only after a write, a bill change on another device, or after 60 s. A sale / payment re-reads only the touched item and party rows.
   - Live Bills show the last copy instantly and refresh in the background; AI status is re-used for 2 minutes; Super Admin panel loads everything in parallel.
   - Server: every `/api` call reads login + device in one round trip; `/api/ai-chat` and `/api/transcribe` read the shop data in parallel; smaller chat history is sent.
   - Database (`v7-upgrade.sql`): indexes for items / parties / godowns, and the same security rules checked once per query instead of once per row.
   - **Tip:** put Vercel Functions in the same region as Supabase (Supabase → Project Settings → General → Region; Mumbai = Vercel region `bom1`, Vercel → Settings → Functions → Function Region).
2. **Chat + voice**: "GT-0012 dikhao", "bill 12 print karo", "Ramesh ka last bill", "GT-0012 delete karo" (confirmation pop-up, E-Way lock, permissions, number reuse / retire), "bill 12 edit karo", "nayi party Sharma 98xxxxxxxx opening 5000", "naya item tiles 50 box 450 rate 18% gst Main godown". Every bill card: **🗑 Delete kare · ✏️ Modify kare · 🖨 Print kare**.
3. **Mic**: tap mic → waveform bar with ✕ Cancel · ■ Stop · ↑ Send. **Stop** writes the text into the typing box (not sent) so it can be checked; ↑ sends at once; ✕ / Esc throws it away.
4. **Customer Support**: Super Admin Panel → *Customer Support card* → WhatsApp, phone, email, quote, ON/OFF, Sign-In page. Shows as a headset button in the header + menu item.
5. **Plans on Sign-In page + leads**: Super Admin toggle → 3 plan cards with *Buy / Select* → form pre-selected with the plan. With Gmail (`GMAIL_USER` + `GMAIL_APP_PASSWORD`) the email is verified by a 60-second OTP; without Gmail the lead is still saved as *email not verified*. Leads appear in *New Plan Requests / Sign-Up Leads* (Call · WhatsApp · Approve & Create Client · Delete).
6. **Access**: "Yeh device" is always shown; a login made before the database update registers itself automatically.

## v8 — what's new and how to switch it on

**Deploy order:** upload the files (drag whole folders so `api/` and `supabase/` keep their paths) → wait for Vercel **Ready** →
Supabase → SQL Editor → run **`supabase/v8-upgrade.sql`** once (safe to run again, on top of v7) → log out and log in again.

1. **Confirmations without loops** — any natural answer saves / cancels the waiting card: haan · ha · han · haan save karo · save karo · save kar do · bill save karo · kar do · bana do · ok · yes · confirm · thik / theek hai · pakka · done · bilkul · ji haan — and nahi · na · cancel · cancel karo · mat karo · rehne do · galat hai.
2. **Payment / udhaar in plain Hinglish** — "payment poora kiya", "inhone pure rupees diye", "poore paise de diye", "full payment", "cash de diya" → fully paid (udhaar 0). "inhone 300 rupaye udhar kiye", "300 udhaar hai", "300 rupaye baaki hai", "300 udhar likh do" → ₹300 stays udhaar, the rest is paid. Works on the bill being made, on the "kitne paise mile" card, on the last bill in the chat, or on a named party; also inside the sale sentence ("Ramesh ko 10 bori cement 380 ka diya, 300 udhaar").
3. **AI Speaking (voice replies)** — Super Admin → **AI** → master ON/OFF, default charge per spoken reply + GST, per-client ON/OFF and own charge, editable Hindi login greeting (`{name}`, `{shop}`). Uses the browser's free Hindi voice (no extra API key). Each spoken reply is charged from the client's AI wallet (ledger type "AI speaking"); muted (🔊 button in the chat bar) = nothing spoken, nothing charged; wallet ₹0 = speaking stops with a recharge notice. The greeting is unlocked on the Login button tap and is free. Not understood → polite spoken Hindi guidance.
4. **Super Admin Panel in 9 sections** — Main · Subscription Plans · AI · Add Fund · Customer Support Card · Sign Up Leads · Client Management · E-Way Bill API Config · Admin Accounts, each with collapsible sub-sections (remembered while you work). Per-client **AI chat & mic** switch (OFF = offline parser only, no AI charge).
5. **New login page (one screen)** — logo → **Login as Client** / **Login as Admin** (compact pop-up) → **Sign Up** with the 3 plan cards in one row (Super Admin toggle) → **Customer Support**.

## v9 — Doctor tab, security hardening, smaller login buttons

**Deploy order:** upload the files (drag whole folders so `api/`, `supabase/` and `vendor/` keep their paths; `vercel.json` and `.vercelignore` go in the root folder next to `index.html`) → wait for Vercel **Ready** →
Supabase → SQL Editor → run **`supabase/v9-upgrade.sql`** once (safe to run again, on top of v8) → log out and log in again → Super Admin Panel → **10 Doctor** → **Full Checkup**.

1. **Login page** — "Login as Client", "Login as Admin", "Sign Up", the plan cards, Customer Support and the logo are smaller; the card is narrower. Still one screen, no scrolling.
2. **Doctor (Super Admin → tab 10)** — health score 0–100 and checks in 6 groups: Security · Database & Updates · Server, API & Keys · Data (wallet = ledger, minus stock, records without a shop) · Logins, Devices & Errors · This device (security headers, secret keys in public files, app version, clock, speed, mic, Hindi voice, storage, cache).
   - Each problem shows **Kya karein** (what to do) and, where it is safe, a **Repair** button; **Sab safe repair kariye** runs all of them. Repairs only tighten security / clean up (RLS ON, remove open policies, lock money functions, remove TRUNCATE / anonymous write rights, fix function search_path, log out devices idle for 12 h, delete expired codes, database speed-up, schema cache refresh). They **never** change bills, stock, parties, payments or wallet money — money / stock problems are reported only. Every repair is written to the security log.
   - **Error log**: JavaScript errors, files that did not load, security-policy blocks and red error messages from every client / staff phone and laptop, plus server (5xx) errors — grouped, with shop, login, page, build and browser. "Solved" removes one; "Sab solved" clears all. Passwords, login tokens and keys are removed before saving.
   - Checkup history (score trend), a text report (Copy / Download) to send to support, and manual **Tools**.
   - A light background check runs when the Super Admin opens the panel: red badge on the Doctor tab + an alert on Main when something is wrong.
3. **Security hardening**
   - `vercel.json`: Content-Security-Policy (scripts only from this site — no inline scripts), HSTS, clickjacking block, nosniff, strict referrer, permissions (mic only for this site).
   - Supabase JS is served from this site (`vendor/supabase-2.120.0.js`, same file as before) — no third-party script CDN.
   - `.vercelignore`: `supabase/*.sql`, README and build files are no longer downloadable from the website.
   - All `/api` calls: other websites are refused (`BAD_ORIGIN`; extra domains via the Vercel variable `PK_ALLOWED_ORIGINS`), burst limit per IP, server errors go to the Doctor's error log. Sign-up: max 40 steps per IP per hour. `/api/health` shows details only to a logged-in Super Admin.
   - Database (`v9-upgrade.sql`): not-logged-in visitors cannot write anything, no browser role has TRUNCATE, wallet-charge functions are server-only; new Doctor tables / functions are server-only.
   - **Do these 2 settings yourself (the Doctor reminds you):** Supabase → Authentication → Sign In / Providers → turn **off** "Allow new users to sign up"; and keep Gmail (`GMAIL_USER` + `GMAIL_APP_PASSWORD`) set so Super Admin 2-step stays ON.

## v10 — App install (Android · iPhone) + WhatsApp-style voice notes

**Deploy order:** upload / push the files → Vercel **Ready** → Supabase → SQL Editor → run **`supabase/v10-upgrade.sql`** once (safe to run again, on top of v9).

1. **App download on the login page** — "Android" and "iPhone" buttons (hidden when already opened as the app).
   - Android / computer (Chrome, Edge, Samsung Internet): one tap → the browser's own **Install** box. If the browser doesn't offer it, a 4-step guide (⋮ → Install app).
   - iPhone / iPad: Apple allows no install button, so a 4-step guide (Safari → Share → Add to Home Screen → Add).
   - Files: `manifest.webmanifest`, `sw.js` (keeps ONLY an offline page — the app always loads the newest version), `offline.html`, `icons/`, `pwa.js`.
   - The installed app follows the same security rule as the website: log in each time it is opened.
2. **Voice notes in the chat** (v10.2 flow, like WhatsApp): **■ Stop** → preview bar with 🗑 delete · ▶ listen · the understood words (read-only) · ↑ send. Nothing is sent or saved until ↑. ↑ sends ONE message = audio + words (the command runs from those words). Wrong words? 🗑 delete and speak again — the words renew automatically. ↑ inside the recording bar = send at once (also one message).
   Every sent note shows as a WhatsApp-style bubble: initials + mic badge · ▶ / ❚❚ · waveform (tap to jump) · duration · 1× / 1.5× / 2× · ✓✓ (saved) and the words that were understood.
   - Saved privately in Supabase Storage (bucket `voice-notes`, server-only; 5-minute private link to play) and shown again under "Pichhle voice notes" the next time the chat opens (last 30 days, any device). Older notes are deleted automatically.
   - Who can play: the person who recorded it; Super Admin for the shop being viewed. Others get "not found".
   - Without `v10-upgrade.sql` the bubble still works on that phone (✓ instead of ✓✓) until the page is refreshed.
3. Doctor: checks that the voice-note bucket is private and that v10 is installed; the app worker is recognised (not flagged as an "old offline worker").

## v28 — App opens instantly (service worker) + store screenshots
- `sw.js` now keeps THIS build's app files on the phone (45 files: index, all scripts, app.css, icons, logo): the second open loads 0 app files from the internet, and the app opens even with no signal. Data (/api, Supabase) is never stored.
- A new build = a new sw.js → the whole new set downloads in the background, the old set is deleted; the "naya version" banner reloads into it. Not stored: /api, /.well-known, sw.js, no-store requests (update check, Doctor), other sites, admin files (stored only for admins who open them).
- **After every build bump run `python3 tools/gen-sw.py`** — it rewrites sw.js from index.html (`tools/` is not published).
- manifest: phone + desktop screenshots (login screen) for PWABuilder / Play Store.

## v27 — Sarvam fills the party name
- First real Sarvam test: key OK, item/qty/rate right, but `party_name` left empty (it is optional for cash sales; Gemini fills it anyway). The sale action now says to ALWAYS fill the buyer when one is named, and the panel's brain Test uses the same full instructions real messages get.

## v26 (v20 SQL) — AI Setup keys (choose the AI for each job)
- **Run `supabase/v20-upgrade.sql` once** (after v19): `pk_ai_keys` (keys sealed AES-256-GCM, closed to browsers), `pk_ai_setup` (one choice for all shops), `pk_ai_alerts`.
- Super Admin → **AI Setup keys** tab (after AI Fee): 🎤 Speech-to-Text and 🧠 AI brain, each with its own provider — **Google Gemini**, **Sarvam AI** (Saaras voice → text, Sarvam 105B brain) or any **OpenAI-compatible** service you add (OpenAI, Groq, DeepSeek …: Base URL + key + model). Per provider: masked key (only last 4 shown), model, Sarvam text style (Roman Hinglish / Devanagari / code-mix), ₹ rates for the AI Fee report, Enabled, Save, **Test** (one tiny real call — the brain test checks it understands "Ramesh ko 2 bori cement 380 ka diya").
- Gemini key: one saved in the panel wins; else `GEMINI_API_KEY` from Vercel as before. Until you change anything, everything stays on Gemini.
- If the chosen AI fails: 🔔 bell note + email to the protected emails (max once an hour per provider/job), red box in the panel, and — if "Fail ho to Gemini se kaam chalao" is ON — Gemini does the job so the shop is not stuck. Sarvam voice notes over 30 s go to Gemini automatically (Sarvam limit).
- Costs of non-Gemini calls are logged in ₹ (tokens × your rate, or seconds × ₹/min) and charged to shops the same way (token cost + service + GST).

## v25 — Faster mobile score again (LCP)
- PageSpeed mobile showed LCP 4.3 s: the small note under the plan cards ("Plan par tap kariye…", 11,600 px²) was larger than the 154×52 first-screen logo, so the note — painted only after the app files and plans load — became the LCP.
- The plain-HTML first-screen logo is now 240×81 (19,400 px²) → it stays the largest paint (≈0.2 s locally); the login screen itself is unchanged.

## v24 — Access page no longer keeps reloading
- Fix: the Access page refreshes its device list every 30 s. When two loads happened at the same moment, each started its own timer and only one was stopped, so timers doubled every 30 s and the page kept reloading. Now there is exactly one timer; it stops when you leave the page.
- No refresh while you are typing / changing something on the page, while a pop-up is open, or while the tab is in the background.

## v23 (v19 SQL) — Invoice series in ANY format
- **Run `supabase/v19-upgrade.sql` once** (after v18): new column `clients.invoice_suffix` (empty for every shop), one line each in `pk_next_invoice` and `pk_edit_bill` (patched in place, only if they match), `pk_set_invoice_format` with a 5th value (suffix).
- Access → Invoice series: type the next bill number exactly as wanted — `K/Bag/508`, `508/24-25`, `INV 2024 #0012`, `Bill 75 (A)`, `2024-25/0001`. It fills **Number se pehle · Digits · Start from · Number ke baad**. If there are several numbers, chips ask which one counts (longest is picked first).
- Spaces, symbols, small/capital letters kept, up to 30 characters. If the number is not GST / E-Way Bill style (A-Z 0-9 - /, 16 max), a yellow note shows what the E-Way Bill will carry (the printed bill keeps your number).
- Sale card Bill no. box and bill edit form take any format too; the series continues from the longest number in it (508/24-25 → 509/24-25).

## v22 (v18 SQL) — Bill number exactly as typed
- **Run `supabase/v18-upgrade.sql` once** (after v17).
- Access → Invoice series: new box **"Agla bill number seedha likho"** — type the next bill number in full (e.g. `K/Bag/508`) and Prefix (`K/Bag/`), Digits (3) and Start from (508) fill in by themselves; Save series. Digits now go up to 8.
- Letters keep their case everywhere (K/Bag/508 is no longer made K/BAG/508) — series prefix, the sale card's Bill no. box. The same number in another case still counts as used.
- Bill edit form: opening and saving a bill no longer changes the case of its number.

## v21 (v17 SQL) — Own bill number + units in print
- **Run `supabase/v17-upgrade.sql` once** (after v16): adds `pk_rename_invoice`, and long numbers are no longer cut (pad 3 at 1000 → "1000", not "100").
- Sale card has a **Bill no.** box. Leave it empty → the automatic number (shown as a hint). Type your own (1–16: A-Z, 0-9, - and /) → the bill is saved with it. A number already used is refused before saving.
- **The series continues** from a typed number that ends in digits: GT-125 → next bill GT-126; INV/24/050 → INV/24/051 (the shop's prefix/digits/start are updated). A number without digits at the end (e.g. "ABC") changes only that bill.
- Only for a bill just saved (same person, within 10 minutes, no E-Way Bill). Older bills: Live Bills → Edit (unchanged).
- Units (Pcs, Kg, Ltr, Bori…) now show with the quantity in the print, bill cards, Live Bills, History, E-Way screens and the bill edit form (the PDF already had them).

## v20 — AI Fee made simple
- Top of Super Admin → AI Fee: one box **"Gemini humse kitna leta hai?"** — for 💬 AI chat and 🎤 mic (voice → text): Gemini's cost per use, what the client pays per use (GST included), your earning per use; plain-language "kaise lagta hai" and the 1 Jan 2027 price-double warning. Client + days pickers.
- The detailed report (client table, every call, CSV/JSON, Google price list) is folded under "📊 Poori report dekho".
- Calls saved before the per-model price list are priced on screen with the official rate of their day (saved records are not changed).

## v19 (v16 SQL) — Password Manager (Super Admin)
- **Run `supabase/v16-upgrade.sql` once** (after v15): table `pk_pw_vault`, closed to every browser (only the server reads it).
- Super Admin → **Password Manager** tab (after Customer Support Card): every shop owner + staff login — shop, name, role, User ID (copy), password (👁 show for 1 minute, copy), when / who set it, how many times viewed.
- Every password set from now on (new client login, new staff, owner changes staff password, "Create New Password" pop-up, Super Admin reset) is also kept as a locked copy (AES-256-GCM; key on the server: `PK_VAULT_KEY`, else derived from the service-role key — changing it makes saved copies unreadable).
- Logins made before v19: Supabase keeps only a one-way hash, so they show "Purana — save nahi" → **🔄 Naya password banao** (auto, e.g. `Sona-4827-Kp`, or your own) sets a new one, shows it with copy / "Dono copy karo", and saves it.
- Super Admin passwords are never kept. Only Super Admin accounts with the 2-step check can open the tab's API.

## v18 — faster first screen (PageSpeed LCP)
- The first screen (logo + "Loading…") is now plain HTML in index.html, so it paints immediately instead of waiting for ~30 app files and the database. `boot-logo.js` (tiny, runs at once) shows the Super Admin's uploaded logo, remembered on the device (`pk.brand.logo`) since the last visit.
- Every logo image now has width + height (PageSpeed "explicit width and height").

## v17 (v15 SQL) — plan validity by days (auto pause) + AI Fee page fix
- **Run `supabase/v15-upgrade.sql` once** (after v14).
- Super Admin → clients table → **📅 Days**: give the days the client asked for (7 / 15 / 30 / 60 / 90 / 180 / 365 or any number), or an exact last date. A running plan adds the days after its current end date (or count from today); a paused shop counts from today. Preview shows the exact last day. Also "⏸ Abhi pause karo" and "∞ End date hatao".
- The shop (owner + staff) works till the last day 23:59 India time, then **pauses by itself**: the database closes the shop's data and the AI / E-Way / staff APIs answer PLAN_EXPIRED. Owner and staff see "⏸ Service abhi ruki hui hai" (data safe); when days are given again it works at once.
- Owner / staff get a banner when 5 days or fewer are left; the bell shows ending / paused shops to the Super Admin; the clients table shows "… tak · N din baaki" or "⏸ Paused".
- Shops without an end date keep working as before.
- Sidebar **AI Fee** with no shop selected now shows the full AI usage report (was a blank page).

## v16 (v14 SQL) — AI Fee by tokens (official Gemini rates) + new address khata.preetech.in
- **Run `supabase/v14-upgrade.sql` once** (after v13).
- Every Gemini call is priced from the exact tokens Google reports (input text, audio, cached, output incl. thinking) × the official price of that model **on that day** (`pk_ai_prices`, editable by Super Admin; gemini-3.6/3.7/3.8-flash: $0.75 / $3.75 per 1M till 31 Dec 2026, $1.50 / $7.50 from 1 Jan 2027).
- Client charge = (token cost + service charge) + GST. Four switches per shop (Super Admin → AI Fee → Edit): **chat charge**, **voice → text charge** (default OFF), **token part**, **service part**. The wallet never goes below ₹0 (the last message takes what is left; the shortfall is shown).
- Super Admin → AI Fee: summary (calls, tokens, billed, admin cost ₹ and $, margin), filters (search, client, chat/voice, charged/free, dates, rows), client-wise totals with switches, call-by-call list with the full admin-cost detail (model, metered usage, tokens × rate, ₹/$, total admin cost, customer charge split, estimated margin), CSV and JSON export, price list editor.
- Shop owner → AI Fee: only charge + GST per ledger entry (no tokens, no Gemini cost, no margin). The browser reply carries only the fee and balance.
- **New address: https://khata.preetech.in** (GoDaddy CNAME `khata` → Vercel). `pree-khata.vercel.app` forwards to it, except `/.well-known/` (Android app links) and `/api/bill-pdf` (bill links already sent on WhatsApp keep working). The Android app made with PWABuilder must be rebuilt for the new address.

## v15 — real-name suggestions, scrolling lists, compact new-item form, "Sab add + Save"
- "Pehle se stock mein hai?" and the type-ahead now suggest a stock item only when a WORD of the name matches (or is 1–2 letters off): "deep moisturizing vaseline" or "vasline" → Vaseline. Loose look-alikes (Eyeliner → Vaseline, Eraser → Vaseline) are no longer shown. No % on the list.
- Both lists are short vertical lists that scroll, so they never cover the page.
- New-item form is a labelled 3-column grid (Bill qty · Unit · Rate · GST · Opening stock · Godown).
- One big button under the bill: **"✅ Sab N naye item add + bill save (payment)"** — adds every new item as checked, applies the chosen payment (Poora mila / Sab udhaar / Kitna mila) and saves; the rest (payment question, WhatsApp share) is unchanged. "Haan" by voice does the same.
- When Haan is not ready, the card says exactly why (party not chosen, an item not chosen, low stock).

## v14 (v13 SQL) — one "Haan" saves new items + bill, remove a line, undo, History tab
- **Run `supabase/v13-upgrade.sql` once** (after v12). It adds the `pk_history` table and triggers; changes no existing data.
- **"1 = Haan" works while a new-item form is open.** One Haan (tap or voice) adds the new item(s) to stock exactly as read (name, rate, qty, godown) and saves the bill. Before, the button stayed disabled and a second "haan" was needed.
- **Remove one item before saving:** "✕ hatao" on every bill line, "✕ Bill se hatao" on a new-item form, or say "sariya hata do".
- **Undo a cancel:** a cancelled bill card shows "↩ Wapas lao" — the bill comes back as it was (by tap, voice "nahi", or removing the last item).
- **History tab (below Reports):** bills, payments, new items / parties / godowns, stock added or reduced, item edits (old → new), item and bill deletes — with time and who did it. Filters: Sab / Add / Sale / Payment / Badlav-Delete, date (Aaj, Kal, 7 din, 30 din or From–To), party (type-ahead), godown, search. Bills: Dekho, PDF, Edit, Delete. Items: Edit, Delete (owner). CSV export.
- History of adds/changes starts when the v13 SQL runs; bills and payments show from the start. Stock that goes down because of a sale is shown by the bill, not as a separate line. Nobody can write or change history from the browser.

## v13 (v12.1) — bill PDF on WhatsApp, last number, Marg-style type-ahead
- **Bill as PDF on WhatsApp**: after a bill, "📄 WhatsApp par PDF bhejo" opens WhatsApp with a short message and a link to the bill PDF (`/api/bill-pdf?t=…`). The PDF is an A4 tax invoice: shop + GSTIN, Bill To, items, CGST/SGST (or IGST), total, paid/baaki, amount in words. Links are signed (HMAC) and work for 90 days; nobody can open another shop's bill. "📎 PDF file share" (phones that support it) shares the PDF file itself; "⬇ PDF dekho" opens it.
- Optional env `PK_LINK_SECRET` (any long random text) signs the links; if not set, a key derived from the service-role key is used. Changing it makes old links stop working.
- **Pichhla number**: the last number a bill was sent to is remembered on that device and offered as "↺ Pichhla number".
- **Type-ahead like Marg**: typing in party, item and godown boxes lists names that start with the letters first, then names with a word starting with them, then look-alikes (↑ ↓ Enter work). Also in the bill edit form and Live Bills search.
- No SQL needed for this version. New packages: `pdf-lib`, `@pdf-lib/fontkit` (Vercel installs them).

## v12 (v11.4) — full voice sentences, "+ Aur item" next to Haan/Nahi, update notice

- **Voice was cut off mid-sentence**: Google retired gemini-2.5-flash, the app fell back to gemini-3.5-flash (routed to 3.6-flash) where "no thinking" was not applied — thinking used ~396 of the 400 reply tokens. Now: Gemini 3 Flash uses `thinkingLevel: "minimal"`, 3.6-flash is tried first (no wasted 404 call), voice → text has 2048 reply tokens, thought parts are never read as text, and a model that rejects the setting is retried once without it. Chat replies are faster and cheaper too.
- Parser: "bill / billing / bills / invoice" are command words, never an item.
- **"+ Aur item"** sits in the same row as "1 = Haan" / "2 = Nahi".
- **"🆕 Naya update aaya hai · ↻ Reload"** appears on a tab that was left open when a new version goes live (checks every 5 minutes and when the app comes back to the screen). Build number is now 12.
- No SQL needed.

## v11.3 — new items together, "+ Aur item", look-alike dropdown, owner GST switch

Run **`supabase/v12-upgrade.sql`** once (adds `pk_set_my_gst`).

- **Several new items in one sentence**: all of them get an add form at once, with a header "N items stock mein nahi hain — sab add karein?" — one "haan" adds them all.
- **"+ Aur item add karo"** under every bill draft (owner and staff): a blank add form; fill name, qty, unit, rate → added to stock and to the bill. An empty row is ignored.
- **Look-alike dropdown**: typing a new item's name shows existing stock items with a similar name (rate, unit, stock, match %) — tap one to use it instead of creating a duplicate. Saving a name that already exists uses the existing item.
- Typed values in the add form survive redraws; bill qty can be set in the form.
- **GST ON/OFF for the shop owner**: switch in the sidebar under "Your shop" (asks first; old bills unchanged). Database function `pk_set_my_gst` lets only the owner of a live login change only his own shop. Staff see the status only.
- **Shop-load self-heal**: if the first shop load after login comes back empty, the app re-checks the login and loads again (up to 3 times) instead of showing "Account band hai"; if the shop really is closed, a "↻ Dobara try kariye" button is shown.

## v11.2 — speed, accessibility, SEO (PageSpeed)

- All app scripts load with `defer` (same order) — the page paints before the JS runs. `theme.js` stays first so there is no colour flash.
- Hindi font (Mukta) is added by `theme.js` instead of a blocking `<link>`; preconnect to fonts.gstatic.com.
- Logo: 450 px WebP (13 KB, was 30 KB), preloaded with high priority, fixed width/height (no layout shift).
- Grey hint text is darkened automatically when a theme makes it unreadable (contrast ≥ 4.6:1).
- `<meta name="description">` for Google.
- Long browser cache only for files that never change: `vendor/` (1 year), `brand/` and `icons/` (1 day + 7 days stale-while-revalidate). App JS/CSS still revalidate on every visit, so updates reach phones at once.
- Local Lighthouse 13.9 (mobile): Performance 57 → 90, Accessibility 95 → 100, SEO 91 → 100; FCP 6.5 s → 1.2 s, LCP 7.2 s → 1.5 s.

## v11.1 — phone fixes + new item by voice

- Notification popup fits phone screens (no longer cut off on the left).
- Side menu on phones has a **‹** button next to the logo to close it.
- New item on a bill: the card and the voice ask "**Kya aap ye item add karna chahenge? Haan ya na boliye.**" — "haan" / "add kar diya" / "item add karo" / "जोड़ दो" adds it, "na" takes it off the bill. The question also opens when the only guess is a weak (< 60%) match.
- No SQL needed.

## v11 — staff approval + AI Fee

Run **`supabase/v11-upgrade.sql`** once (Supabase → SQL Editor). It changes no existing rates, balances or staff.

- **Staff approval**: staff added by a shop owner (Staff Logins page or chat) is created **blocked** with "Approval pending". Super Admin Panel → **Main** shows "Staff approval requests" (red badge on Main + sidebar) with **Approve** / **Reject** (optional reason shown to the owner). Owners can't enable pending/rejected staff. Staff added by the Super Admin is approved at once. Existing staff stay approved.
- **AI Fee** (Super Admin Panel tab 3, was "AI"):
  - 🔒 Super Admin's **real Gemini cost** per call from Gemini's token counts × an editable Google price list ($ text in / voice in / output per 1M tokens, ₹ per $) — stored in `pk_ai_usage` / `pk_ai_cost`, readable only by the Super Admin. Voice → text and the Super Admin's own use are counted too (own use shown apart).
  - **Client pays** per AI message = **Gemini AI charge** (editable default + per client) + **service charge** (per client) + **GST** — split saved in the wallet ledger.
  - KPIs for 30 days: Gemini cost, collected, Gemini charge, service charge, GST, earnings; per-client table with **Edit**.
- **AI Fee page** for shop owners (sidebar): wallet, per-message breakdown, speaking charge, 30-day split, ledger — **only their own charges**, never the Gemini cost or earnings.

## v10.5 — bills: several items, new items, WhatsApp share

- **Several goods in one sentence**, with or without "aur": "Ramesh ko 2 bori cement 380 ka 5 box tiles 450 ka diya" → 2 lines (offline parser and Gemini; if Gemini leaves a product out, the app keeps it from the sentence).
- **New item asked at once**: a product not in stock opens the "“Tiles” stock mein nahi hai — naya item add karein?" form (name, unit, rate, GST, opening stock, godown prefilled) and the voice asks too. "haan" adds the item, a second "haan" saves the bill.
- **"Bill WhatsApp par bhejun?"** after every bill (written + spoken): number from the sentence ("number 98111 22233 par bhejo") or the party; say the number, "haan" or "nahi"; a new number can be saved on the party. A mobile number in a bill sentence is never read as a quantity or price.
- No SQL needed.

## v10.4 — iPhone guide for iOS 26 Safari

- iOS 26: ••• → Share → Add to Home Screen → Open as Web App ON → Add · iOS 18 and older: Share button · in-app browser warning + Link copy.

## v10.3 — real Android app (APK) download
- **Android app** button on the login page downloads `download/pree-khata.apk` (package `com.preeimport.khata`, made with PWABuilder, signed by Pree Import Export Co) and shows the 4 install steps. Shareable link: `https://pree-khata.vercel.app/download/pree-khata.apk`.
- The app is a Trusted Web Activity: it is Chrome showing pree-khata.vercel.app full-screen, so mic, Hindi voice and every website update work in the app automatically — a new APK is only needed to change the app's name / icon.
- `/.well-known/assetlinks.json` proves the app belongs to this website (no address bar inside the app). It must contain the SHA-256 of the signing key.
- **Keep the PWABuilder zip safe (signing.keystore + signing-key-info.txt).** Every future APK / Play Store upload must be signed with the same key. Never put it in this public repo.
- iPhone: Apple allows no app files from websites → "Add to Home Screen" guide (App Store needs an Apple Developer account).
