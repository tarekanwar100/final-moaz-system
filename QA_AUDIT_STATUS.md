# Ma'Adh Exchange Demo — QA Audit & Repair Status

**Source archive:** `MAADH_DEMO_STATIC_v1` supplied on 2026-12-15  
**Working build:** `MAADH_DEMO_STATIC_v1_QA_WORKING`  
**Status:** Interim repair build — **NOT yet approved for client production use**

**Latest QA pass:** 2026-12-15 — Stage 8 integrated business-day and print-render acceptance review  
**Original archive:** preserved unchanged; all edits are in this separate working copy.

## 1. Verification completed in this pass

- Inspected the Arabic README, application entry point, IndexedDB layer, store/business logic, shared posting engine, and feature view modules.
- `node --check` passed for all **28 application/shared JavaScript files** (plus the QA test file; 29 JavaScript files total).
- Shared posting-engine tests passed for cash exchange, account exchange, and reversal of both account ledger legs.
- Local-currency display and input precision was corrected across the view modules: local-equivalent totals, commissions, invoice settlements, and document-edit amount fields now use the selected office currency decimals; foreign-currency edit fields use their own currency precision.
- Added a Node test suite at `qa-tests/posting-engine.test.js`: **13/13 tests passed**, including KWD (3 decimals), IQD (0 decimals), and static guards against hard-coded precision in view display/input paths and document-edit currency mapping.
- A lightweight in-memory IndexedDB test double exercised `createNumbered()` success and validation-abort behavior: document number allocated, all requested rows written together, rejected validation wrote nothing, and the sequence was not consumed. This is a simulated test, **not** a real browser IndexedDB certification.
- Delete/edit negative-balance checks were changed to calculate before/after balances from fresh IndexedDB rows loaded inside the same readwrite transaction, rather than the current tab's potentially stale in-memory cache. The transaction includes vaults, banks, customers, transactions, ledger, bank transfers, vault transfers, inter-office transfers, and invoices.
- Document edit now checks the same role permission required to create that document type; the edit button is hidden when that permission is absent. Delete remains owner-only. Added role-permission and snapshot-guard regression tests.
- Dynamic seed-rate test passed with USD selected as the local currency; TND remains a foreign currency and USD receives no self-rate.
- Office document-counter test passed: both exchange legs count as one document, and the counter includes all financial document types reviewed.
- No real browser end-to-end, two-tab concurrency, print/PDF, or full financial acceptance run has been completed. An attempt to open both the local HTTP test server and the local file URL in headless Chromium was blocked by the environment policy (the browser displayed “Your organization doesn’t allow you to view this site”), so no browser-level result is claimed.

Run the included tests from the project root with:

```bash
node --test qa-tests/posting-engine.test.js
```

## 2. Confirmed source defects and repair status

| Area | Confirmed issue | Working-copy change | Status |
|---|---|---|---|
| Local currency | Office document counter used incorrect collection names and omitted several document stores | Counter now reads actual transaction collection, groups exchange legs once, and counts invoices, transfers, account transfers, bank transfers, swaps, and inter-office transfers | Repaired; Node-tested |
| Local currency lock | Currency could be changed because not all financial documents were counted, and the check was based on cached data | `setOfficeLocalCurrency()` now reads the office and document stores and writes the office currency inside one IndexedDB transaction | Implemented; real multi-tab test pending |
| Local currency selection | Initial rate setup depended on a static `is_local` flag | Seed logic now updates existing `is_local` flags and uses the selected local code; local currency market rate is set to 1 and excluded from foreign-rate seeding | Repaired; Node-tested |
| UI and print labels | Local-currency descriptions contained fixed LYD/Libyan-dinar wording and generic “dinar” labels | Reviewed invoice, exchange, and receipt UI wording now uses the selected office local-currency name; legacy storage field names remain unchanged for compatibility | Reviewed views repaired; full print review pending |
| Vault transfer | Source vault balance was not guarded | Source balance is recalculated from a transaction snapshot and checked in the same readwrite transaction that saves the transfer | Implemented; browser concurrency test pending |
| Delete/edit negative-balance guard | Before/after balance comparison used the current tab's cached arrays, which can be stale when another tab changes balances | Both flows now load the balance-related stores inside the same IndexedDB readwrite transaction and simulate reversal writes against that snapshot | Implemented; 2 regression tests passed; real two-tab test pending |
| Document edit permissions | `editDocument()` did not enforce a permission check at the store boundary, and the edit button was rendered for every role | Edit now requires the matching create permission by document type; UI hides the button when permission is absent | Implemented; role-permission test passed |
| Exchange | Pay and take legs were posted sequentially, could leave a partial exchange, and used separate numbers | `addExchange()` now builds both legs and all ledger/outbox rows under one numbered IndexedDB transaction, shares one exchange number/identity, and validates the outgoing side before commit | Implemented; posting-engine tests passed; browser fault-injection pending |
| Receipt/payment | Balance checks could run before the write transaction | Cash vault, bank, customer-balance, source-account, office, and local-currency checks now run from transaction snapshots before the same transaction commits the document | Implemented; real IndexedDB concurrency pending |
| Currency swap | Customer balance check was outside the write transaction | Customer balance and source/destination vault references are validated inside the numbered transaction; ledger and outbox rows are committed together | Implemented; browser test pending |
| Customer-account transfer | Customer balance and office position were calculated from cached state | Balance and office-position checks now use transaction snapshots before the transfer and ledger rows are committed | Implemented; browser concurrency test pending |
| Bank/cash transfer | Source balance was taken from cached balance data | Source account, destination account, currency, and current balance are revalidated in the same numbered transaction; outbox row is included | Implemented; browser test pending |
| Invoice | Invoice creation did not validate current selected settlement account inside the write transaction | Local-currency and selected vault/bank account are revalidated; invoice and outbox rows commit together | Implemented; browser test pending |
| Pending invoice settlement | Multiple pending bank receipts could reserve more than the remaining invoice amount | Invoice now exposes `available = total - completed - pending`; settlement checks and transactional validation reserve pending receipts | Implemented; Node-tested for status calculation |
| Bank status | Status, invoice ledger posting/reversal, and outbox could be written separately | Status change, settlement ledger entry/reversal, outbox rows, and audit row now share one IndexedDB transaction | Implemented; browser failure-injection pending |
| Inter-office transfer | Outbound cash check and status transitions could rely on cached state or separate writes | Outbound balance check is transactional; receive/return/cancel transitions now re-read current status and commit status plus outbox atomically | Implemented; cross-office end-to-end test pending |
| Active office | A second tab could change the active office while another operation was being prepared | `offices` and `settings` are included as shared write locks; numbered operations validate the current office snapshot; `setActiveOffice()` and `saveSettings()` use atomic settings writes | Implemented; real two-tab test pending |

## 3. Important implementation notes

- The office-local currency is TND in the supplied demo setup. The system still supports LYD as a legitimate **foreign currency**; the LYD currency record, symbol, and exchange-rate table entry must remain. Only fixed assumptions that treat LYD as the office's local currency are incorrect.
- Legacy field names such as `lyd_minor`, `total_lyd_minor`, and `toLyd()` are retained because they represent the historic local-currency storage contract in this demo. Their values now follow the office local-currency setting. Renaming these fields would require a separately planned migration and compatibility tests.
- The `offices` and `settings` stores are deliberately included in financial write transactions as shared locks. This serializes financial writes against local-currency and active-office changes. It is a conservative correctness choice for the current small-user deployment; load/performance should be measured before scaling to many offices/users.
- The numbered write API now supports `readStores` and synchronous `validate(rows)`. Validation must remain synchronous and must not perform network calls or start unrelated asynchronous work. Any thrown validation error aborts the transaction.
- Outbox rows for the reviewed create/status flows are now committed with the financial rows rather than afterward.

## 4. Open risks — must be completed before release

1. **Real browser IndexedDB tests:** run the application in Chromium/Firefox with a fresh database and with an upgraded existing database; verify commit/abort behavior and transaction lifetime in the actual browser.
2. **Two-tab concurrency:** attempt simultaneous withdrawals/transfers from the same vault, simultaneous customer-account debits, bank transfers, invoice settlements, local-currency changes, and active-office switches. Confirm only valid transactions commit.
3. **Document edit remains a staged multi-transaction workflow:** a durable recovery journal and idempotent audit token now restore the original document after an interrupted edit, or finalize an already-committed corrected document without duplicating it. This is recoverable by design but is not yet one indivisible IndexedDB transaction. Validate forced tab/process termination and recovery in a real browser before release.
4. **Delete/reversal consistency:** verify the new snapshot-based `negativesAfter()` guard with actual concurrent tabs and failure injection; confirm every cancellation/edit path takes the same locks as all balance-changing operations.
5. **Full accounting scenarios:** test receipt/payment, foreign-currency local legs, commissions, exchange, swaps, customer transfers, invoices, pending/completed/returned bank receipts, cash/bank transfers, inter-office transfers, cancellations, edits, and reversals with exact expected balances.
6. **Reports and close:** reconcile vault statements, bank statements, customer ledgers, daily totals, trial balance, profitability, and cash-count close/reopen against independently calculated expected results.
7. **Backup and recovery:** test export/import, interrupted restore, schema upgrade, and recovery from a corrupted or partial backup.
8. **Permissions and audit:** verify owner/manager/keeper access and confirm every override, status change, reversal, edit, and archive has the required reason and audit record.
9. **UI acceptance:** verify every screen, responsive layout, print output, Arabic number-to-words output, and local-currency labels in the actual browser.
10. **Initial rate data:** seed rates are fallback values only. Confirm current market rates from the office's chosen source before any live financial use.
11. **Browser test harness:** rerun IndexedDB commit/abort, two-tab concurrency, edit/delete failure injection, printing, and UI acceptance in a permitted Chromium/Firefox environment.

## 5. Release decision

This working copy contains meaningful repairs to currency handling, transactional validation, exchange posting, invoice reservation, bank-status transitions, and office-state locking. It is still an **interim QA build**, not a certified accounting release. Do not replace the agreed demo or primary project branch with it until the open risks above are tested and a client acceptance checklist is signed off.


## 6. Latest repair pass — crash-safe document edit recovery and delete outbox

**Pass date:** 2026-12-15  
**Build:** 18 (interim QA only)

### Implemented

- Document edit now writes a durable `doc_edit_pending` recovery journal in the same IndexedDB transaction that hides the original document and its reversal rows.
- The journal stores the original editable input, document kind/ID/number, office, reversal guard key, and an idempotency token.
- The corrected document's audit row carries that token and is committed in the same transaction as the corrected financial records. If the app crashes after posting but before journal cleanup, the next authenticated startup detects the committed token and only cleans up the journal; it does not post a duplicate. The active edit path also checks the token after a post-commit secondary error, so it will not incorrectly restore the old document over a corrected document that already committed.
- If the app crashes after reversal but before corrected posting, the next authenticated startup reposts the saved original input under the same document number with a recovery audit marker, then clears the reversal guard and journal. If the logged-in user lacks the relevant edit permission, recovery stops with an explicit message and asks for a user with the required permission; the app does not silently continue into normal use.
- If corrected posting fails during an active edit, the same tokenized recovery path restores the previous values. A cleanup failure after successful posting is deliberately not treated as a posting failure, preventing an erroneous second restoration.
- Edit-stage hidden original/reversal rows now enqueue all corresponding outbox records in the same IndexedDB transaction. A pending recovery state blocks further protected financial writes until recovery completes.
- Delete-stage hidden original/reversal rows now enqueue all corresponding outbox records in the same IndexedDB transaction; the prior post-transaction enqueue of only the source document was removed. Audit, reversal rows, hidden source rows, guard, and outbox updates now commit together.
- Bumped app-shell/cache version to 18 so browsers do not continue serving the old cached files.

### Tests run

- `node --check` passed for all application/shared JavaScript files and the QA test file.
- `node --test qa-tests/posting-engine.test.js`: **20/20 passed**.
- Added regression checks for durable edit journaling, idempotent token-based recovery, authenticated recovery invocation, write blocking while recovery is pending, post-commit error handling, and delete/reversal/outbox atomicity.

### Limitations and remaining acceptance work

- The new recovery behavior has static regression coverage but has **not yet** been fault-injected in a real browser with IndexedDB and forced tab/process termination.
- Two-tab concurrency, full financial scenario reconciliation, print/PDF, and backup/restore remain unverified.
- This remains an interim QA build, not a production-approved accounting release.


## 7. Stage 2 — daily cash close, reopen, and closed-day protection

**Pass date:** 2026-12-15  
**Working build:** 19  
**Status:** Implemented in the QA working copy; browser/IndexedDB acceptance remains open.

### Implemented

- Daily cash counts for every active vault on the selected business date are now submitted together through one `DB.runAtomic()` transaction. A partial close is rejected if any active vault has neither an existing close record nor a newly entered count.
- Expected vault balances are calculated from a fresh IndexedDB snapshot inside the same transaction, as-of the selected close date. Future-dated transactions are excluded from the close snapshot.
- Each close record, its outbox upsert, and one audit entry commit together. A failure aborts the whole daily close instead of leaving only some vaults closed.
- Reopening a close requires the existing `cash.count` permission and writes the close update, outbox record, and audit record atomically.
- Added a shared `assertCashDayOpen()` guard. Cash movements dated on or before a closed date are rejected for the affected vault; later-dated movements remain possible. The guard is called from cash receipt/payment, cash exchange, cash invoices, vault transfers, cash/bank transfers, and outgoing inter-office cash transfers.
- Inter-office cash receipts now use the actual receipt business date for the receiving vault balance and statement, rather than backdating the incoming cash to the sender's original dispatch date.
- Changes to a vault's currency or opening balance/date are blocked while affected closed-day counts exist; the check and vault write serialize in one transaction.
- Existing document edit/delete reversal logic already checked affected cash-count closures; it continues to require reopening the affected close before a historical cash document can be changed.

### Tests run

- `node --check` passed for the changed Store and cash view files.
- `node --test qa-tests/*.test.js`: **32/32 passed** (20 existing posting/edit/recovery tests plus 12 daily-close and closed-day tests).
- Runtime unit checks exercise the actual extracted closed-day guard and as-of vault-balance functions: same-vault/same-day and earlier-date writes are blocked, unrelated vaults/offices are unaffected, future activity is excluded, and inter-office receipts are reflected on the actual receipt date.
- Static regression tests verify all listed cash-impacting write paths read the cash-count store in the same IndexedDB transaction, batch close is atomic, and reopen includes audit/outbox records.

### Limitations / acceptance work still required

- No real browser IndexedDB run or two-tab race test has been completed in this environment. The Node suite includes runtime unit tests for the pure business-rule helpers and source-level transaction wiring checks, not a full IndexedDB integration test.
- Manual QA is still needed for closing all vaults, partial input rejection, reopening one vault, then attempting backdated/current/future transactions through every UI path.
- Inter-office receiving across different business dates needs verification in the actual app and sync backend, including older records without `received_business_date`.
- Negative expected vault balances remain a policy question: current demo behavior permits a negative expected balance to represent owner-funded cash; the actual-count treatment should be confirmed with the client/accounting owner before production.
- This remains an interim QA build, not a production-approved accounting release.



## 8. Stage 3 — reporting cut-offs and financial snapshot reconciliation

**Pass date:** 2026-12-15  
**Working build:** 20  
**Status:** First reporting-reliability pass implemented; broader financial reconciliation and browser acceptance remain open.

### Confirmed reporting defects repaired

- The customer trial balance previously called `customerAccounts()` without an end date, so a historical report could include customer-ledger entries posted after the selected period. `customerAccounts(customerId, asOf)` now supports a historical cut-off, and the trial-balance view uses the report's `range.to`.
- The cross-office summary previously calculated customer-held amounts using only ledger activity inside the selected period. This omitted opening customer balances from earlier periods. It now calculates cumulative customer liabilities through the report end date.
- The cross-office cash snapshot previously omitted bank-to-vault transfers and inter-office cash transfers, and did not consistently exclude future-dated cash activity. It now includes dated bank transfers, internal vault transfers, outgoing inter-office cash, and incoming inter-office cash using the actual receipt date. Vault opening dates and cash invoices are also respected.
- The cross-office bank snapshot previously omitted bank-to-bank / bank-to-cash transfer legs and did not cut off future bank activity. Bank balances now include completed transactions, bank-settled invoices, and bank-transfer legs through the selected end date.
- The main report's customer-held-in-vault and customer-held-in-bank helpers previously used current ledger location/balances for historical reports. They now accept an `asOf` date; the vault report uses its period end.
- Invoice status and invoice settlement lookup now accept an `asOf` date. The receivables report excludes invoices issued after the selected end date and calculates paid/due status from settlements through that date. Receivables valuation uses the period-end rate.
- Customer activity summaries and account-transfer profit rows now exclude non-operational/cancelled documents where applicable. Vault movement listings now omit non-operational bank transfers and invoices.
- App/cache version bumped to build 20.

### Tests run

- `node --check` passed for all **31 JavaScript files** under `assets/js`, `shared`, and `qa-tests`.
- `node --test qa-tests/*.test.js`: **39/39 passed** (32 existing tests plus 7 new reporting/reconciliation tests).
- New runtime tests verify historical customer-account balances, cumulative customer liabilities, as-of cash and bank balances with transfer legs, actual inter-office receipt date, historical customer hold location, and invoice settlement cut-offs.

### Remaining reporting / accounting acceptance

- Profit calculation still needs scenario-by-scenario validation against the office's approved accounting policy, especially market-rate selection, spread sign, commission treatment, and account-to-account transfer profit.
- Historical treatment of invoices/documents cancelled after the report end date needs an explicit accounting rule; the current operational filter excludes currently cancelled records rather than reconstructing their historical state at an earlier date.
- Bank reconciliation statements, customer statements, cash close variance, and all report CSV/print exports still need independent scenario checks and browser acceptance.
- Cross-office cash and bank calculations have deterministic Node scenario coverage, but still need validation with real sample data and browser IndexedDB.
- These are Node/runtime helper tests plus source-level checks, not a real browser IndexedDB integration certification.

This is still an interim QA build, not a production-approved accounting release.

## 9. Stage 3 — profit calculation and historical market-rate safeguards

**Pass date:** 2026-12-15  
**Working build:** 21  
**Status:** Targeted profit-report safeguard implemented; accounting-policy approval and broader scenarios remain open.

### Confirmed defect repaired

- `txProfit()` previously called the general historical-rate helper, which falls forward to the newest available quote when no quote exists on or before the transaction date. A backdated transaction could therefore be valued using a later market rate and show a misleading historical spread.
- Profit calculation now only uses a market-rate row dated on or before the transaction business date. If no such quote exists, the spread is left uncalculated (zero) rather than using a later/current rate; the recorded commission remains included.
- Profit rows expose the missing historical quote state, and the profit screen displays a warning with the number of affected movements and an explicit explanation. The UI does not silently present commission-only profit as a fully calculated spread.
- Receipt and payment spread signs remain directionally distinct: receipt uses market minus transaction rate; payment uses transaction rate minus market. Commission is added once as recorded income.
- Account-to-account transfer profit continues to use the stored reference FX result (`fx_minor`) plus the stored commission, rather than recomputing historical FX at today's rate.
- App/cache version bumped to build 21.

### Tests run

- Added `qa-tests/profit-reconciliation.test.js` with five tests covering receipt/payment spread direction, commission addition, historical future-rate exclusion, missing-rate report warning/count, and account-transfer stored FX/commission.
- `node --test qa-tests/*.test.js`: **44/44 passed**.
- JavaScript syntax checks and ZIP integrity are run for the final archive below.

### Remaining accounting acceptance

- Profit policy still needs confirmation from the office/accounting owner: whether market spread is the desired profit basis, which rate source should be authoritative, how manual rate overrides affect profit, and how exchange-leg profit should be attributed when filtering by vault or currency.
- The report currently counts the two transaction legs of one exchange document as two rows/countable movements, although only the foreign-currency leg normally contributes spread. Decide whether the headline count should count documents or accounting legs.
- Historical documents created before any rate snapshot on or before their business date will now be visibly flagged and have no spread estimate. The office must decide whether to backfill historical market quotes or accept commission-only reporting for those records.
- Invoice commission, transfer FX, cancelled-after-period-end historical state, bank reconciliation statements, customer statements, and CSV/print exports still require broader independent scenarios and browser acceptance.
- These tests do not constitute real browser IndexedDB integration certification.

This remains an interim QA build, not a production-approved accounting release.



## 10. Stage 3 — exchange spread direction and independent profit scenarios

**Pass date:** 2026-12-15  
**Working build:** 22  
**Status:** One confirmed profit-sign defect repaired; scenario tests expanded. Accounting policy and browser acceptance remain open.

### Confirmed defect repaired

- Exchange documents are stored as two transaction legs. For cash settlement, the transaction types happen to align with economic receipt/payment direction; for customer-account settlement, those transaction types are reversed so the customer ledger is posted correctly.
- `txProfit()` previously used the transaction type for both settlement modes. This could reverse the exchange spread sign on the foreign-currency leg of a balance-settled exchange.
- Profit direction now follows `exchange_side`: `pay` means the office receives that currency and uses receipt spread direction; `take` means the office delivers that currency and uses payment spread direction. Ordinary receipt/payment documents retain their existing behavior.
- The local-currency leg produces no FX spread, so each exchange document contributes spread on its foreign-currency leg only. The detail report continues to show both accounting movements and its count remains explicitly movement/leg-based.

### Scenario coverage added

- Generated exchange legs through the actual shared PostingEngine for buy/sell and cash/balance settlement combinations. All four scenarios produce the expected positive spread on the foreign leg, zero spread on the local leg, and exactly one spread contribution per exchange document.
- Verified invoice commission inclusion for cash, bank, and credit invoices: one invoice contributes its commission once.
- Generated customer-to-customer transfers through the actual PostingEngine and verified a market-FX gain (+1,000 minor local units) and loss (-1,000) remain stored as such; commission is added once to each, resulting in +1,100 and -900 respectively.

### Tests run

- `node --test qa-tests/*.test.js`: **47/47 passed**.
- JavaScript syntax checks and ZIP integrity are included in the final package validation.
- App/cache version bumped to build 22.

### Remaining accounting acceptance

- Confirm that the market quote stored in `rates.market` is the office-approved profit benchmark, and decide the treatment of manual overrides and missing historical quotes.
- Confirm whether the profit headline should count accounting movements/legs (current behavior) or distinct documents; the screen currently labels the count as movements.
- Confirm invoice commission timing for all settlement states, especially credit invoices and later cancellations/adjustments.
- Historical treatment of documents cancelled after the report end date, bank reconciliation statements, customer statements, and CSV/print exports still need independent scenario checks and browser acceptance.
- No real browser IndexedDB integration certification has been completed.

This remains an interim QA build, not a production-approved accounting release.


## 11. Stage 3 — bank statement completeness and atomic reconciliation

**Pass date:** 2026-12-15  
**Working build:** 23  
**Status:** Bank statement/reconciliation defects repaired in the QA working copy; browser and live IndexedDB acceptance remain open.

### Confirmed defects repaired

- Bank statements previously omitted internal bank-to-bank / cash-to-bank transfer legs from the movement list even though bank balances included those transfers. The statement now includes incoming transfers as receipts and outgoing transfers as payments, so its running balance can account for them.
- The bank movement list now filters cancelled/reversed/removed operational documents consistently and includes bank-settled invoices as completed receipt movements.
- Historical bank balance snapshots now respect the bank opening date; before the opening date, the opening balance is zero.
- Historical bank balance helper used for transaction-snapshot validation now supports an as-of cutoff and excludes future-dated, cancelled, reversed, removed, and non-completed bank receipt/payment rows.
- Reconciliation saving now requires `bank.reconcile`, validates the date range and signer, recalculates the system closing balance from a fresh IndexedDB snapshot inside one readwrite transaction, and writes the reconciliation, outbox event, and audit event atomically.
- Re-saving the same bank and date range now updates the existing reconciliation instead of creating duplicates.
- Bank reconciliation rows label incoming/outgoing internal transfers explicitly and do not link them to a non-existent financial-document route.
- App/service-worker cache version bumped to build 23.

### Tests run

- Added `qa-tests/bank-statement-reconciliation.test.js` with 7 tests covering incoming/outgoing bank transfer signs, cancelled/removed and pending operations, opening-date cutoffs, transfer labels/routes, reconciliation permission/date validation, atomic audit/outbox save and same-period upsert, and snapshot cutoff behavior.
- `node --test qa-tests/*.test.js`: **54/54 passed**.
- JavaScript syntax and ZIP integrity checks are recorded with the build package.

### Remaining acceptance work

- Run actual Chromium/Firefox IndexedDB tests for the new reconciliation transaction and verify transaction abort leaves no partial reconciliation/outbox/audit records.
- Verify a realistic bank statement against an external statement including same-day transfers, invoices, pending/returned receipts, and opening balance.
- Confirm whether the office expects transfer references / bank transaction reference numbers to be captured on internal transfer documents for external statement matching; the current internal transfer schema has no bank reference field.

This remains an interim QA build, not a production-approved accounting release.

## 12. Stage 3 — customer/bank/vault statements and export integrity

**Pass date:** 2026-12-15  
**Working build:** 24  
**Status:** Historical statement cut-offs and statement exports improved in the QA working copy; browser print/PDF acceptance remains open.

### Changes implemented

- `customerLedger(customerId, asOf)` now supports a historical end-date cutoff without changing the no-cutoff behavior used by current customer views.
- Customer statements now accept a selected from/to period, calculate the opening balance from the day before the period, calculate each running balance from that opening amount, and reconcile using `opening + period movements = closing balance`. The statement blocks printing if that equation does not match the ledger-derived closing balance.
- Customer statement invoices are filtered by invoice business date and use the existing historical invoice settlement status helper as of the selected period end.
- Customer statement CSV export now exports structured ledger rows (date, document, debit, credit, running balance), rather than scraping mixed presentation tables.
- Bank print statements now use a selected date range, historical opening and closing balances, and customer-held / office-owned amounts as of the selected end date. Internal transfer movements remain included. Bank CSV includes running balance and status-aware treatment of pending/returned movements.
- Vault statement CSV export uses the same selected period and the same `vaultStats()` movement set shown on screen.
- CSV text cells beginning with spreadsheet formula trigger characters (`=`, `+`, `@`) are prefixed to prevent spreadsheet formula execution; numeric values remain numeric.
- Bank statement summary row markup was normalized into a table footer.
- App/service-worker cache version bumped to build 24.

### Tests run

- Added `qa-tests/statements-exports.test.js` with 7 tests for customer ledger as-of cutoffs, historical customer statement reconciliation wiring, bank statement selected-period opening/closing snapshots, bank movement range filtering, vault export period consistency, CSV formula-injection protection, and reversed date-range rejection.
- `node --test qa-tests/*.test.js`: **61/61 passed**.
- All JavaScript files under `assets/js`, `shared`, and `qa-tests` passed `node --check`.
- ZIP integrity check passed after packaging.

### Remaining acceptance work

- Browser print/PDF visual inspection is still required for long statements, page breaks, RTL tables, and very large ledgers.
- Invoice status uses the existing historical settlement cutoff helper; scenarios involving late cancellation, document correction, or reversal after the selected period still require full browser/financial acceptance.
- Verify customer/bank/vault CSV files in the target Excel version and confirm Arabic headers, decimal precision, and date interpretation.
- No real browser IndexedDB, multi-tab, or printer acceptance certification has been completed.

This remains an interim QA build, not a production-approved accounting release.

## 13. Stage 4 — backup integrity, atomic restore, and IndexedDB lifecycle

**Pass date:** 2026-12-15  
**Working build:** 25  
**Status:** Backup/restore implementation hardened and source/runtime regression coverage added. Browser IndexedDB acceptance was attempted but blocked by the execution environment's Chromium local-network policy; do not treat it as completed.

### Confirmed defects repaired

- The old import flow wrote each store in a separate transaction. A failure halfway through a full restore could leave a partially replaced financial database. Merge/replace now run inside one IndexedDB readwrite transaction spanning the affected stores, audit, outbox, sequences, and settings. A failed write aborts the entire import transaction.
- The old `importBackup()` created the `pre-import` snapshot after importing, so it was not a true pre-change recovery point. Import and internal snapshot restore now commit a consistent pre-import snapshot first, then run the import transaction.
- Full backups previously omitted bank transfers, currency swaps, and audit history. They are now included. Device-local metadata, outbox queue, and local snapshots remain excluded intentionally.
- Backup exports previously read each store in a separate transaction, allowing a backup to combine data from different points in time. `DB.exportAll()` now reads all stores in one readonly transaction.
- Backup payloads are now validated before storage changes: supported schema, required settings, array shape, record IDs, and duplicate IDs per store. Import also requires `backup.write` permission and records an audit entry.
- Exported settings and user records no longer contain PIN/password hashes or salts. Restore preserves credentials already configured on the receiving device; newly imported users arrive without a local PIN/password hash.
- Sequence counters are never moved backwards during merge or restore. The primary “full backup” export now includes sequence counters; the optional lightweight export omits them and warns not to use it to migrate to a new device.
- IndexedDB connections now close on `versionchange`, clear stale connection references, and return an actionable blocked-upgrade error. Database version advanced from 11 to 12; app/service-worker version advanced to 25. No new object stores were required in this schema checkpoint.

### Tests run

- Added `qa-tests/backup-restore-migration.test.js` with 10 tests for backup store coverage, credential sanitization, optional counters, malformed payload rejection, permission enforcement, pre-import snapshot ordering, atomic import wiring, internal restore routing, consistent readonly export, and version-change lifecycle.
- `node --test qa-tests/*.test.js`: **71/71 passed**.
- JavaScript syntax checks passed for all files under `assets/js`, `shared`, and `qa-tests`.
- ZIP integrity check passed after packaging.

### Browser / multi-tab acceptance limitation

- A Chromium IndexedDB harness was prepared to test an actual v11→v12 upgrade, `versionchange` closure, transaction abort atomicity, concurrent read-modify-write serialization, and consistent export. Chromium navigation to the local test origin was blocked by the environment (`ERR_BLOCKED_BY_ADMINISTRATOR`), so those browser tests could not run here.
- Real-browser restore/merge against a copy of the Demo database, deliberate quota/storage failures, two-tab concurrency, and actual user acceptance remain required before production use.

This remains an interim QA build, not a production-approved accounting release.

## 14. Stage 7 — integrated scenarios, posting stress, concurrency review, and security hardening

**Pass date:** 2026-12-15  
**Working build:** 27  
**Status:** Integrated PostingEngine scenarios and 10,000-document CPU stress test pass; session identity and weak-crypto fallbacks hardened. Real IndexedDB concurrency/browser acceptance and production security architecture remain open.

### Changes implemented

- **Session identity now fails closed.** `restoreCurrentUser()` no longer silently selects the first active user when the stored session user ID is missing, stale, or inactive. Application boot only restores an unlocked session when both the time window and a valid current user identity are present; otherwise it clears the session timestamp and returns to login.
- **Removed weak password/PIN hash fallbacks.** The previous non-WebCrypto fallback used a small non-cryptographic hash and `Math.random()`-based salt generation. Password/PIN hashing and salt generation now require WebCrypto (`crypto.subtle` and `crypto.getRandomValues`) and stop with an actionable HTTPS/localhost message if unavailable. Existing PBKDF2 records continue to use the same algorithm/iteration count, so valid existing PBKDF2 credentials remain compatible.
- **Apache baseline response headers added** in `.htaccess`: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and a restrictive Permissions-Policy disabling camera, microphone, and geolocation. No CSP was added because the current app still has inline script/style behavior and requires a separate CSP migration/validation.
- **Integrated financial scenario coverage added** using the actual shared PostingEngine: cash receipt and payment, credit invoice/customer receivable, foreign-to-local vault transfer, and reversal sign/amount consistency.
- **Posting-engine stress test added:** 10,000 sequential financial transaction builds with unique identifiers, positive receipt/payment totals, and a 15-second ceiling. This measures the pure PostingEngine in Node; it is not an IndexedDB/storage throughput test.
- **Concurrency implementation review expanded:** tests assert document numbering, validation snapshots, sequence increment, and financial writes are assembled inside a shared IndexedDB readwrite transaction. This is source/contract verification only, not a live multi-tab race test.
- App/service-worker/update manifest bumped consistently to build 27.

### Tests run

- `node --test qa-tests/*.test.js`: **86/86 passed** (78 prior tests + 8 new stage-7 tests).
- JavaScript syntax: **37/37 files passed** using `node --check`.
- Dedicated stage-7 tests: **8/8 passed**.
- Final ZIP integrity and SHA-256 are recorded with the release artifact.

### Security and architecture limitations that remain

- This is still a browser-only IndexedDB application. Client-side role checks are not a security boundary against a person with local browser/devtools/profile access; a server-backed system with server-side authentication/authorization and protected database access is required for stronger multi-user security.
- No actual Chromium/Firefox IndexedDB multi-tab test was completed in this environment. The 10,000-operation test does not exercise IndexedDB, quota, disk I/O, two simultaneous tabs, or multiple devices.
- No independent penetration test, dependency audit, CSP rollout, printer/PDF visual acceptance, or full-office live-day reconciliation has been completed.
- The new crypto requirement means the app must be opened over HTTPS or localhost in browsers without WebCrypto in non-secure contexts. This matches the documented intended deployment model; do not use `file://` or plain HTTP for acceptance.
- Apache `.htaccess` headers apply only where Apache honors `.htaccess`; deployments on other servers must configure equivalent headers there.

This remains an interim QA build, not a production-approved release. Stage 7 source/runtime tests do not replace browser, IndexedDB, operational, or accounting-owner acceptance.


## 15. Stage 8 — integrated business-day reconciliation and print-render acceptance

**Pass date:** 2026-12-15  
**Working build:** 28  
**Status:** Added independent end-to-end business-day PostingEngine scenarios and verified long Arabic statement pagination in Chromium. Browser IndexedDB and multi-tab acceptance remain blocked by the managed browser policy; no result is claimed for those areas.

### Integrated business-day scenarios added

- Added `qa-tests/business-day-acceptance.test.js` with eight tests that execute the actual shared `PostingEngine` and extract the current production balance/close helpers from `store.js`.
- Full TND business-day scenario: opening vault balance + cash receipt − cash payment + cash invoice including commission + USD-to-TND vault transfer. Expected TND closing balance is 1,156,300 minor units and USD closing balance is 99,000 minor units; both assertions pass.
- Receipt cancellation scenario: the generated reversal neutralizes the original cash receipt exactly once.
- Credit invoice scenario: customer ledger is affected while the cash vault remains unchanged.
- Pending bank receipt scenario: pending amount is not included in cleared bank balance.
- Cash-close guard scenario: same-day and backdated operations are blocked for the closed vault; the next business day remains allowed.
- Inter-office cash scenario: the receiving vault recognizes the transfer on its actual receipt date, not its send date.
- Customer-to-customer transfer scenario: both customer legs balance and the commission is posted exactly once.
- Historical cutoff scenario: future-dated cash activity is excluded from the earlier close snapshot.

### Print/PDF render acceptance

- Chromium 144 generated a six-page A4 PDF from a long Arabic RTL statement fixture containing 150 movement rows.
- PDF text extraction confirmed all 150 movement rows and the total/signature section are present.
- The table column header `البيان` was repeated six times (once per page), confirming the `thead` repeat behavior in Chromium's print renderer.
- The rendered artifact is a **synthetic print fixture**, not a customer statement or a printout from live application data: `MAADH_Build28_Print_Acceptance_Sample.pdf`.
- This verifies the print stylesheet and Chromium's pagination behavior with representative Arabic content. Actual document templates, real customer data, office printer output, and physical printer margins still require acceptance on the target office device.

### Browser IndexedDB limitation

- Attempted to run a dedicated IndexedDB acceptance harness in Chromium against both `file://` and the local HTTP test origin. The managed browser displayed “Your organization doesn’t allow you to view this site” for both origins, so the page scripts did not execute.
- Therefore this stage did **not** certify actual IndexedDB v11→v12 upgrade, atomic abort, backup restore, or two-tab races in Chromium. Those remain release blockers and must be run in a permitted local browser environment.

### Tests run

- `node --test qa-tests/*.test.js`: **98/98 passed**.
- `node --check` over all JavaScript files in `assets/js`, `shared`, and `qa-tests`: **39/39 passed**.
- Chromium print-render smoke test: **6 A4 pages**, 150/150 movement rows extracted, table header repeated 6 times.
- ZIP integrity check passed after packaging; release markers are aligned at build 28.

### Release decision

Build 28 is an expanded QA build, not a production-approved accounting release. It adds no claim of real IndexedDB, multi-tab, live data, or physical-printer acceptance. Remaining requirements include permitted-browser IndexedDB tests, real multi-tab concurrency, actual app-screen print acceptance, real office-day reconciliation using approved sample data, and accounting-owner sign-off on profit policy and financial statements.

## 16. Stage 9 — customer-perspective currency-operation labels

**Pass date:** 2026-12-15  
**Working build:** 30  
**Status:** Implemented terminology-only UI/document/report update. Existing direction codes, posting legs, cash-vault movements, customer-ledger behavior, and settlement logic were not changed.

### Terminology standard

- `sell` direction (office sells currency): **العميل يشتري عملة من المكتب**.
- `buy` direction (office buys currency): **العميل يبيع عملة للمكتب**.

### Surfaces updated

- Currency-operation direction selector and live summary.
- Printed/viewable exchange document title, direction field, and document-list label.
- Stored exchange label and audit description for newly created documents.
- Report captions for incoming/outgoing exchange amounts now describe the currency paid by the customer and the currency received by the customer.
- Service-worker cache and app version advanced together to build 30.

### Verification

- Added `qa-tests/exchange-labels.test.js` to verify customer-perspective label mapping, existing posting-direction/sign logic, and aligned build markers.
- `node --test qa-tests/*.test.js`: **108/108 passed**.
- `node --check` over all JavaScript files in `assets/js`, `shared`, and `qa-tests`: **41/41 passed**.
- ZIP integrity check: passed (72 entries); release markers are aligned at build 30.
- SHA-256: `05481a6717bbff0adc82fb541a02bc09206b54e7122fa5dcd0c1d5557b3202ef`.
- This stage changes labels only. It does not replace the user's live acceptance of both exchange directions and their resulting vault balances.


## 17. Stage 10 — visible vault-report reconciliation checks

**Pass date:** 2026-12-15  
**Working build:** 31  
**Status:** The report now surfaces vault closing-balance discrepancies already calculated by the store layer; full browser and live-office reconciliation remain open.

### Change implemented

- The main balances report now carries the independent `vaultStats().reconcile` result for each vault: whether the period movement roll-forward equals the vault balance independently recalculated from operational records as of the report end date, the independently calculated balance, and the difference.
- The balances report now displays a visible warning naming any vault with a mismatch and showing the currency-specific difference.
- The all-vault statements view now displays the same kind of warning instead of presenting a mismatched closing balance without an alert.
- No posting, balance calculation, cash-close, or accounting policy was changed in this pass; this is a reporting observability improvement.
- App, service-worker cache, and version manifest advanced together to build 31.

### Tests run

- Added two report regression checks for carrying the reconciliation result and displaying warnings on both report surfaces.
- `node --test qa-tests/*.test.js`: **110/110 passed**.
- JavaScript syntax checks are run over all JavaScript files under `assets/js`, `shared`, and `qa-tests`; ZIP integrity is checked after packaging.

### Remaining acceptance

- Exercise the warnings with deliberately inconsistent test records in a permitted browser and confirm the named vault/difference are understandable to the accountant.
- Compare period reports against a real office sample day and confirm all vault roll-forwards match independently counted closing balances.
- The store reconciliation compares two calculations over the application's operational records; it is not an external bank statement or physical cash-count certification.

This remains an interim QA build, not a production-approved accounting release.


## 18. Stage 11 — vault balance operational-record consistency

**Pass date:** 2026-12-15  
**Working build:** 32  
**Status:** A confirmed balance/report inconsistency was repaired in the isolated working copy; browser and live-office acceptance remain open.

### Confirmed defect repaired

- The live vault balance and the transaction-snapshot vault balance helpers could include cancelled, reversed, or document-removed cash transactions, bank-to-cash transfers, vault transfers, inter-office transfers, and cash invoices. The movement statement already filtered non-operational records. This mismatch could therefore create a false vault-reconciliation warning or cause a balance guard to use an amount that the statement did not show.
- The live and snapshot vault-balance paths now apply consistent active-record checks before including each financial record. Deleted, reversed, cancelled, and document-removed records are excluded; date cut-offs and inter-office receipt-date handling are preserved.
- The reversal regression scenario now models the actual atomic delete behavior: the original document is soft-removed in the same commit that creates its reversal row.
- No document-posting format, customer-account logic, exchange pricing, user-facing workflow, or approved UI was changed.
- App and service-worker cache version advanced together to build 32.

### Tests run

- Added `qa-tests/vault-operational-balance.test.js` with runtime tests against the actual store helpers and live Store API. The scenarios include active cash receipt, cancelled receipt, reversal pair, removed receipt, bank/cash transfer, vault transfer, inter-office receipt/cancellation, and cash invoice/cancellation.
- `node --test qa-tests/*.test.js`: **112/112 passed**.
- `node --check` passed for all JavaScript files under `assets/js`, `shared`, and `qa-tests`.
- Baseline Build 31 was preserved separately and its original **110/110** tests passed before changes.

### Remaining acceptance

- Confirm the same cancelled/reversed/removed-record scenarios in real browser IndexedDB using a permitted browser.
- Validate against a copied sample office dataset and verify the vault statement, balance report, office summary, and negative-balance guards all agree.
- This test suite does not certify browser IndexedDB transaction scheduling or multi-tab concurrency.

This remains an interim QA build, not a production-approved accounting release.

## 19. Stage 12 — bank statement period roll-forward regression

**Pass date:** 2026-12-15  
**Working build:** 32 (QA test-suite refresh; no application behavior or release-version change)  
**Status:** Added an independent bank-statement period reconciliation scenario; browser/IndexedDB acceptance remains open.

### Scenario added

- A period begins with an opening balance derived from the day before the selected range.
- The selected period contains completed receipts and payments, a bank-settled invoice, incoming and outgoing bank-to-cash transfers, and a pending receipt.
- A pending receipt remains visible in the bank statement but must not affect the cleared running balance.
- A completed transaction after the selected period must not affect the closing balance.
- The independently rolled-forward statement closing balance must equal `Store.bankBalance(bankId, periodEnd)`.

### Verification

- Added one runtime regression scenario in `qa-tests/bank-statement-reconciliation.test.js`.
- Corrected a stale test description that said version 30 while its assertions already verified build 32; no application version marker was changed.
- `node --test qa-tests/*.test.js`: **113/113 passed**.
- JavaScript syntax checks and ZIP integrity are recorded in the release handoff for this QA refresh.

### Remaining acceptance

- The test exercises the actual Store balance and movement APIs in a Node VM with controlled in-memory data. It is not a real browser IndexedDB transaction test.
- Browser IndexedDB, two-tab concurrency, actual bank-statement print/PDF, and real office bank reconciliation still require acceptance with permitted test data and the accounting owner.

This remains an interim QA build, not a production-approved accounting release.

## 20. Stage 13 — customer multi-currency ledger integrity regression

**Pass date:** 2026-12-15  
**Working build:** 32 (QA-only regression-suite expansion; no application source, UI, schema, or version marker changed)  
**Status:** Added cross-currency customer-statement regression coverage while preserving the protected Build 31 baseline and the existing Build 32 application behavior.

### Scenarios added

- A customer has movements in USD and TND on different dates; the statement must maintain independent running balances per currency rather than combining unlike currencies.
- An as-of statement must exclude future-dated customer ledger entries and entries belonging to another customer.
- A reversal pair remains visible in the customer audit trail while its net customer balance is zero.

### Verification

- Added `qa-tests/customer-ledger-integrity.test.js` using the actual Store customer-ledger and balance APIs.
- `node --test qa-tests/*.test.js`: **115/115 passed**.
- JavaScript syntax checks run across all JavaScript files under `assets/js`, `shared`, and `qa-tests`.
- ZIP integrity checked after packaging.
- No production application code or release-version marker changed in this stage.

### Remaining acceptance

- Confirm customer multi-currency statements with a copied sample office dataset and accounting-owner review.
- Confirm same-day ordering and reversal display in a permitted real browser.
- Real browser IndexedDB, multi-tab concurrency, and production server behavior remain unverified.

This remains an interim QA build, not a production-approved accounting release.

## Stage 14 — Invoice lifecycle integrity (Build 32)

Date: 2026-12-15

Scope: five grouped regression areas were added in `qa-tests/invoice-lifecycle-integrity.test.js`. No production application file, UI, database schema, or release-version marker was changed.

Coverage:
1. Cash invoices: selected-vault balance movement, historical as-of cutoff, daily receipts inclusion, and no customer credit-ledger posting.
2. Credit invoices: exactly one customer receivable ledger entry; no cash-vault or bank movement at issue.
3. Invoice collections: partial/completed collection totals, pending remittance reservation, available amount, state transitions, and returned remittance exclusion.
4. Bank invoices: bank-only posting, completed-vs-pending bank receipt treatment, and historical bank balance cutoff.
5. Cancellation: cancelled cash/bank invoices excluded from vault/bank balances, daily totals, and invoice-profit rows/commission.

Results:
- New Stage 14 tests: 5/5 passed.
- Full regression suite: 120/120 passed (previous 115 + 5 new tests).
- Production code changes: none.
- Browser/real IndexedDB and multi-tab behavior: not exercised by this Node-based suite and remains a separate UAT requirement.

Interpretation note: an invoice with both an outstanding pending remittance and an unpaid remainder remains in `collecting` state. The test explicitly verifies this behavior; a pending remittance is not counted as paid and reserves availability until completed or returned.

## Stage 15 — office-wide financial reconciliation (Build 32)

Date: 2026-12-15

Scope: five grouped runtime regression scenarios added in `qa-tests/office-financial-reconciliation.test.js`. No production application source, UI, database schema, or release-version marker was changed.

Coverage:
1. Cash vault balance, movement statement, and period closing reconciliation, including cancelled and future-dated rows.
2. Customer funds held, customer receivables, and office money kept separate with currency-specific balances and an as-of cutoff.
3. Bank balance includes completed dated movements only and remains separate from cash vault balances.
4. Profit report excludes cancelled and out-of-range transactions and counts invoice/transaction commissions once.
5. Daily cash totals include cash invoices and operational receipts/payments, excluding credit invoices and cancelled documents.

Results:
- New Stage 15 scenarios: 5/5 passed.
- Full regression suite: **125/125 passed** (previous 120 + 5 new scenarios).
- JavaScript syntax checks across `assets/js`, `shared`, and `qa-tests`: passed.
- Production code changes: none; Build 32 remains unchanged.

Scope limitation discovered during source inspection:
- A separate expense/income bookkeeping module is not present in this build. The database upgrade code explicitly removes legacy `expenses` and `expense_categories` stores. Therefore this stage does not certify standalone expense/income posting or net-profit-after-expenses behavior; those capabilities must not be assumed or entered into production accounting based on this QA result.

Remaining acceptance:
- Browser IndexedDB transaction behavior, simultaneous multi-tab operations, and actual office-day closing with accountant-approved copied data remain open UAT items.
- Confirm accounting treatment and real bank/cash reconciliations with the office accountant before production use.

This remains an interim QA build, not a production-approved accounting release.

## 21. Stage 16 — reversal, permissions, backup/restore, outbox and security review

Date: 2026-12-15
Working build: 32 (source-review and regression-suite verification only; no application source, UI, schema, or version marker changed)

Scope: grouped review of five safety-critical areas using the existing implementation and regression tests.

### 1. Financial cancellation and reversal
- Reviewed `shared/posting-engine.js` reversal construction and the integrated stress/security tests.
- Reversal entries retain a reference to the original document, carry a cancellation reason, and negate the original customer-ledger legs rather than deleting the audit history.
- Pending/returned bank receipts are treated as never posted and do not receive a cash/bank reversal movement.
- Existing tests cover financial deletion/reversal atomicity, reversal balance neutrality, and interrupted-edit recovery.
- Result: covered by source review and existing automated regression tests; no new runtime test added in this stage.

### 2. Roles, permissions and session handling
- Reviewed `Store.can`, `requirePerm`, session restoration, and permission-related tests.
- Once user records exist, a missing or inactive session fails closed; the implementation does not silently promote an absent session to owner.
- Backup export/restore and manual snapshots require `backup.write`; keeper-role denial is covered by tests.
- Legacy databases with no user records retain the documented first-run compatibility behavior. This is a deliberate exception and should be considered during production onboarding.
- Result: covered by source review and existing automated regression tests.

### 3. Backup and restore integrity
- Reviewed durable backup-store selection, credential scrubbing, schema validation, duplicate-ID rejection, pre-import snapshot, atomic import, and restore path.
- Export removes PIN/password hashes and salts. Full backup includes durable financial records and sequences; outbox and snapshots are excluded.
- Restore validates before import, creates a pre-import snapshot, and performs the replacement/merge through one atomic transaction. Local authentication hashes are preserved rather than imported from the archive.
- Replacement clears the outbox to avoid replaying stale local queue entries after a restore.
- Result: covered by `backup-restore-migration.test.js`; actual browser file download and recovery from a real device backup still require UAT.

### 4. Outbox and synchronization
- Financial writes are designed to append outbox records atomically; existing tests assert outbox participation for key posting, reconciliation, and close/reopen paths.
- Critical limitation confirmed directly in `assets/js/sync.js`: this build is a local-only synchronization stub. `push()` and `pull()` throw; `syncNow()` returns `ok:false`; there is no connected backend, authentication token, server idempotency, or cross-device conflict resolution in this build.
- Result: local outbox bookkeeping is partially covered; network synchronization and multi-device delivery are NOT implemented and must not be described as tested or production-ready.

### 5. Security and data handling
- Reviewed permission fail-closed behavior, credential removal from backups, HTTPS/localhost Web Crypto requirement, CSV formula-injection neutralization, and pending edit recovery guards.
- The app refuses a weak crypto fallback when Web Crypto is unavailable.
- Result: selected static/runtime checks pass. This is not a penetration test, browser security audit, server/API security assessment, or certification.

### Verification
- Full existing regression suite: **125/125 passed** (no new tests added in this review-only stage).
- JavaScript syntax checks: **45/45 passed** across `assets/js`, `shared`, and `qa-tests`.
- Application code changes: none; Build 32 unchanged.
- Protected Build 31 baseline: not modified.

### Explicit open items
- Real browser IndexedDB transaction/upgrade testing and multi-tab contention.
- Actual backup download, off-device storage, and restore drill using a disposable copy of approved sample data.
- Production role matrix approval and first-run owner setup review.
- Backend implementation and end-to-end sync tests are required before multi-device/server operation; the current sync layer is a stub.
- Independent security review and deployment hardening are required before production use.

This remains an interim local QA build, not a production-approved release.
