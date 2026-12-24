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
    if bad:
        print('FAILED: ' + '; '.join(bad))
        sys.exit(1)
    print('Every expected screen was drawn.')


if __name__ == '__main__':
    main()
