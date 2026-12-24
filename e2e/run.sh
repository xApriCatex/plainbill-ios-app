#!/bin/bash
# Robot run of the real Plainbill on a simulated iPhone (App Pipeline/PLAYBOOK-qa.md).
#   e2e/run.sh <path to the built .app> [output folder]
# Needs: Xcode, Maestro on PATH, python3 with Pillow and pypdf.
set -uo pipefail
RUN_STARTED="$(date '+%Y-%m-%d %H:%M:%S')"  # the app log is read from here, however long the run takes
APP="$1"
OUT="${2:-e2e-out}"
HERE="$(cd "$(dirname "$0")" && pwd)"
BUNDLE=app.plainbill
# Nothing from an earlier run may be measured as if it were this one's.
rm -rf "$OUT"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
touch "$OUT/.started"
export MAESTRO_CLI_NO_ANALYTICS=1
export MAESTRO_DISABLE_UPDATE_CHECK=true
export MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
export MAESTRO_DRIVER_STARTUP_TIMEOUT=240000

# The newest iOS the Mac has, on a large ordinary iPhone.
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
d = json.load(sys.stdin)["devices"]
best = None
for runtime, devs in d.items():
    m = re.search(r"iOS-(\d+)-(\d+)", runtime)
    if not m:
        continue
    ver = (int(m.group(1)), int(m.group(2)))
    for x in devs:
        n = x["name"]
        if not n.startswith("iPhone"):
            continue
        rank = (ver, "Pro Max" in n, "Pro" in n, n)
        if best is None or rank > best[0]:
            best = (rank, x["udid"], n, runtime)
if not best:
    sys.exit("no iPhone simulator on this Mac")
print(best[1])
print(best[2], best[3], file=sys.stderr)
')
test -n "$UDID" || exit 1
echo "Simulator: $UDID"
# The robot's keyboard types exactly what it is told: spell check and autocorrect acted on made-up words typed into
# text already there (Replay, runs 16-19). Set before the phone starts (APP-CHECKLIST 43au).
xcrun simctl shutdown "$UDID" 2>/dev/null || true
# A second try after the simulator itself died starts from a wiped phone, so flow 01 again meets a first run.
if [ "${E2E_ERASE:-0}" = 1 ]; then
  xcrun simctl erase "$UDID" || exit $?
  echo "Simulator wiped for the second try"
fi
PREFS="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library/Preferences/com.apple.Preferences"
for K in KeyboardAutocorrection KeyboardCheckSpelling KeyboardPrediction KeyboardShowPredictionBar KeyboardInlinePredictions; do
  defaults write "$PREFS" "$K" -bool NO
done
echo "Keyboard corrections off:"; defaults read "$PREFS" | grep -E "Keyboard" || true
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b | tail -2
# Upgrade run (APP-CHECKLIST 43ez; .github/workflows/ios-upgrade-test.yml): with E2E_OLD_APP set, the live store
# version runs the flows up to E2E_SWITCH_AFTER, then the app under test is installed over it with its data kept (as
# an App Store update does), must show everything the old version saved (e2e/upgrade/u2-new-check.yaml) and the
# saved file must hold the same records, before the remaining flows run on the carried-over data.
OLD_APP="${E2E_OLD_APP:-}"
SWITCH_AFTER="${E2E_SWITCH_AFTER:-04-estimate-to-invoice}"
# The plist value of an app bundle (its id, version, build).
plistof() { /usr/libexec/PlistBuddy -c "Print :$2" "$1/Info.plist" 2>/dev/null; }
if [ -n "$OLD_APP" ]; then
  test -d "$OLD_APP" || { echo "ROBOT RUN FAILED: no old app at $OLD_APP"; exit 1; }
  # Both apps must be Plainbill, and really different versions: the same build installed twice proves nothing.
  OLD_V="$(plistof "$OLD_APP" CFBundleShortVersionString)"; NEW_V="$(plistof "$APP" CFBundleShortVersionString)"
  for A in "$OLD_APP" "$APP"; do
    [ "$(plistof "$A" CFBundleIdentifier)" = "$BUNDLE" ] || { echo "ROBOT RUN FAILED: $A is not $BUNDLE"; exit 1; }
  done
  [ -n "$OLD_V" ] && [ -n "$NEW_V" ] && [ "$OLD_V" != "$NEW_V" ] ||
    { echo "ROBOT RUN FAILED: old app version '$OLD_V' and new '$NEW_V' must both be set and differ"; exit 1; }
  echo "UPGRADE RUN: old app $OLD_V ($(head -1 "$(dirname "$OLD_APP")/BUILT-FROM.txt" 2>/dev/null)) runs the flows up to $SWITCH_AFTER, then $NEW_V is installed over it"
  python3 "$HERE/check_same_book.py" --selftest || { echo "ROBOT RUN FAILED: check_same_book.py misjudged its samples"; exit 1; }
  xcrun simctl install "$UDID" "$OLD_APP" || exit 1
  [ "$(plistof "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" app)" CFBundleShortVersionString)" = "$OLD_V" ] ||
    { echo "ROBOT RUN FAILED: the old version is not the one installed"; exit 1; }
else
  xcrun simctl install "$UDID" "$APP" || exit 1
fi
NAME="$(basename "$APP" .app)"

# The app's own saved file, read directly after each flow: the screen saying "Saved" is not proof.
check_data() {
  local DATA
  for _ in $(seq 1 10); do
    DATA="$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data 2>/dev/null)"
    # The PDFs of the first send are kept with the run's files, to look at.
    case "$1" in 07-*) mkdir -p "$OUT/$1-pdfs"; cp -Rp "$DATA/Library/Caches/share/." "$OUT/$1-pdfs/" 2>/dev/null || true ;; esac
    if [ -n "$DATA" ] && python3 "$HERE/check_data.py" "$1" "$DATA" "$OUT/ids.json" > "$OUT/$1-data.txt" 2>&1; then
      cat "$OUT/$1-data.txt"; return 0
    fi
    sleep 2
  done
  cat "$OUT/$1-data.txt"
  return 1
}

# A full phone, made on purpose (APP-CHECKLIST 43ah): "lock on" makes the app's documents folder read-only, so the
# real app's real save is refused; "lock off" gives the room back.
lock() {
  local DOCS
  DOCS="$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data 2>/dev/null)/Documents"
  if [ ! -d "$DOCS" ]; then echo "FAILED: no documents folder to lock"; return 1; fi
  if [ "$1" = on ]; then chmod a-w "$DOCS" && [ ! -w "$DOCS" ] && echo "Documents folder read-only (a full phone)"
  else chmod u+w "$DOCS" && [ -w "$DOCS" ] && echo "Documents folder writable again"; fi
}

# The checker judges hand-made samples first, including ones that must fail (APP-CHECKLIST 43ad).
python3 "$HERE/test_check_data.py" || { echo "ROBOT RUN FAILED: check_data.py misjudged its samples"; exit 1; }
python3 "$HERE/check_shots.py" --selftest || { echo "ROBOT RUN FAILED: check_shots.py misjudged its samples"; exit 1; }
python3 "$HERE/scan_log.py" --selftest || { echo "ROBOT RUN FAILED: scan_log.py misjudged its samples"; exit 1; }

# The flows, in order (APP-CHECKLIST 43ag): every one must exist and run, and a flow file not in this list fails
# the run, so a deleted or added flow can never vanish or slip in silently. check_data.py fails a flow it has no
# check for.
FLOWS="01-first-run 02-invoice 03-send-pdf 04-estimate-to-invoice 04b-save-refused 04c-save-catches-up 04d-delete-kept 05-unlimited-and-backup 06-look-first 07-first-send"
FAILED=0
rm -f "$OUT/ids.json"  # each run ties documents to their ids from scratch
for X in "$HERE"/flows/*.yaml; do
  case " $FLOWS " in *" $(basename "$X" .yaml) "*) ;; *) echo "FAILED: flow $(basename "$X") is not in the list in run.sh"; FAILED=1 ;; esac
done
for F in $FLOWS; do
  FLOW="$HERE/flows/$F.yaml"
  echo "==== $F ===="
  if [ ! -f "$FLOW" ]; then echo "FAILED: flow $F.yaml is missing"; FAILED=1; break; fi
  case "$F" in
    04b-*) lock on || { FAILED=1; break; } ;;
    04c-*) lock off || { FAILED=1; break; } ;;
  esac
  maestro --device "$UDID" test "$FLOW"     --test-output-dir="$OUT/$F" --debug-output="$OUT/$F/debug" --flatten-debug-output     --format=JUNIT --output="$OUT/$F.xml" 2>&1 | tee "$OUT/$F.console"
  CODE=${PIPESTATUS[0]}  # the console is kept: a driver that never starts leaves its words only there
  if [ $CODE -ne 0 ]; then
    FAILED=1
    echo "FAILED: $F (exit $CODE)."
    # The simulated phone shutting itself down mid-flow is the Mac's fault, not the app's (Plainbill run
    # 46103463560): exit 75 so the workflow may start once more from a wiped phone. Every other failure stays a failure.
    if ! xcrun simctl list devices | grep "$UDID" | grep -q "(Booted)" ||
       { grep -rqs -e "DeviceUnreachableException" -e "Device became unreachable" -e "IOSDriverTimeoutException" -e "iOS driver not ready in time" "$OUT/$F" "$OUT/$F.console" || python3 "$HERE/blank_view.py" "$OUT/$F"; }; then
      echo "SIMULATOR DIED during $F: the phone or the robot's driver on it stopped answering, so this run proves nothing either way."
      exit 75
    fi
    xcrun simctl io "$UDID" screenshot "$OUT/$F-at-failure.png" >/dev/null 2>&1 || true
    python3 "$HERE/failure_report.py" "$OUT/$F" "$UDID" || true
    # Every later flow builds on the documents the earlier ones made: after a failure nothing else can pass.
    break
  fi
  check_data "$F" || { FAILED=1; break; }
  if [ -n "$OLD_APP" ] && [ "$F" = "$SWITCH_AFTER" ]; then
    echo "==== update: the app under test installed over the old version, data kept ===="
    xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
    BOOK="$(find "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data)" -name plainbill.json -type f | head -1)"
    [ -n "$BOOK" ] && cp "$BOOK" "$OUT/book-before-update.json" || { echo "FAILED: no saved book before the update"; FAILED=1; break; }
    xcrun simctl install "$UDID" "$APP" || { echo "FAILED: installing the new app over the old one"; FAILED=1; break; }
    NOW_V="$(plistof "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" app)" CFBundleShortVersionString)"
    echo "Installed now: $NOW_V"
    [ "$NOW_V" = "$NEW_V" ] || { echo "FAILED: the installed version is '$NOW_V', not the new $NEW_V"; FAILED=1; break; }
    U="u2-new-check"; UFAIL=0
    for UTRY in 1 2; do
      maestro --device "$UDID" test "$HERE/upgrade/$U.yaml" --test-output-dir="$OUT/$U" --debug-output="$OUT/$U/debug" \
        --flatten-debug-output --format=JUNIT --output="$OUT/$U.xml" && break
      # The robot losing sight of the app just after the install (43gv) is the Mac's fault: one more try.
      if [ $UTRY = 1 ] && python3 "$HERE/blank_view.py" "$OUT/$U"; then
        echo "Running $U once more; first try kept in $U-blank"; mv "$OUT/$U" "$OUT/$U-blank"; continue
      fi
      UFAIL=1; FAILED=1; echo "FAILED: $U: the updated app does not show what the old version saved."
      xcrun simctl io "$UDID" screenshot "$OUT/$U-at-failure.png" >/dev/null 2>&1 || true
      python3 "$HERE/failure_report.py" "$OUT/$U" "$UDID" || true
      break
    done
    [ "$UFAIL" = 1 ] && break
    # The same records, ids, clients and lines as the old version left (check_data.py's state from its flows), and
    # every value of the old file unchanged (check_same_book.py).
    check_data "$SWITCH_AFTER" || { echo "FAILED: the saved file changed across the update"; FAILED=1; break; }
    BOOK="$(find "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data)" -name plainbill.json -type f | head -1)"
    python3 "$HERE/check_same_book.py" "$OUT/book-before-update.json" "$BOOK" || { FAILED=1; break; }
    SWITCHED=1
  fi
done
if [ -n "$OLD_APP" ] && [ "${SWITCHED:-0}" != 1 ]; then echo "FAILED: the upgrade step never ran"; FAILED=1; fi
# A run stopped between 04b and 04c must not leave the folder locked for anything read afterwards.
lock off >/dev/null 2>&1 || true

# APP-CHECKLIST 43ai/43an: the app's own log never holds what the user typed: not whole, not half-typed, not one key
# at a time (scan_log.py, self-tested above). A log that could not be collected, or is empty, proves nothing: it fails.
if ! xcrun simctl spawn "$UDID" log show --start "$RUN_STARTED" --style compact \
  --predicate "processImagePath CONTAINS \"$NAME\"" > "$OUT/app.log" 2> "$OUT/app-log-errors.txt"; then
  echo "FAILED: collecting the app's log failed: $(head -c 300 "$OUT/app-log-errors.txt")"; FAILED=1
fi
grep -n -i -E "fatal|exception|crash" "$OUT/app.log" | tail -40 || true
if [ ! -s "$OUT/app.log" ]; then echo "FAILED: the app log could not be read"; FAILED=1
else python3 "$HERE/scan_log.py" "$OUT/app.log" "Bright Sparks Electrical" "Mrs Patel" "Rewire kitchen" Quillfern "Reglaze window" "Oak Lane Glazing" || FAILED=1; fi
# Crash reports written since this run began (they can land a few seconds late).
sleep 5
CRASHES="$(find "$HOME/Library/Logs/DiagnosticReports" -type f -newer "$OUT/.started" -iname "*$NAME*" 2>/dev/null)"
if [ -n "$CRASHES" ]; then
  echo "The app CRASHED during the run:"; echo "$CRASHES"
  FAILED=1
  echo "$CRASHES" | while read -r C; do cp "$C" "$OUT"/ 2>/dev/null || true; done
fi

echo "==== screenshots ===="
python3 "$HERE/check_shots.py" "$OUT" || FAILED=1
xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true
if [ $FAILED -ne 0 ]; then echo "ROBOT RUN FAILED"; exit 1; fi
echo "ROBOT RUN PASSED"
