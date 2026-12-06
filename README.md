# Rupee Ledger

A personal INR ledger for GitHub Pages, with a private Google Sheet as its database and a browser copy for fast entry. The first visit opens the setup guide on Overview. Reopen it anytime under **Sheets & data → Setup guide**.

## 1. Publish on GitHub Pages

1. Extract the ZIP on your computer. Upload the extracted files and the entire `vendor` folder to the root of your GitHub repository. The root should contain `index.html`, `styles.css`, `ledger-core.js`, `workbook-import.js`, `google-sheets.js`, `app.js` and `.nojekyll`. If you already host the previous release, replace its site files at the same path.
2. Commit the files to your publishing branch, usually `main`.
3. In the repository, open **Settings → Pages → Build and deployment**. Choose **Deploy from a branch**, select **main** and **/(root)**, and click **Save**.
4. After deployment finishes, open **Visit site**. The URL for a project site usually looks like `https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/`. Keep that URL for daily use.
5. When upgrading, close tabs running the previous release and reload the new site. The same browser profile and Pages path retain the original ledger. Use a JSON backup to move between paths or devices.

Only the application files belong in the repository. Keep financial workbooks, exports and backups private. The static site needs no build command. To try the app locally, run `python -m http.server 8000` in the extracted folder and open `http://localhost:8000`.

[GitHub Pages publishing instructions](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## 2. Enable Google sign-in once

1. Open Google Cloud Console. Create or select a project, go to **APIs & Services → Library**, find **Google Sheets API**, and click **Enable**.
2. Open **Google Auth Platform**. If prompted, choose **Get started**. Under **Branding**, supply the app name, user support email and developer contact. Under **Audience**, choose **External** for a personal Gmail account. While the app is in Testing, add your Google address under **Test users**.
3. Under **Data Access**, add the scope `https://www.googleapis.com/auth/spreadsheets`. Google may describe this permission as access to your spreadsheets. The application uses it to create a sheet or open the sheet ID you supply.
4. Under **Clients**, create a client of type **Web application**. Add your Pages origin to **Authorized JavaScript origins**. For a site at `https://vaibhav-example.github.io/rupee-ledger/`, enter `https://vaibhav-example.github.io`. If you use a custom domain, enter its HTTPS origin instead. For a local test, also add `http://localhost:8000`.
5. Copy the **Client ID**, which ends with `.apps.googleusercontent.com`. Open the deployed site and select **Sheets & data → Connect Google**. Paste the ID and sign in with your test account. The client secret is never needed.
6. The app remembers the client ID and sheet selection on this device. Google access tokens stay in memory. Reconnect after reopening the app or when the sign-in expires. A second device needs the client ID and the active sheet URL.

[Google Cloud Console](https://console.cloud.google.com/) · [Google OAuth setup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid) · [Google token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model)

## 3. Choose the active spreadsheet

| Goal | In Sheets & data |
| --- | --- |
| Begin with an empty sheet | Choose **Create sheet → Start a blank ledger**. If device records exist, confirm the switch and keep the downloaded JSON backup. |
| Move all current records to a new sheet | Choose **Create sheet → Copy current ledger and use the new sheet**. This copies historical transactions, accounts, card statements, people, category settings, repeat links and collections. The app reads back the destination before switching. |
| Attach an unused spreadsheet | Choose **Attach sheet**, paste its URL or ID, select **Use current ledger; preserve existing tabs**, review the count and choose **Initialize and connect**. You need edit access. |
| Open an existing Rupee Ledger database | Choose **Attach sheet** and paste its URL. Choose **Merge device records** or **Use the sheet as it is**. Merge checks stable record IDs. The sheet-only option downloads a backup if device records differ. |
| Import old data without changing the active destination | Choose **Import Google Sheet** or **Choose Excel file**. Preview and confirm the rows. |

### Example migration from an old Google Sheet

1. Select **Import Google Sheet** and paste the old spreadsheet URL.
2. For the original monthly workbook layout, choose **Import matching monthly workbook tabs**. The import includes income, expenses, card repayments, transfers, opening balances and credit limits. Reporting months come from tab names such as “Nov 2026”.
3. For a flat transaction table, choose **Map columns in [tab]**. Select the header row. Map Description and Amount, then any date, reporting month, type, accounts, category, status and notes. A reporting month column uses YYYY-MM. Dates can be native Sheet dates, YYYY-MM-DD, or DD/MM/YYYY. A missing month and date use the fallback month you chose.
4. Review the new and previously imported counts and confirm. For several flat tabs, repeat for each tab. Source row IDs make a repeat import of the same rows idempotent. Complete the import before reordering the source sheet.
5. Check **Transactions → All months**. Then select **Create sheet → Copy current ledger and use the new sheet**, enter a name, and confirm.
6. Open the linked spreadsheet and check **RL Transactions**. Record one new expense and wait for **Synced**. Future changes go to this new spreadsheet. The source remains available.

Existing unrelated tabs are preserved. The app adds five data tabs named **RL Transactions**, **RL Accounts**, **RL Bills**, **RL People** and **RL Categories**, plus a hidden **RL Revision** tab for coordinating writes. Keep their names, headers and record IDs intact. Use the app for record changes. Separate tabs in the same spreadsheet can contain your own reports and formulas.

## Daily use

| Task | Where to find it | What happens |
| --- | --- | --- |
| Add or retire a category | **Transactions → Manage categories** | Add expense or income categories. Remove hides a name from suggestions and preserves historical labels. Restore makes it available again. |
| Post monthly transactions | **Add expense → Repeat monthly**, then **Transactions → Post monthly repeats** | Select a future month, choose entries, adjust amounts and post them together. The same template can post once per month. A day such as the 31st moves to the last day of a shorter month. Edit the original template to change future defaults or stop a repeat. |
| Add several expenses | **Add in bulk → Enter rows** | Use **Add row** for each purchase. **Person or repeat** exposes the optional share and repeat settings for a row. A bad row keeps the whole batch open for correction. |
| Paste a spreadsheet | **Add in bulk → Paste or CSV** | Paste rows or choose a CSV. Preview, then import. With no header, use Description and Amount, or Date, Description, Amount, Account, Category and Status. |
| Explore a period | **Overview → Filters / Chart view** | Choose bar chart, line graph, pie, doughnut, category ranking or data table. The same filters drive totals, charts and recent entries. Bar and line views also show exact amounts. |
| Find a transaction | **Transactions** | Select a reporting month or All months. Filter by text, date range, amount range, category, account, type, status, person or monthly repeat. Scroll the single ledger table. Export CSV uses the entire filtered result. |
| Record a card statement | **Accounts → [credit card] → Add bill** | Enter the statement amount, generation date and due date. The statement lists the remaining balance and flags overdue amounts. |
| Record a bill payment | **Accounts → [statement] → Pay bill** | Select a bank or cash account and record a partial or full payment. The app updates the statement, funding account and credit card. This records the payment in the ledger. Make the actual payment through your bank. |
| Track an expense for another person | **Add expense → Person who owes you / Their share** | Record the full purchase as an expense. Enter any share up to that amount, or leave the share blank for the full expense. The balance appears under People. |
| Track an existing amount owed | **People → Add amount owed** | Create an opening claim without recording the original purchase again. Add a person separately when useful. |
| Record money received back | **People → Collect** | Choose the claim, amount, date and deposit account. A partial collection reduces the balance. A full collection settles the claim. |
| Keep a complete backup | **Sheets & data → Download JSON** | Includes account openings, statements, transactions, people, categories, repeats and links. Restore replaces the active ledger after confirmation and syncs the replacement to a connected sheet. |

A ₹1,000 expense with a ₹400 share due from a friend produces ₹1,000 of recorded spending and a ₹400 claim. Collecting ₹150 credits the deposit account and leaves ₹250 to collect. Collections and card repayments are excluded from income and spending totals to avoid double counting. A card’s estimated credit used comes from its opening and posted transactions. A statement records the amount billed by the issuer.

## Sync and recovery

- Saves commit to browser storage first. After a sheet is attached, the app queues each change in the same local save. While the app is open and signed in, it sends creates, edits and deletions to the active sheet. It also checks for changes from other devices.
- The status badge and **Sheets & data** distinguish pending, syncing, synced and sign-in-required states. If offline, continue entering transactions on the open page. Reopen the same URL and sign in again to send queued changes. Keep the device copy until the status shows **Synced**.
- A failed save displays an error. For example, browser storage may be full or blocked. The entry form stays open so you can correct the problem and retry. Private windows or clearing site data can remove the browser copy, including pending changes.
- Repeated requests match stable IDs. A revision check guards each cloud write batch. Independent changes from two devices merge. If both changed the same record, open **Review conflicts** and choose each version. For incompatible linked changes such as two collections exceeding one claim, review and correct the locally pending transaction, then sync again.
- **Sync now** retries immediately. On an expired token, select **Connect Google** and use an account with edit access. On an origin error, compare the browser’s origin with the authorized JavaScript origin in the Web client settings. On a consent error in Testing, verify the sign-in email is listed as a test user.
- If creation is interrupted, check Google Drive for the chosen title before creating another file. Use **Attach sheet** to resume with an existing destination. The active link changes only after the copy has been verified.

The inherited ledger limit is 20,000 transactions and the bulk form accepts up to 1,000 rows per batch. Available browser storage can be lower for long records. A JSON backup is the portable copy of the whole database. CSV is a transaction export, and restoring linked transactions from CSV requires their referenced statements and claims.

[Google Sheets batch updates](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate)
