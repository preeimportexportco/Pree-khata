# Pree Khata v3 — Billing, Stock & E-Way Bill portal

Static frontend (Tailwind + Supabase JS) + two Vercel API functions. No build step.

```
index.html          app shell + login screen
config.js           Supabase client, roles, helpers, router        ← paste publishable key here
auth.js             login screen: User/Client/Staff login + "Login as admin" (email or admin username)
staff.js            Staff Logins page for the Shop Owner (and admin): cashier / operator IDs
whatsapp-bot.js     WhatsApp/voice bill entry + Live Bills
masters.js          Stock & Warehouses (HSN) · Parties / Udhaar (GSTIN, address)
reports.js          Warehouse / Day / Client sales · Warehouse stock
eway-bill.js        E-Way Bills via NIC (generate · change vehicle · cancel · print)
admin-portal.js     Super Admin: clients, plans, GST, logos, owner logins, Admin Accounts, E-Way API logins
                    (loaded ONLY after an admin logs in — never sent to clients/staff)
api/admin.js        server: owner logins, Admin Accounts (add / reset / change ID), E-Way credentials
api/staff.js        server: Shop Owner (or admin) manages that shop's staff logins
api/eway.js         server: builds NIC payload, calls GSP, saves E-Way Bill no. on bills
api/_lib/*.js       shared server code + NIC encryption (RSA + AES-256)
supabase/setup.sql  run once (re-run after updates): columns, roles, security rules, bill audit trigger
supabase/fix-admin.sql  make an existing Supabase user the Super Admin (fixes admin login)
```

## 1. Supabase (5 minutes)
1. **SQL Editor** → paste and run `supabase/setup.sql`. (Safe to re-run. It removes any old "allow all" policies.)
2. **Authentication → Users → Add user** → your email + password, tick *Auto Confirm*.
3. Open `supabase/fix-admin.sql`, put your email at the top, run it. It confirms the email, creates/repairs your admin profile and prints the result.
4. Log in with **Login as admin** → your full email (e.g. preeimportexportco@gmail.com) + password.
5. **Authentication → Sign In / Providers → Email** → turn **off** "Allow new users to sign up".
6. (Optional) **Database → Publications → supabase_realtime** → enable `bills` (live bill refresh).

## 2. Code
- `config.js` → replace `PASTE_YOUR_SB_PUBLISHABLE_KEY_HERE` with your **publishable/anon** key.
- Push the folder to GitHub → import in Vercel (Framework: *Other*, no build command).

## 3. Vercel environment variables (Settings → Environment Variables)
| Name | Value |
|---|---|
| `SUPABASE_URL` | `https://vwkavmngvqjrfiiksml.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → **service_role / secret** key (never put this in config.js) |
| `LOGIN_EMAIL_DOMAIN` | `login.preekhata.app` (must match `PK.LOGIN_DOMAIN` in config.js) |
| `EWB_MODE` | `simulator` for now → `live` once your GSP is ready |

Redeploy after adding variables.

## 4. Roles
| Role | Logs in from | Sees | Can manage |
|---|---|---|---|
| Super Admin | **Login as admin** (email or admin username) | all clients | clients, plans, GST, logos, owner logins, staff logins, admin accounts |
| Shop Owner (`client`) | User / Client / Staff login | own shop | own shop's **Staff Logins** |
| Staff (`staff`) | User / Client / Staff login | own shop | nothing (makes bills, parties, stock) |

Every bill stores **who made it** (`created_by_user_id`, `created_by_name`). The database trigger sets it from the real login, so it can't be faked. It shows on bill rows, the bill preview, E-Way list/slip and the **Staff-wise** report.

## 5. Owner logins
Admin → **Super Admin Portal** → client row → **+ Create login** (User ID + auto password) → copy / send on WhatsApp.
**Manage** = reset password, change User ID, disable/enable, delete. Clients have no option to change these.
Setting a client's plan to **Suspended** also blocks all its data.

## 6. Real government E-Way Bills
1. Sign up with a GSP that offers NIC pass-through E-Way APIs (e.g. ClearTax EWB-GSP, Vayana, Adaequare, TaxPro, Cygnet). Get: base URL, their public key (PEM), their auth header/token.
2. Each client (GSTIN) logs in to **ewaybillgst.gov.in → Registration → For GSP** → selects your GSP → creates an **API username + password**.
3. Admin → client → **Edit** → fill GSTIN, address, place, pincode, state, and the **E-Way API username/password** (stored server-side only).
4. Items need **HSN** (Stock → Edit). Parties need address, place, pincode, state (GSTIN if registered; otherwise sent as URP).
5. Vercel env:

| Name | Example |
|---|---|
| `EWB_MODE` | `live` |
| `EWB_ENV` | `sandbox` while testing, then `production` |
| `EWB_BASE_URL` | e.g. `https://api-sandbox.clear.in/ewb-gsp/v1.03` |
| `EWB_AUTH_PATH` | `/auth` (some GSPs: `/authenticate`) |
| `EWB_API_PATH` | `/ewayapi` |
| `EWB_AUTH_STYLE` | `v103` (whole payload encrypted) or `legacy` |
| `EWB_PUBLIC_KEY` | PEM from GSP, newlines as `\n` |
| `EWB_GSP_HEADERS` | e.g. `{"X-CT-Auth-Token":"your-token"}` |

Test in your GSP's sandbox with their test GSTINs first. Each GSP has small differences in paths and headers, so the settings above are configurable. Check them against your GSP's docs during sandbox testing. The slip shows **SIMULATOR**, **GSP SANDBOX** or **NIC LIVE**, so test bills are never mistaken for real ones.

## Admin login not working?
Run `supabase/fix-admin.sql` with your email. Common causes it fixes: email typed in a different letter case in the old insert (it silently inserted 0 rows), email not confirmed, or the old `login_id 'admin'` row clashing. The login screen also shows the exact Supabase error under the message.
