"""Мансап Компасы — SQLite қоймасындағы вакансияларды сайт форматына экспорттау.

    collector/data/vacancies.db  →  data/dataset-real.js  (window.MK_DATA)

Анықтамалықтар (өңірлер, салалар, мамандықтар, дағдылар) data/dataset.js-тен
алынады, сондықтан индекстер сайттың қалған бөлігімен сәйкес келеді.
data/dataset.js файлының өзі өзгермейді: сайт әдепкі бойынша бұрынғыша жұмыс істейді.

Вакансия сайтқа тек мамандығы мен өңірі анықталса ғана түседі:
    мамандық — коллектор жазған іздеу сұрауы (query) немесе лауазымдағы сөздер бойынша;
    өңір     — коллектор анықтаған region (8 өңірдің бірі).

Іске қосу:
    python collector/export_site.py
    python collector/export_site.py --db collector/data/vacancies.db --out data/dataset-real.js
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common.config import DB_PATH, PROJECT_ROOT  # noqa: E402

START_Y, START_M = 2020, 1                       # ай индексінің басы (generate-data.js-пен бірдей)
RATES = {'KZT': 1, 'RUR': 6.2, 'RUB': 6.2, 'USD': 510, 'EUR': 590}   # tools/fetch-hh.js-пен бірдей
EXP = {'noExperience': 0, 'between1And3': 1, 'between3And6': 2, 'moreThan6': 3}


def load_base(path: Path) -> dict:
    """data/dataset.js-тен анықтамалықтарды оқу (вакансиялардың өзі керек емес)."""
    text = path.read_text(encoding='utf-8')
    body = text[text.index('=') + 1:].strip().rstrip(';')
    return json.loads(body)


def month_index(published: str | None) -> int:
    if not published or len(published) < 7:
        return -1
    try:
        y, m = int(published[:4]), int(published[5:7])
    except ValueError:
        return -1
    return (y - START_Y) * 12 + (m - START_M)


def salary_thousands(lo, hi, currency) -> float | None:
    vals = [x for x in (lo, hi) if isinstance(x, (int, float)) and x > 0]
    rate = RATES.get(currency or 'KZT')
    if not vals or not rate:
        return None
    return round(sum(vals) / len(vals) * rate / 1000)


def title_index(D: dict, query: str | None, title: str) -> int:
    """Мамандықты табу: алдымен іздеу сұрауы, болмаса лауазым мәтіні бойынша."""
    if query in D['titles']:
        return D['titles'].index(query)
    low = (title or '').lower()
    for i, (kk, ru) in enumerate(zip(D['titles'], D['titleQuery'])):
        if kk.lower() in low or (ru and ru.lower() in low):
            return i
    return -1


def build(D: dict, db: Path) -> tuple[dict, dict]:
    conn = sqlite3.connect(db)
    try:
        rows = conn.execute("""
            SELECT v.id, v.source, v.title, v.company, v.region, v.salary_from, v.salary_to, v.currency,
                   v.experience, v.published_at, v.query, v.url, GROUP_CONCAT(s.name, '|')
            FROM vacancies v
            LEFT JOIN vacancy_skills vs ON vs.vacancy_id = v.id
            LEFT JOIN skills s ON s.id = vs.skill_id
            GROUP BY v.id ORDER BY v.published_at
        """).fetchall()
    finally:
        conn.close()

    src_idx = {s['name']: i for i, s in enumerate(D['sources'])}
    companies, comp_idx = [], {}
    skipped = {'мамандық': 0, 'өңір': 0, 'күні': 0}
    items = []
    for (_id, source, title, company, region, s_from, s_to, cur, exp, published, query, url, skills) in rows:
        ti = title_index(D, query, title)
        reg = D['regions'].index(region) if region in D['regions'] else -1
        m = month_index(published)
        if ti < 0:
            skipped['мамандық'] += 1
            continue
        if reg < 0:
            skipped['өңір'] += 1
            continue
        if m < 0:
            skipped['күні'] += 1
            continue
        ks = sorted({D['skills'].index(n) for n in (skills or '').split('|') if n in D['skills']})
        name = company or '—'
        if name not in comp_idx:
            comp_idx[name] = len(companies)
            companies.append(name)
        items.append(dict(m=m, reg=reg, ti=ti, co=comp_idx[name], sal=salary_thousands(s_from, s_to, cur),
                          ks=ks, src=src_idx.get(source, 0), exp=EXP.get(exp, 1), url=url))

    # Жалақысы жоқ вакансиялар сол мамандықтың медианасымен толтырылады (соңғы өріс = 1)
    def median(a):
        a = sorted(a)
        return a[len(a) // 2] if a else 0
    by_title = {}
    for x in items:
        if x['sal'] is not None:
            by_title.setdefault(x['ti'], []).append(x['sal'])
    global_med = median([x['sal'] for x in items if x['sal'] is not None])
    v, imputed = [], 0
    for x in sorted(items, key=lambda x: x['m']):
        sal, flag = x['sal'], 0
        if sal is None:
            sal, flag = median(by_title.get(x['ti'], [])) or global_med, 1
            imputed += 1
        v.append([x['m'], x['reg'], D['titleSector'][x['ti']], x['ti'], x['co'], sal, x['ks'],
                  x['src'], x['exp'], x['url'], flag])

    today = date.today()
    cur_month = (today.year - START_Y) * 12 + today.month - START_M
    out = {k: D[k] for k in ('regions', 'sectors', 'skills', 'titles', 'titleSector', 'titleSkills',
                             'titleQuery', 'experience', 'sources', 'skillSectors') if k in D}
    out['meta'] = {
        'source': 'collector/ (hh.kz API, LinkedIn Kaggle CSV, Enbek.kz) — нақты вакансиялар',
        'generated': today.isoformat(),
        'start': {'y': START_Y, 'm': START_M},
        'months': max(cur_month + 1, (v[-1][0] + 1) if v else 1),
        'count': len(v), 'realUrls': True, 'salaryImputed': imputed,
    }
    out['companies'] = companies
    out['v'] = v
    return out, {'total': len(rows), 'exported': len(v), 'skipped': skipped, 'imputed': imputed}


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding='utf-8')
        except (AttributeError, ValueError):
            pass
    p = argparse.ArgumentParser(description='SQLite қоймасын сайттың MK_DATA форматына экспорттау')
    p.add_argument('--db', default=str(DB_PATH), help='SQLite базасы')
    p.add_argument('--base', default=str(PROJECT_ROOT / 'data' / 'dataset.js'), help='анықтамалықтар көзі')
    p.add_argument('--out', default=str(PROJECT_ROOT / 'data' / 'dataset-real.js'), help='нәтиже файлы')
    args = p.parse_args(argv)

    if not Path(args.db).exists():
        print(f'База табылмады: {args.db}. Алдымен run_all.py іске қосыңыз.')
        return 1
    D = load_base(Path(args.base))
    out, st = build(D, Path(args.db))
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text('// Автоматты жасалған файл: collector/export_site.py\nwindow.MK_DATA = '
                              + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';\n', encoding='utf-8')
    sk = ', '.join(f'{k}: {n}' for k, n in st['skipped'].items())
    print(f'Базада: {st["total"]} вакансия → сайтқа: {st["exported"]} (өткізілді — {sk}; жалақысы толтырылды: {st["imputed"]})')
    print(f'Файл: {args.out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
