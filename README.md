# Family Planning Portal — Babak Super Health Center

FP supply inventory for the RHU/SHC and its barangay health stations.
Static site on **GitHub Pages**, data and logins on **Supabase**.

- **Admin**: encodes FP supply batches (Brand Name, Batch #, LOT #, Expiry, Quantity, Remaining), distributes stock to barangays, reviews and approves monthly reports, prints a consolidated report.
- **Barangay Level**: confirms deliveries, fills in the monthly *Family Planning Inventory and Order Form*, submits it to Admin, prints it.

## Setup

### 1. Supabase
1. Create a new project at supabase.com.
2. Open **SQL Editor › New query**, paste all of `supabase/schema.sql`, click **Run**.
3. **Authentication › Sign In / Providers › Email**: keep Email on. Turn **Confirm email** off if you don't want staff to confirm by email first. If you leave it on, staff must click the link in the email before they can sign in.
4. **Authentication › URL Configuration**: set **Site URL** to your GitHub Pages address (step 3), e.g. `https://ernie1213.github.io/fp-portal/`.
5. **Project Settings › API**: copy the **Project URL** and **anon public** key.

### 2. Config
Edit `js/config.js` and paste the two values:
```js
export const SUPABASE_URL = 'https://xxxx.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJ...';
```
The anon key is safe to publish. Row Level Security in the schema controls who sees what.

### 3. GitHub Pages
1. Create a repo (e.g. `fp-portal`) and upload all these files (keep the folders).
2. **Settings › Pages › Build and deployment**: Source = *Deploy from a branch*, Branch = `main`, folder `/ (root)`. Save.
3. After a minute the site is live at `https://<username>.github.io/fp-portal/`.

### 4. First Admin
1. Open `https://<site>/#signup` and create your Admin account with your email.
2. In Supabase **SQL Editor** run:
   ```sql
   update public.profiles set role = 'admin' where email = 'your-email@example.com';
   ```
3. Sign in with your email. Go to **Settings** and fill in the Noted by name.

### 5. Barangay accounts
In **Barangays & Accounts › Add Barangay**, type the barangay name, the **BHS name** and a password.
The BHS name is the username and the default password is `Admin123@`, e.g. the midwife signs in with `BHS San Antonio` / `Admin123@`, then uses **Change password** in the menu.
"Confirm email" must be **off** in Supabase (Authentication › Sign In / Providers › Email) for this to work.
Admin can **Reset password** or **Delete** any account from the same screen.

## How the numbers work

| Column | Source |
|---|---|
| Beginning Balance | Typed by the barangay. Starts filled with the Ending Balance of their latest earlier report, so they only change it if their count is different (e.g. a fresh start in January 2027). |
| Received from Babak Super Health Center | Deliveries from Admin that the barangay **confirmed** during the month |
| Adjustment: Additional / Pullout | Typed by the barangay |
| Total Available | Beginning + Received + Additional − Pullout, automatic |
| Total Issuance | Typed by the barangay (monthly total) |
| Ending Balance | Total Available − Total Issuance, automatic. Can't go below zero when submitting |
| Remarks | Typed by the barangay |

Admin encodes each batch with its source (DOH or Others). Barangays only see stock as received from Babak Super Health Center.

- **Remaining** per batch = Quantity − everything distributed from it. The database blocks distributing more than what's left, and blocks sending out expired batches.
- Barangays can delete their own draft or returned report; Admin can delete any report.
- The **Consolidated Report** is the SHC's own form: Received (DOH Central / Others) = batches encoded that month, Total Issuance = stock sent to barangays that month.
- **Report by Commodity** (Admin): pick a commodity and month; one row per barangay plus a TOTAL row, from submitted and approved reports only.
- A submitted report is locked. Admin can **Approve** it or **Return** it with a note. A returned report can be edited and submitted again.
- **Reorder levels** (Settings) turn on low-stock warnings for barangays.

## Files
```
index.html          app page
css/style.css       styles + printable form layout (A4 landscape)
js/config.js        your Supabase URL + anon key
js/app.js           login, menu, routing
js/admin.js         Admin screens
js/barangay.js      Barangay screens
js/report.js        form logic, totals, print
js/util.js, store.js, refs.js, supa.js   helpers
supabase/schema.sql tables, security rules, stock checks
```
