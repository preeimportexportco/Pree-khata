# Pree Khata v2 — Billing, Stock & E-Way Bill portal

Static frontend (Tailwind + Supabase JS) + two Vercel API functions. No build step.

```
index.html          app shell + login screen
config.js           Supabase client, roles, helpers, router        ← paste publishable key here
auth.js             login (User ID + password), logout, admin password
whatsapp-bot.js     WhatsApp/voice bill entry + Live Bills
masters.js          Stock & Warehouses (HSN) · Parties / Udhaar (GSTIN, address)
reports.js          Warehouse / Day / Client sales · Warehouse stock
eway-bill.js        E-Way Bills via NIC (generate · change vehicle · cancel · print)
admin-portal.js     Super Admin: clients, plans, GST, logos, client logins, E-Way API logins
api/admin.js        server: create/reset/rename/disable/delete client logins, E-Way credentials
api/eway.js         server: builds NIC payload, calls GSP, saves E-Way Bill no. on bills
api/_lib/*.js       shared server code + NIC encryption (RSA + AES-256)
supabase/setup.sql  run once: new columns, logins table, security rules (RLS)
```

## 1. Supabase (5 minutes)
1. **SQL Editor** → paste and run `supabase/setup.sql`. (Safe to re-run. It removes any old "allow all" policies.)
2. **Authentication → Users → Add user** → your email + password, tick *Auto Confirm*.
3. In SQL Editor, run the line at the end of `setup.sql` with your email (makes you Super Admin).
4. **Authentication → Sign In / Providers → Email** → turn **off** "Allow new users to sign up".
5. (Optional) **Database → Publications → supabase_realtime** → enable `bills` (live bill refresh).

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

## 4. Client logins
Admin → **Super Admin Portal** → client row → **+ Create login** (User ID + auto password) → copy / send on WhatsApp.
**Manage** = reset password, change User ID, disable/enable, delete. Clients have no option to change these.
Setting a client's plan to **Suspended** also blocks all its data.

## 5. Real government E-Way Bills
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
