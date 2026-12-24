"""What Plainbill really saved, read from its own file after each robot flow (App Pipeline/PLAYBOOK-qa.md).

    python3 check_data.py <flow name> <app data container> <state file>

The screen saying "Saved" is not proof: this opens plainbill.json (and the files the app shared) and checks them.
Each document and client is tied to its id across flows (APP-CHECKLIST 43aj): the state file keeps what the
earlier flows saw, so a document silently replaced, renumbered or duplicated fails even when every count is right.
A flow with no check here fails (43ag). Its own sample test is test_check_data.py (43ad).
Prints each check; exits 1 on the first that fails.
"""
import json
import sys
from pathlib import Path

from pypdf import PdfReader


class Fail(Exception):
    pass


def printed(pdf):
    """The words printed inside a PDF. Spaces are left out: a PDF keeps where words stand, not what is between them."""
    try:
        return ''.join(''.join(page.extract_text() for page in PdfReader(str(pdf)).pages).split())
    except Exception as e:
        raise Fail(f'{pdf.name} could not be read: {e!r}')


def check(flow, root, state):
    """Checks the container after `flow`; returns the lines to print and the new state. Raises Fail."""
    root = Path(root)
    out = []

    def fail(msg):
        raise Fail(msg)

    def need(cond, what, got):
        if not cond:
            fail(f'{what}: got {got!r}')
        out.append(f'Saved file: {what} (ok)')

    if flow.startswith('06-'):
        state = {}  # this flow starts on a wiped phone: a new person, with no record from the flows before

    files = [p for p in root.rglob('plainbill.json') if p.is_file()]
    if not files:
        fail('no plainbill.json in the app container')
    data = json.loads(files[0].read_text(encoding='utf-8'))
    docs = {d['number']: d for d in data.get('docs', [])}
    if len(docs) != len(data.get('docs', [])):
        fail('two documents share a number: %r' % [d['number'] for d in data['docs']])
    clients = {c['id']: c['name'] for c in data.get('clients', [])}
    items = data.get('items', [])
    name = data.get('business', {}).get('name')

    rates = [p for p in root.rglob('rate.json') if p.is_file()]
    rate = json.loads(rates[0].read_text(encoding='utf-8')) if rates else {}

    # A good send is followed by Apple's rating request. The app notes one only when it was really asked for, so a send
    # with none noted means the request that should have come never came. 1.1.1 (the upgrade run) notes the count alone.
    def one_send_one_request(old_ok=False):
        need(rate in [{'sends': 1, 'asked': [1]}] + ([{'sends': 1}] if old_ok else []),
             'one send counted, and the rating request that belongs to it was made once', rate)

    def lines(num):
        d = docs[num]
        return [(i['description'], i['qtyMilli'], i['unitCents']) for i in items if i['docId'] == d['id']]

    # Every document an earlier flow saw is still the same record: same id, same client, same lines.
    def ident(num):
        d = docs[num]
        return {'id': d['id'], 'client': clients.get(d['clientId']), 'lines': [list(x) for x in lines(num)]}

    seen = dict(state.get('docs', {}))
    for num, was in seen.items():
        need(num in docs, f'{num} still there', sorted(docs))
        need(ident(num) == was, f'{num} still the same record (id {was["id"]}, its client and lines)', ident(num))

    if flow.startswith('01-'):
        need(name == 'Bright Sparks Electrical', 'business name stored', name)
        need(not docs, 'no documents yet', list(docs))
    elif flow.startswith('02-'):
        need(list(clients.values()) == ['Mrs Patel'], 'one client, Mrs Patel', list(clients.values()))
        need(list(docs) == ['INV-0001'], 'one document, INV-0001', list(docs))
        d = docs['INV-0001']
        need(d['status'] == 'DRAFT' and clients.get(d['clientId']) == 'Mrs Patel', 'INV-0001 a draft for Mrs Patel',
             (d['status'], clients.get(d['clientId'])))
        need(lines('INV-0001') == [('Rewire kitchen', 2000, 12500)], 'its line: Rewire kitchen, 2 x 125.00', lines('INV-0001'))
        need(d['taxRate'] == 10000, 'tax 10%', d['taxRate'])
    elif flow.startswith('03-'):
        need(set(docs) == {'INV-0001'}, 'still one document', sorted(docs))
        need(docs['INV-0001']['status'] == 'SENT', 'INV-0001 sent', docs['INV-0001']['status'])
        pdfs = [p for p in root.rglob('*.pdf') if 'INV-0001' in p.name]
        need(bool(pdfs) and pdfs[0].read_bytes()[:4] == b'%PDF', 'a real PDF named for INV-0001 was shared',
             [p.name for p in pdfs])
        one_send_one_request(old_ok=True)
    elif flow.startswith('04-'):
        need(set(docs) == {'INV-0001', 'INV-0002', 'EST-0001'}, 'three documents', sorted(docs))
        est, inv = docs['EST-0001'], docs['INV-0002']
        need(est['status'] == 'CONVERTED', 'EST-0001 turned into an invoice', est['status'])
        need(inv['status'] == 'DRAFT' and inv['fromEstimateId'] == est['id'], 'INV-0002 a draft made from EST-0001',
             (inv['status'], inv['fromEstimateId'], est['id']))
        need(lines('INV-0002') == [('Rewire kitchen', 1000, 12500)], 'its line copied from the estimate', lines('INV-0002'))
        need(docs['INV-0001']['status'] == 'SENT', 'INV-0001 still sent', docs['INV-0001']['status'])
    elif flow.startswith('04b-'):
        # The disk refused: the note typed on INV-0002 is nowhere in the file.
        need(set(docs) == {'INV-0001', 'INV-0002', 'EST-0001'}, 'still three documents', sorted(docs))
        need(docs['INV-0002'].get('notes', '') == '', 'INV-0002 note not saved while the disk refused', docs['INV-0002'].get('notes'))
        need('Quillfern' not in files[0].read_text(encoding='utf-8'), 'the refused words are nowhere in the file', '')
    elif flow.startswith('04c-'):
        need(set(docs) == {'INV-0001', 'INV-0002', 'EST-0001'}, 'still three documents', sorted(docs))
        need(docs['INV-0002'].get('notes') == 'Quillfern by transfer', 'INV-0002 note saved by itself once there was room',
             docs['INV-0002'].get('notes'))
        need(docs['INV-0001'].get('notes', '') == '' and docs['EST-0001'].get('notes', '') == '',
             'no other document got the note', (docs['INV-0001'].get('notes'), docs['EST-0001'].get('notes')))
    elif flow.startswith('04d-'):
        need(set(docs) == {'INV-0001', 'INV-0002', 'EST-0001'}, 'Keep deleted nothing: still three documents', sorted(docs))
        need(docs['INV-0002'].get('notes') == 'Quillfern by transfer', 'INV-0002 kept with its note', docs['INV-0002'].get('notes'))
        # After the Cancel (Keep) every field of every stored row is exactly as just before it (43ao), not only counts.
        was = state.get('file')
        need(was is not None, 'a snapshot from the flow before Keep exists', None)
        changed = sorted(k for k in set(was) | set(data) if was.get(k) != data.get(k))
        need(data == was, 'every field of every stored row exactly as before Keep', changed)
    elif flow.startswith('05-'):
        backups = [p for p in root.rglob('Plainbill backup *.json')]
        if not backups:
            fail('no backup file shared')
        text = backups[0].read_text(encoding='utf-8')
        need('Bright Sparks Electrical' in text and 'INV-0002' in text and 'EST-0001' in text,
             f'backup {backups[0].name} holds the business and every document', len(text))
        back = json.loads(text)
        out.append('Saved file: backup is valid JSON (ok)')
        bdocs = {d['number']: d['id'] for d in back.get('docs', [])} if isinstance(back, dict) else {}
        want = {n: d['id'] for n, d in docs.items()}
        need(bdocs == want, 'backup holds every document under its own id', bdocs)
    elif flow.startswith('06-'):
        # Two things a new person tries, neither of which may cost anything: sending an empty invoice, and looking first.
        need(list(docs) == ['INV-0001'], 'one document, INV-0001', list(docs))
        need(docs['INV-0001']['status'] == 'DRAFT', 'INV-0001 still a draft after the preview', docs['INV-0001']['status'])
        need(lines('INV-0001') == [('Reglaze window', 1000, 8000)], 'its line: Reglaze window, 80.00', lines('INV-0001'))
        need(data.get('sent') == [], 'no free send used', data.get('sent'))
        need(not rate, 'nothing counted towards the rating prompt', rate)
        need(name == '', 'no name typed yet', name)
        pdfs = [p for p in root.rglob('*.pdf') if 'INV-0001' in p.name]
        need(bool(pdfs) and pdfs[0].read_bytes()[:4] == b'%PDF', 'the preview made a real PDF', [p.name for p in pdfs])
    elif flow.startswith('07-'):
        need(name == 'Oak Lane Glazing', 'the name typed at the first send is kept', name)
        need(docs['INV-0001']['status'] == 'PAID', 'INV-0001 marked paid', docs['INV-0001']['status'])
        sent = data.get('sent') or []
        need(len(sent) == 1 and sent[0].endswith(':INV-0001'), 'one free send used', sent)
        # The preview made PDFs too, without the name: the one that was sent is the last one made.
        pdfs = sorted(root.rglob('*.pdf'), key=lambda p: p.stat().st_mtime_ns)
        need(bool(pdfs), 'a PDF was made', pdfs)
        words = printed(pdfs[-1])
        need(all(w in words for w in ('OakLaneGlazing', 'INV-0001', 'Reglazewindow', '$80.00')),
             'printed inside the PDF that was sent: the name, INV-0001, its line and $80.00', words[:300])
        one_send_one_request()
    else:
        fail(f'no stored-data check for flow {flow} (add one to check_data.py)')

    for num in docs:
        seen.setdefault(num, ident(num))
    # A document's lines may change only in the flow that edits them; none of the later flows do.
    return out, {'docs': {n: ident(n) for n in seen if n in docs}, 'file': data}


def main():
    flow, root, state_file = sys.argv[1], sys.argv[2], Path(sys.argv[3])
    state = json.loads(state_file.read_text()) if state_file.exists() else {}
    try:
        out, new = check(flow, root, state)
    except Fail as e:
        print(f'FAILED: {e}')
        sys.exit(1)
    print('\n'.join(out))
    state_file.write_text(json.dumps(new))


if __name__ == '__main__':
    main()
