"""Second line against blank screens: checks the robot run's screenshots (App Pipeline/PLAYBOOK-qa.md).

    python3 check_shots.py <folder with the .png screenshots>
    python3 check_shots.py --selftest    proves the PDF check passes a drawn page and fails a blank one

Plainbill shows no photos, so what is measured is ink: the share of pixels that differ clearly from the
screen's own background colour. A screen that drew nothing (white, black or the splash colour) has almost none;
every real Plainbill screen has text and cards. Prints every value; fails when an expected screenshot is missing
or a screen is below the floor.
"""
import sys
from collections import Counter
from pathlib import Path

from PIL import Image, ImageDraw

# Plainbill screens are sparse (white, little text); a blank or splash-only screen is below 0.005.
FLOOR = 0.01
EXPECTED = ['01-home-empty', '02-my-business', '03-new-invoice', '04-new-client', '05-invoice-filled',
            '06-home-after-restart', '07-share-sheet', '08-sent', '09-line-offer', '10-converted', '11-estimates',
            '12-unlimited', '13-backup-share', '14-after-backup', '14a-save-refused', '14b-save-caught-up',
            '14c-delete-kept', '15-nothing-to-send', '16-preview', '17-name', '18-sent-next', '19-unpaid']

# The preview's words and buttons are drawn by the app and the PDF inside by the phone's web view: a view that drew nothing
# would still pass the ink check. So the part of the screen where the PDF's title, line and total stand is measured alone:
# mostly white paper, with dark print on it.
PDF_SHOT, PDF_PART = '16-preview', (0.24, 0.50)  # from, to: shares of the screen's height
PAPER, PRINT = 0.60, 0.001


def paper_and_print(im):
    im = im.convert('L')
    w, h = im.size
    part = im.crop((0, int(h * PDF_PART[0]), w, int(h * PDF_PART[1])))
    tones = part.histogram()
    total = sum(tones)
    return sum(tones[245:]) / total, sum(tones[:90]) / total


def pdf_drawn(im):
    paper, dark = paper_and_print(im)
    return paper >= PAPER and dark >= PRINT, f'paper {paper:.2f} (needs {PAPER}), print {dark:.4f} (needs {PRINT})'


# The invoice's own faults of 1.2.0 (run 51556897100), which the robot passed because it finds words that cannot be seen. In points
# of the 440 x 956 screen, light mode, normal text size:
# 1. the bar at the bottom shows the total on the left, and Send PDF ends at the page's margin of 16;
# 2. after a send the blue card starts below the header, with its first line in view.
# An update run takes some of these pictures on the live version, which has the bar and no card: there the card is not asked for.
BAR_SHOTS = ('03-new-invoice', '05-invoice-filled', '08-sent', '10-converted', '18-sent-next')
CARD_SHOTS = {'08-sent': False, '18-sent-next': True}  # True: the card has to be there
SEND, CARD = (0x1F, 0x3A, 0x5F), (0xDC, 0xE6, 0xF3)  # primary and sentBg in src/ui/theme.ts
MARGIN, HEADER = 16, 130  # the header ends at 116; a page at its top has the status line first, then the card


def near(p, colour, by=6):
    return all(abs(a - b) <= by for a, b in zip(p, colour))


def bar_right(im):
    im = im.convert('RGB')
    w, h = im.size
    pt = w / 440
    y = range(int(850 * pt), int(905 * pt), 4)
    send = max((x for j in y for x in range(0, w, 2) if near(im.getpixel((x, j)), SEND)), default=-1) / pt
    left = im.crop((int(14 * pt), int(850 * pt), int(60 * pt), int(905 * pt))).convert('L').histogram()
    words = sum(left[:110]) / sum(left)
    return abs(send - (440 - MARGIN)) <= 3 and words >= 0.02, f'Send PDF ends at {send:.0f} (needs {440 - MARGIN}), total {words:.3f} (needs 0.02)'


def card_top(im):
    """Where the blue card starts, in points; None without one. Looked for at its left edge, where it has no words."""
    im = im.convert('RGB')
    w, h = im.size
    pt = w / 440
    x = int(22 * pt)
    rows = [y for y in range(int(60 * pt), int(500 * pt)) if near(im.getpixel((x, y)), CARD)]
    return rows[0] / pt if len(rows) > 40 * pt else None


def selftest():
    def screen(paper, print_on):
        im = Image.new('RGB', (1320, 2868), '#F5F3EE')
        d = ImageDraw.Draw(im)
        d.rectangle((0, 620, 1320, 2500), fill=paper)
        d.rectangle((60, 2580, 1260, 2730), fill='#1F3A5F')
        if print_on:
            d.rectangle((1050, 760, 1240, 790), fill='#1a1a1a')
            d.rectangle((110, 1010, 1210, 1013), fill='#1a1a1a')
        return im

    cases = [('a drawn page', screen('#FFFFFF', True), True), ('white paper with no print', screen('#FFFFFF', False), False),
             ('the empty grey of the app', screen('#EBE8E1', False), False), ('a black view', screen('#000000', False), False)]
    wrong = [name for name, im, want in cases if pdf_drawn(im)[0] != want]

    def invoice(total=True, send_to=424, card=140):
        im = Image.new('RGB', (1320, 2868), '#F5F3EE')
        d = ImageDraw.Draw(im)
        if card is not None:
            d.rectangle((48, card * 3, 1272, (card + 100) * 3), fill='#DCE6F3')
        if total:
            for x in (50, 74, 98, 122, 146):
                d.rectangle((x, 2610, x + 9, 2670), fill='#1a1a1a')
        d.rectangle((900, 2560, send_to * 3, 2710), fill='#1F3A5F')
        return im

    bars = [('a bar with its total', invoice(), True), ('a bar without its total', invoice(total=False), False),
            ('Send PDF past the margin', invoice(send_to=434), False)]
    wrong += [name for name, im, want in bars if bar_right(im)[0] != want]
    cards = [('a card below the header', invoice(), 140), ('a card under the header', invoice(card=90), 90), ('no card', invoice(card=None), None)]
    wrong += [name for name, im, want in cards if card_top(im) != want]
    cases += bars + cards
    print('check_shots samples:', f'misjudged {wrong}' if wrong else f'{len(cases)} of {len(cases)} judged right')
    return 1 if wrong else 0


def ink(path):
    im = Image.open(path).convert('RGB')
    im.thumbnail((300, 650))
    px = list(im.getdata())
    bg = Counter(px).most_common(1)[0][0]
    far = sum(1 for p in px if abs(p[0] - bg[0]) + abs(p[1] - bg[1]) + abs(p[2] - bg[2]) > 60)
    return far / len(px)


def main():
    if sys.argv[1] == '--selftest':
        sys.exit(selftest())
    folder = Path(sys.argv[1])
    found = {p.stem: p for p in folder.rglob('*.png')}
    bad = []
    for name in EXPECTED:
        if name not in found:
            print(f'{name:26} MISSING')
            bad.append(f'{name}: no screenshot')
            continue
        share = ink(found[name])
        verdict = 'ok' if share >= FLOOR else f'BELOW {FLOOR:.2f}'
        print(f'{name:26} {share:.3f} {verdict}')
        if share < FLOOR:
            bad.append(f'{name}: ink {share:.3f}, needs {FLOOR:.2f} (blank screen?)')
    if PDF_SHOT in found:
        ok, what = pdf_drawn(Image.open(found[PDF_SHOT]))
        print(f'{PDF_SHOT} PDF: {what} {"ok" if ok else "NOT DRAWN"}')
        if not ok:
            bad.append(f'{PDF_SHOT}: the PDF was not drawn ({what})')
    for name in BAR_SHOTS:
        if name in found:
            ok, what = bar_right(Image.open(found[name]))
            print(f'{name} bar: {what} {"ok" if ok else "WRONG"}')
            if not ok:
                bad.append(f'{name}: the bar at the bottom is wrong ({what})')
    for name, needed in CARD_SHOTS.items():
        if name in found:
            top = card_top(Image.open(found[name]))
            ok = not needed if top is None else top >= HEADER
            print(f'{name} card: {"none" if top is None else f"starts at {top:.0f} (needs {HEADER} or more)"} {"ok" if ok else "WRONG"}')
            if not ok:
                bad.append(f'{name}: the card that says it was sent is {"missing" if top is None else "hidden under the header"}')
    if bad:
        print('FAILED: ' + '; '.join(bad))
        sys.exit(1)
    print('Every expected screen was drawn.')


if __name__ == '__main__':
    main()
