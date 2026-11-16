# Plainbill iOS: blind-spot passes B1-B12 (for 1.0.2)

Proof scripts swap the fixed line back to the old one, run the named tests, expect a failure, and restore the file
(`pb_prove.py`, `pb_prove_tz.py` in the session scratchpad; cases listed per row).

| Pass | Result | Proof |
|---|---|---|
| B1 Dev shortcuts | Pass. Source has no `__DEV__`, TODO, FIXME or console hits. The web bundle holds the pretend store (`unlock.ts`, `?unlimited=1`) by design; the iOS export (Hermes bytecode) has no "$4.99" and does have `app.plainbill.unlimited` and `getAvailablePurchases`. | grep of src, `expo export` web and ios bundles |
| B2 Secrets | Clean. App repo (43 commits, no remote) and site repo (public on GitHub Pages): no key files, no secret patterns; emails only test addresses and the support address meant to be public. | pattern scan of full git history (`pb_secrets.py`) |
| B3 Tests that cannot fail | Stryker on money.ts, sends.ts, unlock.native.ts, unlock-common.ts, model.ts. See the Stryker section below. | `stryker.strict.conf.json`, `reports/mutation/strict.json` |
| B4 Upgrade from 1.0.1 | Pass. Real files written by the live 1.0.1 code (commit 7fe64c2): saved data, backup, keychain sent list, CSV and totals. 1.0.2 loads them whole, keeps numbering (INV-0005 next), keeps the month's free-send count, restores the old backup. Two-decimal totals and CSV rows are byte-identical to 1.0.1; only yen changes (110550 to 110600, the fix below). Phone install-over-old: not run. | `upgrade-v101.test.ts`; 4 planted faults (taxId treated as damage, backup refused, sent key renamed, lastId ignored) all caught |
| B5 Release-only | Not proven: no robot run on the compiled app this session. | none |
| B6 Purchases as reviewer sees | Not proven: App Store Connect not read (no outward access in this pass). | none |
| B7 Other countries | 4 faults fixed. (F1) yen, won and other 0-decimal currencies gave totals with half-units (¥1,105.50) that nobody can pay: every line, discount, tax and total now rounds to the smallest coin. (F2) Indian lakh grouping (1,00,000) was refused. (F3) Arabic-Indic, Persian and full-width digits, the curly apostrophe and the minus sign were refused. (F4) Hebrew/Arabic names on the PDF could reorder: each text is now isolated. German comma decimal and Buddhist/Japanese/Islamic calendars already covered. 12/24 h clock: n/a, the app shows no times. | `blindspot.test.ts`; each fix swapped back fails its test |
| B8 Clock and time zone | Pass. Full suite in Pacific/Kiritimati (+14), Pacific/Pago_Pago (-11), America/St_Johns (-3:30) and Australia/Lord_Howe (half-hour DST): all pass; zones proven to take effect. Computing the day or the free-send month from the UTC clock fails 6-9 tests in both extreme zones. Moving the phone clock back a month frees sends again: minor, by design. | `jest-tz.js` runs; `pb_cases_tz.json` T1, T2 |
| B9 Scale | 1 fault fixed. (S1) The spreadsheet export looked through every line for each document: 3.6 s at 5,000 documents on this PC (several times that on a phone). Now 71 ms. Home totals, formatting, opening the saved book, backup and restore are all under budget. Memory not measured. | `scale.test.ts`; S1 swapped back fails |
| B10 Links | App Store link, support site and privacy page answer 200. The ICO complaint link (ico.org.uk) is behind a bot check for scripts: not bypassed, not proven. | HTTP checks this session |
| B11 Words vs code | Pass. Listing (en-US, en-GB) and site: 3 invoices a month free, estimates/quotes unlimited, resend free, backups and spreadsheet always free, count restarts on the 1st, one tax rate per document, Quote/VAT wording in the UK, no servers. Privacy page: data only on the phone, sent only through the share sheet, logo copies the one chosen picture, two keychain notes survive deleting the app (Unlimited and this month's sent numbers, no names or amounts). Each traced to send.ts, sends.ts, words.ts, files.ts, storage.native.ts. | code read against each claim |
| B12 rates (found on Android) | 3 faults fixed. (R) Tax and discount rates were kept to two decimals: New York City's 8.875% became 8.88%, so $1,000 was charged $88.80 instead of $88.75. Rates are now thousandths of a percent, as on Android 1.1; 1.0.1 files (two-decimal fields) open with the same rates and nothing counted as repaired; backups carry both forms (older apps read the two-decimal one, rounded half up as Android writes it) and Android 1.1 backups keep their third decimal. (D) Typed prices, quantities and rates with more decimals than the box holds ("3.999") were silently rounded; now refused. Checked, already right: Arabic-Indic, Persian and Swiss-apostrophe numbers; a phone set to a 3-decimal currency (KWD, BHD, OMR, JOD, TND) starts in US dollars. | `rates.test.ts`; `pb_cases5.json` R1-R8 all caught |
| B12 Outside oracle | Pass. Rounding is half away from zero on each figure. Sources named in the tests: HMRC VAT Notice 700 17.5.1 (nearest penny at line level allowed), Japan NTA qualified-invoice Q&A (one rounding per tax rate per invoice), EC Regulation 1103/97 article 5 (half a cent rounds up), SSUTA section 324 (half-up to the cent). | `blindspot.test.ts`, `rules40.test.ts` |
| 42b Native calls | Gap found and closed. 5 of 6 native calls (StoreKit buy and finish, restore, keychain read/write with retry, PDF print and share result) could be broken without any test failing. New tests assert each call. | `native.test.ts`; N1-N6 all caught now, 5 of 6 passed the old tests |
| 42c Old data | See B4. | |
| 42f Stryker config | `enableFindRelatedTests: false`; tests that use require/resetModules run under it. | `stryker.strict.conf.json` |
| 42h Four zones | See B8. | |
| 42i Delete everything | n/a: the app has no reset or delete-all (only test helpers). | grep |
| 42j Scale | See B9. | |

Other fixes: two tests reached outside the app folder by relative path and broke when the folder was copied
(Stryker's sandbox); they now use a fixture copy or search upward. The Business screen's currency box followed a
restore through an effect (lint error, an extra render); now adjusted during render.

## Stryker

STRYKER_PLACEHOLDER

## Not proven

Real phone keyboards and Hermes's number formatting on a device; robot run (B5); App Store Connect state (B6); the
ICO link; memory at scale; install of 1.0.2 over 1.0.1 on a phone.

## Knock-on for the owner

Saved yen/won documents made with 1.0.1 now show totals up to one unit different (¥1,105.50 shows as ¥1,106).
Plainbill Android shares the backup format and still sums the old way. A 1.0.2 file saved with a rate like 8.875%,
opened by 1.0.1 (only possible by a TestFlight downgrade), would read no tax; backups do not have this problem.
A box holding "3.999" shows the field's usual "Not an amount" message; the wording was not checked on a phone.
