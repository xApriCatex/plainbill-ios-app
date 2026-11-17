# Plainbill iOS: blind-spot passes B1-B12 (for 1.0.2)

Proof scripts swap the fixed line back to the old one, run the named tests, expect a failure, and restore the file
(`pb_prove.py`, `pb_prove_tz.py` in the session scratchpad; cases listed per row).

| Pass | Result | Proof |
|---|---|---|
| B1 Dev shortcuts | Pass. Source has no `__DEV__`, TODO, FIXME or console hits. The web bundle holds the pretend store (`unlock.ts`, `?unlimited=1`) by design; the iOS export (Hermes bytecode) has no "$4.99" and does have `app.plainbill.unlimited` and `getAvailablePurchases`. | grep of src, `expo export` web and ios bundles |
| B2 Secrets | Clean. App repo (43 commits, no remote) and site repo (public on GitHub Pages): no key files, no secret patterns; emails only test addresses and the support address meant to be public. | pattern scan of full git history (`pb_secrets.py`) |
| B3 Tests that cannot fail | Stryker on money.ts, sends.ts, unlock.native.ts, unlock-common.ts, model.ts. 89.9% measured, 18 more survivors killed after; the rest equivalent. See the Stryker section below. | `stryker.strict.conf.json`, `reports/mutation/strict.json` |
| B4 Upgrade from 1.0.1 | Pass. Real files written by the live 1.0.1 code (commit 7fe64c2): saved data, backup, keychain sent list, CSV and totals. 1.0.2 loads them whole, keeps numbering (INV-0005 next), keeps the month's free-send count, restores the old backup. Two-decimal totals and CSV rows are byte-identical to 1.0.1; only yen changes (110550 to 110600, the fix below). Phone install-over-old: not run. | `upgrade-v101.test.ts`; 4 planted faults (taxId treated as damage, backup refused, sent key renamed, lastId ignored) all caught |
| B5 Release-only | Not proven: no robot run on the compiled app this session. | none |
| B6 Purchases as reviewer sees | Not proven: App Store Connect not read (no outward access in this pass). | none |
| B7 Other countries | 4 faults fixed. (F1) yen, won and other 0-decimal currencies gave totals with half-units (¥1,105.50) that nobody can pay: every line, discount, tax and total now rounds to the smallest coin. (F2) Indian lakh grouping (1,00,000) was refused. (F3) Arabic-Indic, Persian and full-width digits, the curly apostrophe and the minus sign were refused. (F4) Hebrew/Arabic names on the PDF could reorder: each text is now isolated. German comma decimal and Buddhist/Japanese/Islamic calendars already covered. 12/24 h clock: n/a, the app shows no times. | `blindspot.test.ts`; each fix swapped back fails its test |
| B8 Clock and time zone | Pass. Full suite in Pacific/Kiritimati (+14), Pacific/Pago_Pago (-11), America/St_Johns (-3:30) and Australia/Lord_Howe (half-hour DST): all pass; zones proven to take effect. Computing the day or the free-send month from the UTC clock fails 6-9 tests in both extreme zones. Moving the phone clock back a month frees sends again: minor, by design. | `jest-tz.js` runs; `pb_cases_tz.json` T1, T2 |
| B9 Scale | 1 fault fixed. (S1) The spreadsheet export looked through every line for each document: 3.6 s at 5,000 documents on this PC (several times that on a phone). Now 71 ms. Home totals, formatting, opening the saved book, backup and restore are all under budget. Memory not measured. | `scale.test.ts`; S1 swapped back fails |
| B10 Links | App Store link, support site and privacy page answer 200. The ICO complaint link (ico.org.uk) is behind a bot check for scripts: not bypassed, not proven. | HTTP checks this session |
| B11 Words vs code | Pass. Listing (en-US, en-GB) and site: 3 invoices a month free, estimates/quotes unlimited, resend free, backups and spreadsheet always free, count restarts on the 1st, one tax rate per document, Quote/VAT wording in the UK, no servers. Privacy page: data only on the phone, sent only through the share sheet, logo copies the one chosen picture, two keychain notes survive deleting the app (Unlimited and this month's sent numbers, no names or amounts). Each traced to send.ts, sends.ts, words.ts, files.ts, storage.native.ts. | code read against each claim |
| B12 rates (found on Android) | 3 faults fixed. (R) Tax and discount rates were kept to two decimals: New York City's 8.875% became 8.88%, so $1,000 was charged $88.80 instead of $88.75. Rates are now thousandths of a percent, as on Android 1.1; 1.0.1 files (two-decimal fields) open with the same rates and nothing counted as repaired; backups carry both forms (older apps read the two-decimal one, rounded half up as Android writes it) and Android 1.1 backups keep their third decimal. (D) Typed prices, quantities and rates with more decimals than the box holds ("3.999") were silently rounded; now refused. Checked, already right: Arabic-Indic, Persian and Swiss-apostrophe numbers; a phone set to a 3-decimal currency (KWD, BHD, OMR, JOD, TND) starts in US dollars. | `rates.test.ts`; `pb_cases5.json` R1-R8 all caught |
| B12 Outside oracle | Pass, with one open decision (UK VAT, below). Rounding is half away from zero on each figure. Sources named in the tests: HMRC VAT Notice 700 section 17 (re-read from gov.uk 2026-11-16; see the next row), Japan NTA qualified-invoice Q&A (one rounding per tax rate per invoice), EC Regulation 1103/97 article 5 (half a cent rounds up), SSUTA section 324 (half-up to the cent). | `blindspot.test.ts`, `rules40.test.ts` |
| B12 UK VAT vs Notice 700 s.17 | Test corrected, maths unchanged, decision open. The old test called invoice-level rounding "one line" under 17.5.1; that misread the Notice. What gov.uk says: 17.5 lets an invoice trader round the invoice's total VAT **down** to a whole penny; 17.5.1 lets VAT worked per line go to the nearest 1p (its example: 86.76p to 87p); 17.5.2 (per-unit VAT) n/a; 17.6 (round either way) is for retailers. Plainbill works VAT once on the discounted invoice and rounds to the nearest penny, so on about half of UK invoices it shows 1p more VAT than the 17.5 round-down (20% of £19.99: 17.5 allows £3.99, Plainbill shows £4.00), never more than 0.5p over the exact VAT. Nobody loses money (the VAT shown is what the trader pays HMRC) but it is not one of the methods 17.5 lists. Not changed here: switching GBP invoices to round-down would change the totals on already-sent invoices when reopened, and the backup format and totals are shared with Plainbill Android. The tests now pin the real behaviour against each paragraph: 17.5's figure or exactly 1p above, within 0.5p of exact, 17.5.1's own example, half a penny, VAT once on the discounted total. Three rounding mutants (round down, half a penny down, always up) each fail them. | `rules40.test.ts` "UK VAT" (2 tests); `pb_b12_prove.py` (scratchpad), restored byte for byte |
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

Stryker 9.6.1, jest runner, every test run against each mutant (246 in the measured run), five files (`stryker.strict.conf.json`).

| File | First run | After new tests (measured) |
|---|---|---|
| money.ts | 319/399 = 79.9% | 333/399 = 83.5% |
| model.ts | 107/160 = 66.9% | 156/160 = 97.5% |
| sends.ts | 55/58 = 94.8% | 56/58 = 96.6% |
| unlock.native.ts | 168/253 = 66.4% | 237/253 = 93.7% |
| unlock-common.ts | 1/3 = 33.3% | 3/3 = 100% |
| Total | 650/873 = 74.5% | 785/873 = 89.9% |

New tests: `mutants.test.ts` (money, model, sends), `native.test.ts` "the details the screen reads", `unlock-hook.test.tsx`.
After the measured second run, 18 more of the 88 survivors were killed with further tests, each proven by
putting the mutant in and watching the test fail (`pb_cases6.json` M1-M18, all fail as hoped): comma/dot phones
reading the other mark, lakh grouping edges, ".55", the phone's own decimal mark (12 decimalMark mutants), the
right client when there are several, non-text entries in the free-send list, a refund showing "free", no keychain
write on a phone that never bought it, the app-return event name, another product's purchase, starting twice.
A third full Stryker run was not made (93 minutes); the measured score stays 89.9%.

Remaining survivors, one reason per kind (all equivalent: no input changes the result):
- money.ts typed-number branches (L25, L27 `>2`/`>=2`/regex, L49, L50, L56, L58, L60, L63, L65 `true`, L77, L80,
  L92, L97, L108): the branch cannot be reached with that input, or the final number check refuses the same text.
- money.ts L15 `p.value`: every real locale has a decimal part, so `p` is never missing.
- money.ts showing and summing (L148, L151, L164, L165, L171, L173): same output for every real currency (two-place
  currencies already show two; amounts at exactly 2^50 cents format the same both ways; a remainder of zero rounds
  the same; no ISO currency has one decimal place).
- money.ts isCurrency (L228, L231, L239 `{}`, L241, L242): the phone's formatter refuses exactly the codes the
  pattern refuses, so no code reaches the other branch.
- model.ts L130, L171 `false`: a missing number or client compares the same either way.
- sends.ts L45: empty and missing text both end as an empty list.
- unlock.native.ts L29 (a closed screen not unsubscribed: it no longer redraws, so nothing shows), L35 (server
  rendering snapshot, never used on a phone), L56/L62/L114/L118/L121 (repeat guards: the store library check
  after it gives the same answer), L138 (the check that follows always corrects a stale keychain answer).
- unlock.native.ts L74/L84 (counter counting down instead of up): only compared for equal or not; a clash needs
  three overlapping store checks in a set order. Not killed; small risk, noted for a later test.

## Checks

`tsc --noEmit`: exit 0. `expo lint`: 0 errors, 7 warnings (require-style imports and import order in older
tests). Full suite: 20 suites, 251 tests, all pass. All 251 also pass in four time zones (Kiritimati, Pago Pago, St John's,
Lord Howe). Re-run 2026-11-16/17 after the Notice 700 test: tsc exit 0, lint 0 errors / 7 warnings, 24 suites, 303/303,
and 303/303 in each of the four zones.

## Not proven

Real phone keyboards and Hermes's number formatting on a device; robot run (B5); App Store Connect state (B6); the
ICO link; memory at scale; install of 1.0.2 over 1.0.1 on a phone.

## Knock-on for the owner

Saved yen/won documents made with 1.0.1 now show totals up to one unit different (¥1,105.50 shows as ¥1,106).
Plainbill Android shares the backup format and still sums the old way. A 1.0.2 file saved with a rate like 8.875%,
opened by 1.0.1 (only possible by a TestFlight downgrade), would read no tax; backups do not have this problem.
A box holding "3.999" shows the field's usual "Not an amount" message; the wording was not checked on a phone.

## Rules 42k-42q (42n, 42o, 42p; 42k, 42l, 42m, 42q covered above)
- 42n n/a: invoices only, no costs.
- 42o pass: the burst guard already ends when the clock moves back (rules40w test); other timers are setTimeout.
- 42p fixed: the PDF, backup and spreadsheet copies written to the cache for sharing were never cleared and the privacy page did not name them. They now go in cache/share/<time> and are cleared after a day (or when dated ahead by a moved clock) on open and on each share (shareclean.ts, clearOldShares in files.native.ts); old loose copies in the cache root are cleared too. Privacy page names the copies and when they go (local edit, not pushed). Tests in rules42.test.ts; removing the clear call or the clock-back check each fails a test. Not checked on a phone. No database.

## Rules 41w-41z
- 41w pass: sends are tied to the era and the same record, and pending saves are flushed before the PDF is made; restore rolls back on a failed save.
- 41x pass: totals are BigInt with per-line and per-document limits; no setting narrows a range.
- 41y fixed: a backup could carry values the app's own loader repairs or drops on the next launch (a currency that is not a three-letter code, a blank document number, a negative edit time, a zero estimate link), so a restore could quietly change or lose invoices later. The backup reader now refuses anything repairData would touch, before anything is replaced (backup.ts); rules41.test.ts covers each case and a save-then-reopen round trip, and fails with the check removed. Not covered: a backup's logo has no size limit (nor does the app's own file).
- 41z fixed: the live-region and calendar-pin scans now have both-ways tests. The calendar scan read one line at a time, so a format with its options on the next line slipped past; it now reads each statement and also catches toLocaleDateString. Each fails with its detector disabled.

## Rules 42r-42u
- 42r pass: a restore runs the backup through the launch loader's own repair and refuses anything it would change, before anything is replaced; save-then-reopen round trip in `rules41.test.ts`.
- 42s fixed: the date pickers already used the loader's 1900-2200 range, but moving an invoice's date to the last days of 2200 pushed its due date past what the loader reads (it would be dropped on the next launch), as did "Add a due date" there and copying an old document with a very long time to pay. Due dates are now capped at the last readable day (`ops.dueFrom`), and any date change the loader could not read back is refused (`ops.editDoc`). Save-then-reopen tests in `rules42b.test.ts`.
- 42t pass: sends and rating prompts are queued, restore and logo changes are one at a time behind the busy state, the sent-count reads merge rather than replace. Unlimited's checks let any "owned" answer land and a "not owned" only when nothing changed since it began (41b), so an overlap can only err toward the buyer, briefly.
- 42u fixed: the live-region and Western-calendar scans judged a whole file; they now judge each element or formatter call, read whole across lines (shared parser `__tests__/scan-jsx.ts`, copied from Keep & Toss). No live regions exist in the app today, so the per-element check guards future screens. `rules42b.test.ts` checks every scan file for invisible characters, with a catch and a pass case. All 7 fixes and detectors fail their tests with the fix removed.
- Parser follow-up (shared scan-jsx.ts, found in Quarterbook): words after a closing tag were skipped, a notice that opens with a value was keyed by its button label, and a shown name matched inside a longer spoken name. All three fixed in the shared copy; this app's full suite passes with it, no screen here was hiding a silent notice.

## Rules 42v-42w
- 42v fixed: the 1900-2200 date limits (42s) live in the phone picker and the browser preview's date box, and neither file had a test. Each now has its own test (ui/__tests__/date-field.test.tsx: "phone picker" and "browser preview"). Each test checks the range offered, that a date outside it is refused, and the earliest-day limit on the due date. The browser storage test already loaded the browser file by its full name.
- 42w fixed (three places):
  - If the App Store refused its second listener, the first stayed registered and the failed connection was remembered for good, so Buy, Restore and the price stayed broken until a restart. Now the half-registered listener is taken back and the next tap tries again. Test: native.test "42w: a store that refuses its listeners half-way...".
  - Clearing old shared copies stopped at the first copy another app still held open. Each copy is now tried on its own. Test: rules42 "42w: an old copy still open elsewhere...".
  - A logo whose delete failed, or a new logo saved just before the app closed, stayed in the documents folder for good. At each launch, logo files nothing uses are now cleared. The logo in use and the one the kept-aside copy names are kept, and nothing is cleared when the book could not be read. Tests: native.test "42w: logo files nothing uses are cleared at launch" (2), rules42 "42w: old logo files go at launch...".
- Newer file under the same name: cannot happen, since every share has its own new folder and logo names carry the time they were saved.
- n/a: there is no Delete everything, so there is no work in flight at a wipe.
- All 13 cases proven (scratchpad rules42vw/proofs_pb.py, originals parked on disk).
