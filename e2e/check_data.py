"""What Plainbill really saved, read from its own file after each robot flow (App Pipeline/PLAYBOOK-qa.md).

    python3 check_data.py <flow name> <app data container>

The screen saying "Saved" is not proof: this opens plainbill.json (and the files the app shared) and checks them.
Prints each check; exits 1 on the first that fails.
"""
import json
import sys
from pathlib import Path

flow, root = sys.argv[1], Path(sys.argv[2])


def fail(msg):
    print(f'FAILED: {msg}')
    sys.exit(1)


def ok(msg):
    print(f'Saved file: {msg} (ok)')


files = list(root.rglob('plainbill.json'))
if not files:
    fail('no plainbill.json in the app container')
data = json.loads(files[0].read_text(encoding='utf-8'))
docs = {d['number']: d for d in data.get('docs', [])}
clients = {c['id']: c['name'] for c in data.get('clients', [])}
items = data.get('items', [])
name = data.get('business', {}).get('name')


def lines(num):
    d = docs[num]
    return [(i['description'], i['qtyMilli'], i['unitCents']) for i in items if i['docId'] == d['id']]


def need(cond, what, got):
    if not cond:
        fail(f'{what}: got {got!r}')
    ok(what)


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
    need(docs['INV-0001']['status'] == 'SENT', 'INV-0001 sent', docs['INV-0001']['status'])
    pdfs = [p for p in root.rglob('*.pdf') if 'INV-0001' in p.name]
    need(bool(pdfs) and pdfs[0].read_bytes()[:4] == b'%PDF', 'a real PDF named for INV-0001 was shared',
         [p.name for p in pdfs])
elif flow.startswith('04-'):
    need(set(docs) == {'INV-0001', 'INV-0002', 'EST-0001'}, 'three documents', sorted(docs))
    est, inv = docs['EST-0001'], docs['INV-0002']
    need(est['status'] == 'CONVERTED', 'EST-0001 turned into an invoice', est['status'])
    need(inv['status'] == 'DRAFT' and inv['fromEstimateId'] == est['id'], 'INV-0002 a draft made from EST-0001',
         (inv['status'], inv['fromEstimateId'], est['id']))
    need(lines('INV-0002') == [('Rewire kitchen', 1000, 12500)], 'its line copied from the estimate', lines('INV-0002'))
    need(docs['INV-0001']['status'] == 'SENT', 'INV-0001 still sent', docs['INV-0001']['status'])
elif flow.startswith('05-'):
    backups = [p for p in root.rglob('Plainbill backup *.json')]
    if not backups:
        fail('no backup file shared')
    text = backups[0].read_text(encoding='utf-8')
    need('Bright Sparks Electrical' in text and 'INV-0002' in text and 'EST-0001' in text,
         f'backup {backups[0].name} holds the business and every document', len(text))
    json.loads(text)
    ok('backup is valid JSON')
