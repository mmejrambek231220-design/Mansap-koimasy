# ===== Сервер, SQL Server және тест нәтижелерінің консоль көрінісі (4.6-сурет) =====
# Кіріс: experiments/logs/*.txt (нақты командалардың шығысы). Шығыс: experiments/fig/fig4_6_server_sql.png
import os, re
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

HERE = os.path.dirname(os.path.abspath(__file__))
read = lambda f: open(os.path.join(HERE, 'logs', f), encoding='utf-8').read().strip().splitlines()

lines = [('> cd server && npm start', 'cmd')] + [(l, 'out') for l in read('server.txt')] + [('', 'out')]
lines += [(l, 'cmd' if l.startswith('>') else 'out') for l in read('sql.txt')] + [('', 'out')]
lines += [('> npm test   (интеграциялық тесттер, порт 3100)', 'cmd')]
lines += [(re.sub(r' \([\d.]+ms\)$', '', l), 'ok') for l in read('integration.txt') if l.startswith('✔')]
lines += [(l, 'out') for l in read('integration.txt') if l.startswith('ℹ pass') or l.startswith('ℹ fail')]

col = {'cmd': '#f2a600', 'out': '#e6e6e6', 'ok': '#53c556'}
fig = plt.figure(figsize=(11, 0.205 * len(lines) + 0.5))
fig.patch.set_facecolor('#1e1e1e')
for i, (t, k) in enumerate(lines):
    fig.text(0.015, 1 - (i + 1) / (len(lines) + 1.5), t, color=col[k], family=['Consolas', 'Segoe UI Symbol', 'DejaVu Sans Mono'], fontsize=10.5, va='center')
fig.savefig(os.path.join(HERE, 'fig', 'fig4_6_server_sql.png'), dpi=170, facecolor=fig.get_facecolor())
print('ok', len(lines))
