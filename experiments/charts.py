# ===== Эксперимент нәтижелерінің графиктері (курстық жұмыстың 4-бөлімі) =====
# Кіріс: experiments/results.json (node experiments/run.js)
# Шығыс: experiments/fig/*.png
import json, os
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

HERE = os.path.dirname(os.path.abspath(__file__))
R = json.load(open(os.path.join(HERE, 'results.json'), encoding='utf-8'))
OUT = os.path.join(HERE, 'fig')
os.makedirs(OUT, exist_ok=True)

# Палитра: категориялық реттегі түстер, мәтін — бейтарап сұр
C = ['#257de0', '#f47230', '#00b894', '#f2a600', '#6a4ce2', '#ec4647']
INK, INK2, GRID, AXIS = '#191919', '#666666', '#e7e7e7', '#c2c2c2'
plt.rcParams.update({
    'font.family': 'Times New Roman', 'font.size': 12, 'axes.edgecolor': AXIS, 'axes.labelcolor': INK2,
    'xtick.color': INK2, 'ytick.color': INK2, 'axes.grid': True, 'grid.color': GRID, 'grid.linewidth': 0.8,
    'axes.spines.top': False, 'axes.spines.right': False, 'legend.frameon': False, 'savefig.dpi': 200,
})

def save(fig, name):
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, name), facecolor='white')
    plt.close(fig)

H = list(range(1, R['setup']['hMax'] + 1))

# 4.1 — MAPE көкжиек бойынша (5 әдіс; толық кесте мәтінде)
fig, ax = plt.subplots(figsize=(8, 4.4))
show = [('damped', C[0]), ('hw', C[1]), ('drift', C[2]), ('arima110', C[3]), ('naive', C[4])]
for key, col in show:
    y = [R['byH'][key][str(h)]['mape'] for h in H]
    ax.plot(H, y, color=col, lw=2.2 if key == 'damped' else 1.6, marker='o', ms=5, label=R['names'][key])
ax.set_xlabel('Болжам көкжиегі h, тоқсан')
ax.set_ylabel('MAPE, %')
ax.set_xticks(H)
ax.set_ylim(0, None)
ax.legend(loc='upper left', fontsize=11)
save(fig, 'fig4_1_mape_horizon.png')

# 4.2 — 80% аралықтың нақты қамтуы көкжиек бойынша
fig, ax = plt.subplots(figsize=(8, 4.2))
cur = [R['coverage'][str(h)]['cover'] for h in H]
alt = [R['coverage'][str(h)]['alt']['cover'] for h in H]
ax.axhline(80, color=INK2, lw=1.2, ls='--')
ax.text(8.15, 80, 'номинал 80%', va='center', color=INK2, fontsize=11)
ax.plot(H, cur, color=C[0], lw=2.2, marker='o', ms=5, label='Сайттағы аралық, (12) формула')
ax.plot(H, alt, color=C[1], lw=1.8, marker='s', ms=5, label='Балама: дәл дисперсия, σ 2021 жылдан')
ax.set_xlabel('Болжам көкжиегі h, тоқсан')
ax.set_ylabel('Нақты мәннің аралыққа түсуі, %')
ax.set_xticks(H)
ax.set_ylim(60, 100)
ax.set_xlim(0.7, 9.2)
ax.legend(loc='lower left', fontsize=11)
save(fig, 'fig4_2_coverage_horizon.png')

# 4.3 — 47 дағды бойынша қамту (сайттағы аралық), сұрыпталған
ps = sorted(R['perSkillCover'], key=lambda x: x['cover'])
fig, ax = plt.subplots(figsize=(8, 9.2))
y = range(len(ps))
cols = [C[5] if p['cover'] < 70 else C[0] for p in ps]
ax.barh(list(y), [p['cover'] for p in ps], color=cols, height=0.7)
ax.axvline(80, color=INK2, lw=1.2, ls='--')
ax.set_yticks(list(y))
ax.set_yticklabels([p['skill'] for p in ps], fontsize=9.5)
ax.set_xlabel('80% аралықтың нақты қамтуы, % (h = 1…8, барлық бастаулар)')
ax.set_xlim(0, 100)
ax.grid(axis='y', visible=False)
ax.set_ylim(-0.8, len(ps) + 0.8)
ax.text(80, len(ps) + 0.1, ' номинал 80%', color=INK2, fontsize=10, va='bottom', ha='left')
save(fig, 'fig4_3_coverage_skills.png')

# 4.4 — сауалнама сальдосы s және модельдің 4 жылдық өсуі, ЕКӘ түзуі g = G·s
rows = R['ensemble']['rows']
G = R['ensemble']['G']['fitModel']
fig, ax = plt.subplots(figsize=(8, 4.6))
ax.scatter([r['s'] for r in rows], [100 * r['gM'] for r in rows], s=36, color=C[0], edgecolor='white', lw=1, zorder=3, label='дағды')
xs = [-0.6, 1.0]
ax.plot(xs, [100 * G * x for x in xs], color=C[1], lw=2, label=f'ЕКӘ: g = {G:.2f}·s'.replace('.', ','))
ax.plot(xs, [100 * 0.6 * x for x in xs], color=INK2, lw=1.2, ls='--', label='жұмыста: G = 0,6')
for r in rows:
    if r['skill'] in ('Машиналық оқыту', 'Docker / Kubernetes', 'Қағаз құжат айналымы', 'Python', 'Қолмен деректер енгізу'):
        off = {'Қолмен деректер енгізу': (6, 6), 'Қағаз құжат айналымы': (6, -12)}.get(r['skill'], (6, -4))
        ax.annotate(r['skill'], (r['s'], 100 * r['gM']), textcoords='offset points', xytext=off, fontsize=10, color=INK)
ax.set_xlabel('Сауалнама сальдосы s = (U − D) / n')
ax.set_ylabel('Модельдің 4 жылдық өсуі, %')
ax.axhline(0, color=AXIS, lw=1)
ax.axvline(0, color=AXIS, lw=1)
ax.legend(loc='upper left', fontsize=11)
save(fig, 'fig4_4_survey_calibration.png')

# 4.5 — сауалнама салмағы w(n) әртүрлі K кезінде
fig, ax = plt.subplots(figsize=(8, 4.2))
n = list(range(0, 81))
Kb = R['ensemble']['K']['K']
for (k, col, lab) in [(Kb, C[3], f'K = {Kb:.1f} (Бюльман, тек таңдама қатесі)'.replace('.', ',')),
                      (10, C[2], 'K = 10'), (20, C[0], 'K = 20 (жұмыста)'), (40, C[4], 'K = 40')]:
    w = [0 if v < 5 else 0.5 * v / (v + k) for v in n]
    ax.plot(n, w, color=col, lw=2.2 if k == 20 else 1.6, label=lab)
ax.axhline(0.5, color=INK2, lw=1.1, ls='--')
ax.text(81, 0.5, 'W_max', color=INK2, va='center', fontsize=11)
ax.set_xlabel('Сауалнамаға жауап бергендер саны n')
ax.set_ylabel('Сауалнама салмағы w')
ax.set_ylim(0, 0.55)
ax.set_xlim(0, 86)
ax.legend(loc='lower right', fontsize=11)
save(fig, 'fig4_5_weight.png')
print('ok', sorted(os.listdir(OUT)))
