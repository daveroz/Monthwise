"""Turns the Finance Book workbook (Excel) into a Budgetwise backup, to restore in the app (Settings, Restore from a file).

    python3 tools/import_workbook.py Finance_Book.xlsx budgetwise-backup.json [--today 2026-12-09]

Needs openpyxl. What it reads, and how each formula becomes the app's:

  Planner, Planner (2027), ...   one planner a year (the year is in A4). Rows 1-3 hold the weekly costs; each line
                                 under Income, Expenses, Savings and Debt becomes
                                   weekly  =ROUNDUP((($B$1+$B$2)*3)*B5,-3)  so much each time (B1+B2), 3 times a week,
                                           times the month's weeks (row 5), rounded up to the thousand
                                   link    =+B7, the same as an income line (an allowance spent as it comes in)
                                   fixed   numbers, and sums such as =1200000+350000 or =ROUNDUP(480000+113050,-3),
                                           which stay as typed so they can be read and changed in the app
  Expense Control                each table's title (=+Planner!A14) names an expense to track; its budget becomes
                                 this pay period's own budget where it differs from the plan; each row an expense.
  Balance Tracker                the accounts (what you spend from, a savings account, what you owe on a card, an
                                 investment kept apart); the savings pots and what each one's estimate
                                 counts on; the pension and severance funds; the salary history (an estimate such as
                                 =+J9*1.15 stays an estimate of 15% on the last); and, among the fixed expenses, the
                                 bills still to pay this period (the others are marked paid).

Each figure the app will show is checked against the value Excel saved with the workbook: run
tests/check_import.js on the result. Your figures stay in the file you write; nothing is sent anywhere.
"""
import argparse
import datetime as dt
import json
import re
import secrets
import sys

import openpyxl

COLS = 'BCDEFGHIJKLM'
uid = lambda: secrets.token_hex(5)


def text(v):
    return '' if v is None else str(v).strip()


def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else 0


def nice(n):
    """A number as it would be typed: 12500, 1.053."""
    return str(int(n)) if float(n).is_integer() else repr(float(n))


class Book:
    def __init__(self, path):
        self.f = openpyxl.load_workbook(path)                    # formulas
        self.v = openpyxl.load_workbook(path, data_only=True)   # the values Excel saved

    def label(self, ws, ref):
        """A cell's words, following =+A14 (or =+Planner!A14) to the cell it copies."""
        raw = ws[ref].value
        m = re.fullmatch(r"=\+?(?:'?([^'!]+)'?!)?\$?([A-Z]+)\$?(\d+)", text(raw))
        if m:
            sheet = self.f[m.group(1)] if m.group(1) else ws
            return self.label(sheet, f'{m.group(2)}{m.group(3)}')
        return text(raw)


def planner(book, ws):
    wv = book.v[ws.title]
    year = int(ws['A4'].value)
    # the weekly costs in A1:D3: a label and its amount
    params = {}
    for lc, vc in (('A', 'B'), ('C', 'D')):
        for r in (1, 2, 3):
            params[f'{vc}{r}'] = (book.label(ws, f'{lc}{r}'), num(ws[f'{vc}{r}'].value))
    groups = ['income', 'expense', 'saving', 'debt']
    gi, lines, row_of, saved_of = 0, [], {}, {}
    r = 6
    while r <= ws.max_row and gi < len(groups):
        name = text(ws[f'A{r}'].value)
        if name == 'Description' or name.endswith('%') or not name:
            r += 1
            continue
        if name.startswith('Total'):
            gi += 1
            r += 1
            continue
        line = read_line(book, ws, wv, r, name, groups[gi], params, row_of)
        saved_of[line['id']] = [num(wv[f'{c}{r}'].value) for c in COLS]
        row_of[r] = line
        lines.append(line)
        r += 1
    # links are made once every line has its id
    for l in lines:
        if l.get('kind') == 'link':
            l['link'] = row_of[l.pop('linkRow')]['id']
    inc = [l for l in lines if l['group'] == 'income']
    sal = [l for l in inc if l['name'].lower() == 'salary'] or inc[:1]
    for l in sal:
        l['salary'] = True
    rows = {text(ws[f'A{r}'].value): r for r in range(1, ws.max_row + 1)}
    want = {k: [num(wv[f'{c}{rows[name]}'].value) for c in COLS] for k, name in (
        ('weeks', 'Number of Weeks'), ('income', 'Total Income'), ('expense', 'Total Expense'), ('expensePct', 'Expense %'),
        ('saving', 'Total Saving'), ('savingPct', 'Saving %'), ('debt', 'Total Debt'), ('debtPct', 'Debt %'),
        ('surplus', 'Surplus / Deficit'), ('capacity', 'Debt Capacity $'), ('capacityPct', 'Debt Capacity %')) if name in rows}
    CHECK['plans'][str(year)] = {'months': want, 'lines': [[l['name'], saved_of[l['id']]] for l in lines]}
    return {'id': uid(), 'year': year, 'lines': lines, 'created': now_ms(), 'updated': now_ms()}


WEEKLY = re.compile(r'=\s*(ROUNDUP\()?\(*(?P<body>.*?)\)*(?:,\s*-3\))?$', re.I)


def read_line(book, ws, wv, r, name, group, params, row_of):
    cells = [ws[f'{c}{r}'].value for c in COLS]
    saved = [num(wv[f'{c}{r}'].value) for c in COLS]
    line = {'id': uid(), 'group': group, 'name': name}

    # weekly: the same formula in every month, built from the weekly costs and the month's weeks (row 5)
    shapes = {re.sub(r'(?<![$A-Z])[B-M]5\b', 'W', text(c)) for c in cells}
    if len(shapes) == 1:
        f = shapes.pop()
        if f.startswith('=') and 'W' in f and re.search(r'\$[BD]\$[123]', f):
            refs = re.findall(r'\$([BD])\$([123])', f)
            parts = [params[f'{a}{b}'] for a, b in refs]
            price = sum(v for _, v in parts)
            body = re.sub(r'\$([BD])\$([123])', lambda m: nice(params[m.group(1) + m.group(2)][1]), f[1:])
            per_week = eval_xl(body.replace('W', '1'))
            rounded = f.upper().startswith('=ROUNDUP(')
            if rounded:
                per_week = eval_xl(re.sub(r'(?i)^ROUNDUP\((.*),\s*-3\)$', r'\1', body).replace('W', '1'))
            times = per_week / price if price else 0
            if price and abs(times - round(times)) < 1e-9:
                line.update(kind='weekly', price=price, times=int(round(times)), round=rounded)
                if len(parts) > 1:
                    line['pf'] = '+'.join(nice(v) for _, v in parts)
                    line['note'] = ' + '.join(f'{n} {v:,.0f}' for n, v in parts)
                return line

    # link: =+B7 in some months, the same amounts typed in the others
    link_rows = set()
    for c, v in zip(COLS, cells):
        m = re.fullmatch(r'=\+?\$?([B-M])\$?(\d+)', text(v))
        if m and m.group(1) == c:
            link_rows.add(int(m.group(2)))
    if len(link_rows) == 1:
        lr = link_rows.pop()
        if lr in row_of:
            src = [num(book.v[ws.title][f'{c}{lr}'].value) for c in COLS]
            if all(abs(a - b) < 1e-6 for a, b in zip(saved, src)):
                line.update(kind='link', linkRow=lr)
                return line

    # fixed: amounts and sums
    v, f = [], []
    for c, raw, val in zip(COLS, cells, saved):
        t = text(raw)
        if t.startswith('='):
            expr = t[1:].lstrip('+').strip()
            if re.search(r'[A-Z]+\$?\d', expr.replace('ROUNDUP', '').replace('ROUNDDOWN', '').replace('ROUND', '')):
                v.append(val)       # it refers to other cells: keep the amount it came to
                f.append(None)
            elif re.fullmatch(r'[\d.]+', expr):
                v.append(val)       # =10800000: just a number
                f.append(None)
            else:
                v.append(val)
                f.append(expr)
        else:
            v.append(num(raw))
            f.append(None)
    line.update(kind='fixed', v=v)
    if any(f):
        line['f'] = f
    return line


def eval_xl(s):
    """A sum with ROUNDUP in it, for checking the weekly formulas."""
    s = s.replace('^', '**')

    def roundup(x, d=0):
        import math
        k = 10 ** (-d)
        return math.copysign(math.ceil(abs(x) / k - 1e-9) * k, x)
    return eval(s, {'__builtins__': {}}, {'ROUNDUP': roundup})


def now_ms():
    return int(dt.datetime.now().timestamp() * 1000)


def payday(y, m, day=25):
    """The month's payday: the 25th, or the Friday before when it falls on a weekend (m may pass 12)."""
    y, m = y + (m - 1) // 12, (m - 1) % 12 + 1
    d = dt.date(y, m, day)
    if d.weekday() == 5:
        d -= dt.timedelta(days=1)
    elif d.weekday() == 6:
        d -= dt.timedelta(days=2)
    return d


def period_of(today):
    y, m = today.year, today.month
    if today < payday(y, m):
        y, m = (y, m - 1) if m > 1 else (y - 1, 12)
    return y, m


def expense_control(book, plans, key):
    ws = book.f['Expense Control']
    tracked, budgets, entries, planned_from = [], {}, [], {}
    for start in range(1, ws.max_column + 1, 2):
        name_ref = f'{openpyxl.utils.get_column_letter(start)}1'
        name = book.label(ws, name_ref)
        if not name:
            continue
        m = re.fullmatch(r"=\+?'?([^'!]+)'?!\$?A\$?(\d+)", text(ws[name_ref].value))
        if m:
            planned_from[name] = (m.group(1), int(m.group(2)))
        a, b = openpyxl.utils.get_column_letter(start), openpyxl.utils.get_column_letter(start + 1)
        tracked.append(name)
        budgets[name] = num(ws[f'{b}2'].value)
        r = 6
        while r <= ws.max_row:
            src, amt = ws[f'{a}{r}'].value, ws[f'{b}{r}'].value
            if src is None and amt is None:
                break
            if amt is not None:
                entries.append({'id': uid(), 'envelope': name, 'note': text(src), 'amount': num(amt), 'date': None})
            r += 1
    return tracked, budgets, entries, planned_from


def balance(book, plans):
    ws, wv = book.f['Balance Tracker'], book.v['Balance Tracker']
    expect = {'D3': '=+SUM(A3:B3,B7)-C3', 'C3': '=+SUM(A7)', 'D11': '=SUM(A11:C11)+B7', 'E3': '=+SUM(D11,E21)', 'F3': '=+D3-E3'}
    for ref, f in expect.items():
        if text(ws[ref].value).replace(' ', '') != f:
            sys.exit(f'Balance Tracker {ref} is {ws[ref].value!r}, not {f}: the layout has changed; update tools/import_workbook.py')

    def amount(ref):
        raw = text(ws[ref].value)
        out = {'amount': num(wv[ref].value)}
        if raw.startswith('=') and not re.search(r'[A-Z]+\$?\d', raw[1:]):
            out['f'] = raw[1:].lstrip('+')
        return out

    accounts = []
    ids = {}
    for ref, name_ref, kind in (('A3', 'A2', 'spending'), ('B3', 'B2', 'spending'), ('B7', 'B6', 'savings'),
                                ('A7', 'A6', 'credit'), ('C7', 'C6', 'investment')):
        a = {'id': uid(), 'name': text(ws[name_ref].value), 'kind': kind, **amount(ref)}
        ids[ref] = a['id']
        accounts.append(a)

    funds, fund_ids = [], {}
    for col in 'IJK':
        kind_word = text(ws[f'{col}2'].value).lower()
        kind = 'pension' if 'pens' in kind_word else 'severance' if 'santia' in kind_word else 'other'
        f = {'id': uid(), 'name': text(ws[f'{col}3'].value), 'kind': kind, 'amount': num(wv[f'{col}4'].value)}
        fund_ids[f'{col}4'] = f['id']
        funds.append(f)

    salaries = []
    r = 8
    while text(ws[f'H{r}'].value):
        raw = text(ws[f'J{r}'].value)
        d = ws[f'I{r}'].value
        row = {'id': uid(), 'company': text(ws[f'H{r}'].value), 'date': d.date().isoformat() if hasattr(d, 'date') else None}
        m = re.fullmatch(r'=\+?J(\d+)\*([\d.]+)', raw.replace(' ', ''))
        if m and int(m.group(1)) == r - 1:
            row['company'] = re.sub(r'\s*\(est\.?\)\s*$', '', row['company'], flags=re.I)  # the app tags estimates itself
            row.update(est=True, growth=round(float(m.group(2)) - 1, 10), amount=num(wv[f'J{r}'].value))
        else:
            row.update(amount=num(wv[f'J{r}'].value))
        salaries.append(row)
        r += 1
    last_salary_ref = f'J{r - 1}'

    pots = []
    for col in 'ABC':
        p = {'id': uid(), 'name': text(ws[f'{col}10'].value), 'saved': num(wv[f'{col}11'].value), 'extras': []}
        est = ws[f'{col}13'].value
        f = text(getattr(est, 'text', est))
        m = re.search(r"Planner!B(\d+):M\1", f)
        if m:
            p['line'] = text(book.f['Planner'][f'A{m.group(1)}'].value)
        # what else the estimate counts on: an account, a fund, the latest salary
        rest = re.sub(r'SUMPRODUCT\(.*\)\s*\)', '', f, flags=re.S)
        for ref in re.findall(r'\b([A-K]\d+)\b', rest):
            if ref == f'{col}11':
                continue
            if ref in ids:
                p['extras'].append({'kind': 'account', 'ref': ids[ref]})
            elif ref in fund_ids:
                p['extras'].append({'kind': 'fund', 'ref': fund_ids[ref]})
            elif ref == last_salary_ref:
                p['extras'].append({'kind': 'salary'})
            else:
                p['extras'].append({'kind': 'amount', 'name': ref, 'amount': num(wv[ref].value)})
        pots.append(p)

    # the fixed expenses still to pay: typed amounts above zero (the others come from Expense Control, or are paid)
    unpaid = []
    for r in (17, 19, 21):
        for col in 'ABCDEF':
            v, name = ws[f'{col}{r}'].value, text(ws[f'{col}{r - 1}'].value)
            if isinstance(v, (int, float)) and v > 0 and name != 'Total':
                unpaid.append((name, v))
    CHECK['balance'] = {k: num(wv[ref].value) for k, ref in (('have', 'D3'), ('setAside', 'E3'), ('free', 'F3'), ('saved', 'D11'),
                                                             ('stillToSpend', 'E21'), ('owed', 'C3'), ('fundsTotal', 'L3'))}
    CHECK['balance']['estimates'] = [num(wv[f'{c}13'].value) for c in 'ABC']
    CHECK['balance']['latestSalary'] = num(wv[last_salary_ref].value)
    return {'accounts': accounts, 'pots': pots, 'funds': funds, 'salaries': salaries}, unpaid


ALIASES = {'admin bill': 'administración'}
CHECK = {'plans': {}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('xlsx')
    ap.add_argument('out')
    ap.add_argument('--today', help='the day the workbook was last brought up to date (YYYY-MM-DD); default today')
    a = ap.parse_args()
    today = dt.date.fromisoformat(a.today) if a.today else dt.date.today()
    book = Book(a.xlsx)
    plans = [planner(book, book.f[n]) for n in book.f.sheetnames if n.startswith('Planner')]
    plans.sort(key=lambda p: p['year'])
    y, m = period_of(today)
    key = f'{y}-{m:02d}'
    tracked, budgets, entries, planned_from = expense_control(book, plans, key)
    bal, unpaid = balance(book, plans)

    # this period's own budgets, only where they differ from what the planner it names has for this month
    plan = next((p for p in plans if p['year'] == y), None)
    own = {}
    for name, b in budgets.items():
        sheet, row = planned_from.get(name, (None, None))
        planned = None
        if sheet and int(book.f[sheet]['A4'].value) == y:
            planned = num(book.v[sheet][f'{COLS[m - 1]}{row}'].value)
        if planned is None or abs(planned - b) > 1e-6:
            own[name] = b
    paid = {}
    if plan:
        unpaid_names = {ALIASES.get(n.lower(), n.lower()) for n, _ in unpaid}
        for l in plan['lines']:
            if l['group'] == 'expense' and l['name'].lower() not in {t.lower() for t in tracked} and l['name'].lower() not in unpaid_names:
                paid[l['name']] = True
    current = next((p for p in plans if p['year'] == today.year), plans[-1])
    out = {
        'app': 'monthwise', 'version': 1, 'exported': dt.datetime.now().isoformat(timespec='seconds'),
        'source': 'Finance Book workbook', 'importedOn': today.isoformat(),
        'settings': {'currency': 'COP', 'payday': 25, 'shift': 'before', 'capacity': 0.35},
        'plans': plans, 'activePlan': current['id'],
        'spending': {'tracked': tracked, 'periods': {key: {'budgets': own, 'entries': entries, 'paid': paid}}},
        'balance': bal,
    }
    ws = book.v['Expense Control']
    CHECK['envelopes'] = {book.label(book.f['Expense Control'], f'{openpyxl.utils.get_column_letter(c)}1'):
                          [num(ws[f'{openpyxl.utils.get_column_letter(c + 1)}{r}'].value) for r in (2, 3, 4)]
                          for c in range(1, book.f['Expense Control'].max_column + 1, 2)
                          if book.label(book.f['Expense Control'], f'{openpyxl.utils.get_column_letter(c)}1')}
    CHECK['today'] = today.isoformat()
    with open(a.out + '.check.json', 'w') as fh:
        json.dump(CHECK, fh, ensure_ascii=False)
    with open(a.out, 'w') as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)
    print(f'{len(plans)} planners ({", ".join(str(p["year"]) for p in plans)}), {len(tracked)} tracked expenses, '
          f'{len(entries)} expenses this period ({key}), {len(bal["accounts"])} accounts, {len(bal["pots"])} pots, '
          f'{len(bal["funds"])} funds, {len(bal["salaries"])} salaries -> {a.out}')


if __name__ == '__main__':
    main()
