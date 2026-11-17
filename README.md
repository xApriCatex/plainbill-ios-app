# Plainbill for iPhone

Invoices and estimates as PDFs, kept on the phone: no account, no server. Three new invoices a month are free;
Unlimited is a one-time purchase through Apple. Built with Expo (expo-router); the screens are in `src/app`, the
logic in `src/lib`.

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Install the dependencies. |
| `npm start` | Start the Expo dev server for a development build on a phone or simulator. |
| `npm run web` | Open the browser preview (the App Store purchase is faked; add `?unlimited=1` to start unlocked). |
| `npm test` | Run the unit tests (Jest). |
| `npm run typecheck` | Check the TypeScript types. |
| `npm run lint` | Run ESLint. |

Builds for TestFlight and the App Store go through EAS (`eas.json`).

## Checks on a real phone

What the unit tests cannot cover (the share sheet, the purchase sheet, the rating prompt, printing) is checked by
hand on an iPhone with [`../TESTFLIGHT-CHECKLIST.md`](../TESTFLIGHT-CHECKLIST.md). The product spec is
[`../SPEC.md`](../SPEC.md).
