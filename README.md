# Pree Khata v5 — Billing, Stock & E-Way Bill portal (production)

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
