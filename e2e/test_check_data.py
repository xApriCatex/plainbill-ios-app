"""Sample test for check_data.py (APP-CHECKLIST 43ad): hand-made app containers shaped like what Plainbill really
saves (plainbill.json as store.ts writes it, the backup as backup.ts writes it), run through every flow in order,
plus samples that must fail. A checker written against an imagined shape is caught here, before it judges a run.

    python3 test_check_data.py
"""
import copy
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from check_data import Fail, check  # noqa: E402

BIZ = {'name': 'Bright Sparks Electrical'}
PATEL = {'id': 1, 'name': 'Mrs Patel'}


def doc(id_, number, status='DRAFT', notes='', **kw):
    return {'id': id_, 'kind': number[:3], 'number': number, 'status': status, 'clientId': 1, 'taxRate': 0,
            'notes': notes, 'fromEstimateId': None} | kw


def line(doc_id, qty):
    return {'id': doc_id * 10, 'docId': doc_id, 'description': 'Rewire kitchen', 'qtyMilli': qty, 'unitCents': 12500}


AFTER = {
    '01-first-run': {'v': 1, 'business': BIZ, 'clients': [], 'docs': [], 'items': []},
    '02-invoice': {'v': 1, 'business': BIZ, 'clients': [PATEL], 'docs': [doc(1, 'INV-0001', taxRate=10000)],
                   'items': [line(1, 2000)]},
}
AFTER['03-send-pdf'] = copy.deepcopy(AFTER['02-invoice'])
AFTER['03-send-pdf']['docs'][0]['status'] = 'SENT'
four = copy.deepcopy(AFTER['03-send-pdf'])
four['docs'] += [doc(2, 'EST-0001', 'CONVERTED'), doc(3, 'INV-0002', fromEstimateId=2)]
four['items'] += [line(2, 1000), line(3, 1000)]
AFTER['04-estimate-to-invoice'] = four
AFTER['04b-save-refused'] = copy.deepcopy(four)
AFTER['04c-save-catches-up'] = copy.deepcopy(four)
AFTER['04c-save-catches-up']['docs'][2]['notes'] = 'Quillfern by transfer'
AFTER['04d-delete-kept'] = copy.deepcopy(AFTER['04c-save-catches-up'])
AFTER['05-unlimited-and-backup'] = copy.deepcopy(AFTER['04d-delete-kept'])
# A new person on a wiped phone (06), who then sends (07).
GLASS = {'id': 20, 'docId': 2, 'description': 'Reglaze window', 'qtyMilli': 1000, 'unitCents': 8000}
AFTER['06-look-first'] = {'v': 1, 'business': {'name': ''}, 'clients': [], 'docs': [doc(2, 'INV-0001', clientId=None)],
                          'items': [GLASS], 'sent': []}
AFTER['07-first-send'] = copy.deepcopy(AFTER['06-look-first'])
AFTER['07-first-send']['business']['name'] = 'Oak Lane Glazing'
AFTER['07-first-send']['docs'][0]['status'] = 'PAID'
AFTER['07-first-send']['sent'] = ['2026-12:INV-0001']


def backup_of(data):
    return {'app': 'plainbill', 'version': 1, 'madeAt': 1, 'sent': [], 'business': data['business'],
            'clients': data['clients'], 'docs': [{'id': d['id'], 'number': d['number']} for d in data['docs']],
            'items': data['items']}


def pdf_of(words):
    """A one-page PDF with [words] printed on it."""
    page = b'BT /F1 12 Tf 40 700 Td (' + words.encode('ascii') + b') Tj ET'
    parts = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
             b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
             b'<< /Length %d >>\nstream\n%s\nendstream' % (len(page), page),
             b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']
    out, at = b'%PDF-1.4\n', []
    for n, part in enumerate(parts, 1):
        at.append(len(out))
        out += b'%d 0 obj\n%s\nendobj\n' % (n, part)
    table = b''.join(b'%010d 00000 n \n' % a for a in at)
    return out + b'xref\n0 6\n0000000000 65535 f \n' + table + b'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % len(out)


NAMELESS = 'INVOICE No. INV-0001 Reglaze window 1 $80.00 $80.00 Total $80.00'
NAMED = 'Oak Lane Glazing ' + NAMELESS


def make(root, flow, data):
    # Nothing is sent before 03, nor by the new person of 06.
    rate = data.pop('rate', None if flow[:2] in ('01', '02', '06') else {'sends': 1, 'asked': [1]})
    pdfs = data.pop('pdfs', [NAMELESS, NAMED] if flow.startswith('07') else [NAMELESS])
    docs = root / 'Documents'
    docs.mkdir(parents=True, exist_ok=True)
    (docs / 'plainbill.json').write_text(json.dumps(data), encoding='utf-8')
    cache = root / 'Library' / 'Caches'
    cache.mkdir(parents=True, exist_ok=True)
    if rate is not None:
        (docs / 'rate.json').write_text(json.dumps(rate), encoding='utf-8')
    if flow >= '03':
        # Every PDF is named for the business as it is now, whatever is printed inside, each in its own folder as the app does.
        named = f"Invoice INV-0001 {data['business']['name']}".strip()
        for n, words in enumerate(pdfs):
            pdf = cache / 'share' / str(9 - n) / f'{named}.pdf'  # folder order is not the order they were made in
            pdf.parent.mkdir(parents=True)
            pdf.write_bytes(pdf_of(words))
            os.utime(pdf, (1_700_000_000 + n, 1_700_000_000 + n))
    if flow.startswith('05'):
        (cache / 'Plainbill backup 2026-11-18.json').write_text(json.dumps(backup_of(data)), encoding='utf-8')


def run(flows, alter=None):
    """Runs the flows in order on fresh containers; returns None when all pass, else the failing flow and reason."""
    state = {}
    for f in flows:
        data = copy.deepcopy(AFTER[f])
        if alter and alter[0] == f:
            alter[1](data)
        with tempfile.TemporaryDirectory() as d:
            make(Path(d), f, data)
            try:
                _, state = check(f, d, state)
            except Fail as e:
                return f'{f}: {e}'
    return None


ALL = list(AFTER)


def swap_ids(d):  # INV-0002 replaced by a new record under the same number: every count stays right
    d['docs'][2]['id'] = 9
    for i in d['items']:
        if i['docId'] == 3:
            i['docId'] = 9


def dup_line(d):
    d['items'].append(line(1, 2000))


def refused_but_saved(d):
    d['docs'][2]['notes'] = 'Quillfern by transfer'


def note_on_wrong_doc(d):
    d['docs'][2]['notes'] = ''
    d['docs'][0]['notes'] = 'Quillfern by transfer'


def keep_deleted(d):
    d['docs'] = d['docs'][:2]
    d['items'] = [i for i in d['items'] if i['docId'] != 3]


def keep_rewrote_field(d):  # the Cancel quietly changed a client's name: every count and record id still right
    d['clients'][0]['name'] = d['clients'][0]['name'] + ' Ltd'


def keep_changed_business(d):
    d['business']['paymentNotes'] = 'changed'


def preview_sent_it(d):
    d['docs'][0]['status'] = 'SENT'


def preview_cost_a_send(d):
    d['sent'] = ['2026-12:INV-0001']


def preview_counted(d):
    d['rate'] = {'sends': 1, 'asked': []}


def old_person_still_there(d):  # the phone was not wiped: a document of the flows before is still in the file
    d['docs'].append(doc(3, 'INV-0002'))


def name_lost(d):
    d['business']['name'] = ''


def asked_twice(d):
    d['rate'] = {'sends': 1, 'asked': [1, 1]}


def never_asked(d):
    d['rate'] = {'sends': 1, 'asked': []}


def no_send_noted(d):
    d['rate'] = None


def by_111(d):  # the upgrade run: 1.1.1 made the first send, and it notes the count alone
    d['rate'] = {'sends': 1}


def name_only_on_the_file(d):
    d['pdfs'] = [NAMELESS, NAMELESS]


def name_only_on_an_earlier_pdf(d):
    d['pdfs'] = [NAMED, NAMELESS]


def another_total(d):
    d['pdfs'] = [NAMELESS, NAMED.replace('$80.00', '$0.00')]


def no_pdf(d):
    d['pdfs'] = []


CASES = [
    ('a preview that marks it sent fails', ALL, ('06-look-first', preview_sent_it), False),
    ('a preview that costs a free send fails', ALL, ('06-look-first', preview_cost_a_send), False),
    ('a preview counted for the rating prompt fails', ALL, ('06-look-first', preview_counted), False),
    ('a phone that was not wiped fails', ALL, ('06-look-first', old_person_still_there), False),
    ('a name asked for and then lost fails', ALL, ('07-first-send', name_lost), False),
    ('a prompt asked for twice for one send fails', ALL, ('07-first-send', asked_twice), False),
    ('a prompt that never came fails', ALL, ('07-first-send', never_asked), False),
    ('a send that was never noted fails', ALL, ('07-first-send', no_send_noted), False),
    ('a prompt that never came at the first send fails', ALL, ('03-send-pdf', never_asked), False),
    ('the first send made by 1.1.1 passes', ALL, ('03-send-pdf', by_111), True),
    ('a send noted as 1.1.1 did, by this version, fails', ALL, ('07-first-send', by_111), False),
    ('a name on the file but not inside it fails', ALL, ('07-first-send', name_only_on_the_file), False),
    ('a name only inside an earlier PDF fails', ALL, ('07-first-send', name_only_on_an_earlier_pdf), False),
    ('a PDF with another total fails', ALL, ('07-first-send', another_total), False),
    ('no PDF at all fails', ALL, ('07-first-send', no_pdf), False),
    ('every flow on what the app really saves passes', ALL, None, True),
    ('INV-0002 replaced under the same number fails', ALL, ('04c-save-catches-up', swap_ids), False),
    ('a duplicated line on INV-0001 fails', ALL, ('04-estimate-to-invoice', dup_line), False),
    ('a note saved while the disk refused fails', ALL, ('04b-save-refused', refused_but_saved), False),
    ('the caught-up note on the wrong invoice fails', ALL, ('04c-save-catches-up', note_on_wrong_doc), False),
    ('an invoice gone after Keep fails', ALL, ('04d-delete-kept', keep_deleted), False),
    ('a field rewritten by Keep fails (43ao)', ALL, ('04d-delete-kept', keep_rewrote_field), False),
    ('a business setting changed by Keep fails (43ao)', ALL, ('04d-delete-kept', keep_changed_business), False),
    ('a flow with no check fails', ALL[:2] + ['99-new-flow'], None, False),
]


def main():
    AFTER['99-new-flow'] = AFTER['02-invoice']
    wrong = []
    for name, flows, alter, want_pass in CASES:
        why = run(flows, alter)
        right = (why is None) == want_pass
        print('%-50s %s%s' % (name, 'ok' if right else 'WRONG', '' if right else f' ({why or "passed"})'))
        if not right:
            wrong.append(name)
    if wrong:
        print('FAILED: check_data.py misjudged: ' + '; '.join(wrong))
        sys.exit(1)
    print('%d of %d samples judged right' % (len(CASES), len(CASES)))


if __name__ == '__main__':
    main()
