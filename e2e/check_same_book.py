"""Upgrade run: the saved book after the update holds everything the old version saved (APP-CHECKLIST 43ez).

    python3 check_same_book.py <before.json> <after.json>
    python3 check_same_book.py --selftest

Every value the old version saved must be in the new file unchanged, at the same place (lists item by item). The new
version may add fields of its own; it may not drop, change or reorder anything. Exits 1 on the first difference.
"""
import json
import sys


def missing(before, after, where='book'):
    """The first place where `after` does not hold `before`, or None."""
    if isinstance(before, dict):
        if not isinstance(after, dict):
            return f'{where}: was an object, now {type(after).__name__}'
        for key, value in before.items():
            if key not in after:
                return f'{where}.{key}: gone'
            found = missing(value, after[key], f'{where}.{key}')
            if found:
                return found
        return None
    if isinstance(before, list):
        if not isinstance(after, list):
            return f'{where}: was a list, now {type(after).__name__}'
        if len(after) != len(before):
            return f'{where}: {len(before)} items before, {len(after)} after'
        for n, (a, b) in enumerate(zip(before, after)):
            found = missing(a, b, f'{where}[{n}]')
            if found:
                return found
        return None
    if before != after or type(before) is not type(after):
        return f'{where}: {before!r} before, {after!r} after'
    return None


def selftest():
    base = {'v': 1, 'docs': [{'id': 1, 'number': 'INV-0001', 'status': 'SENT'}], 'clients': [{'id': 2, 'email': 'a@b'}]}
    same = json.loads(json.dumps(base))
    added = json.loads(json.dumps(base))
    added['docs'][0]['newField'] = True
    cases = [
        (same, True), (added, True),
        ({**base, 'docs': []}, False),
        ({**base, 'clients': [{'id': 2, 'email': 'changed@b'}]}, False),
        ({**base, 'docs': [{'id': 1, 'number': 'INV-0001'}]}, False),
        ({**base, 'v': '1'}, False),
        ({k: v for k, v in base.items() if k != 'clients'}, False),
    ]
    bad = [n for n, (after, ok) in enumerate(cases) if (missing(base, after) is None) != ok]
    if bad:
        print(f'check_same_book.py selftest FAILED on samples {bad}')
        return 1
    print(f'check_same_book.py selftest: {len(cases)} samples judged right')
    return 0


def main(argv):
    if argv[1:] == ['--selftest']:
        return selftest()
    with open(argv[1], encoding='utf-8') as f:
        before = json.load(f)
    with open(argv[2], encoding='utf-8') as f:
        after = json.load(f)
    found = missing(before, after)
    if found:
        print(f'FAILED: the saved book changed across the update: {found}')
        return 1
    print(f"Saved book: every record the old version saved is unchanged after the update "
          f"({len(before.get('docs', []))} documents, {len(before.get('clients', []))} clients, "
          f"{len(before.get('items', []))} lines) (ok)")
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
