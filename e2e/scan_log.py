"""The app's own log must never hold what was typed in the robot run (APP-CHECKLIST 43an; same code as
Replay's e2e/scan_log.py).

    python3 scan_log.py <app.log> <word>...    fails if the log holds any of them
    python3 scan_log.py --selftest             proves the scan catches each kind of leak and passes a clean log

Three kinds of leak are looked for:
  - the word itself, or for a single word any 6-letter stretch of it (a half-typed word);
  - the word logged one key at a time ("key=g", "key=l", ...): the single letters standing alone on the log's lines,
    read in order, spell the word (only the whole word is looked for there, since single letters are common). They are
    read two ways: across the whole log, and per kind of line (a line with its single letters and digits blanked out),
    one stream per place on the line, so a key log is still caught when every line also has some other lone letter
    or unrelated lone letters fall between the keys (APP-CHECKLIST 43as);
  - a phrase of ordinary words is searched whole or cut off after 8 or more characters (and one key at a time
    without its spaces).
"""
import re
import sys

LONE = re.compile(r'(?<![A-Za-z])([A-Za-z])(?![A-Za-z])')


def scan(lines, words):
    text = '\n'.join(lines)
    # every letter that stands alone on a line, in order: what a log of single keys leaves behind
    lone = ''.join(m.group(1) for line in lines for m in LONE.finditer(line))
    # the same, per kind of line and per place on it (43as)
    streams = {}
    for line in lines:
        ms = list(LONE.finditer(line))
        if not ms:
            continue
        kind = re.sub(r'[0-9]+', '#', LONE.sub('?', line))
        for k, m in enumerate(ms):
            streams.setdefault((kind, k), []).append(m.group(1))
    lone_streams = [lone] + [''.join(v) for v in streams.values()]
    found = []
    for w in words:
        # a phrase: whole, or cut off after at least 8 characters (half-typed); a word: any 6-letter stretch
        parts = ([w[:n] for n in range(min(8, len(w)), len(w) + 1)] if ' ' in w
                 else [w] if len(w) <= 6 else [w[i:i + 6] for i in range(len(w) - 5)])
        hit = next((p for p in parts if p in text), None)
        if hit:
            found.append(f'"{hit}" (from "{w}")')
            continue
        if any(w.replace(' ', '') in x for x in lone_streams):
            found.append(f'"{w}" one key at a time')
    return found


def selftest():
    noise = [f'2026-11-18 04:{i % 60:02d}:00 Plainbill[123:456] [com.apple.UIKit] layout pass {i} done in 3 ms'
             for i in range(2000)]
    words = ['Rewire kitchen', 'Quillfern', 'Mrs Patel']
    cases = {
        'clean': (noise, False),
        'whole word': (noise + ['text: ' + words[0]], True),
        'half-typed word': (noise + ['draft: ' + words[1][:7]], True),
        'one key at a time': (noise[:500] + [f'Plainbill key={c}' for c in words[0]] + noise[500:], True),
        'second word one key at a time, mixed with noise': (
            [x for c in words[1] if c != ' ' for x in (f'onKeyPress "{c}"', noise[0])], True),
        'a phrase, one key at a time': ([f'key {c}' for c in words[2] if c != ' '], True),
        'half-typed phrase': (noise + ['client: ' + words[2][:8]], True),
        'part of a phrase only': (noise + ['Mrs 3 files'], False),
        'one key at a time, each line with another lone letter': (
            noise[:300] + [f'Plainbill [I] key={c}' for c in words[1]] + noise[300:], True),
        'one key at a time, other lone letters between the keys': (
            [x for c in words[1] for x in (f'2026-11-18 04:00:0{int(c in "lr")} Plainbill key={c}', 'state a -> b',
                                           'mode X')], True),
        'unrelated lone letters only': (
            noise + [f'Plainbill [I] step {i} of {c}' for i, c in enumerate('abcdefgh' * 40)], False),
    }
    bad = []
    for name, (lines, leaks) in cases.items():
        got = bool(scan(lines, words))
        if got != leaks:
            bad.append(f'{name}: {"caught" if got else "missed"}')
    if bad:
        print('FAILED: the log scan itself is wrong: ' + '; '.join(bad))
        return 1
    print(f'Log scan self-test: all {len(cases)} sample logs judged right (ok)')
    return 0


def main():
    if sys.argv[1:] == ['--selftest']:
        return selftest()
    path, *words = sys.argv[1:]
    with open(path, encoding='utf-8', errors='replace') as f:
        lines = f.read().splitlines()
    found = scan(lines, words)
    if found:
        print("FAILED: the app's log holds " + ', '.join(found))
        return 1
    print(f"App log: {len(lines)} lines, none with the words written in the run, part of one, or one typed key by key (ok)")
    return 0


if __name__ == '__main__':
    sys.exit(main())
