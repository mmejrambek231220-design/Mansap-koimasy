// ===== Функционалдық (модульдік) тесттер: болжам моделі, ансамбль, деректер =====
// Іске қосу:  node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const load = (ctx, f, tail = '') => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8') + tail, ctx);
const ctx = vm.createContext({ window: {}, Math, console, localStorage: { getItem: () => null, setItem() {} } });
load(ctx, 'data/dataset.js');
load(ctx, 'data/surveys.js');
load(ctx, 'js/model.js', '\nthis.MKModel = MKModel;');
load(ctx, 'js/mk-ensemble.js', '\nthis.MKEnsemble = MKEnsemble;');
const { MKModel, MKEnsemble } = ctx;
const D = ctx.window.MK_DATA, S = ctx.window.MK_SURVEYS;

const NQ = Math.floor(D.meta.months / 3);
const seriesOf = k => {
  const s = new Array(NQ).fill(0);
  for (const [m, , , , , , ks] of D.v) if (Math.floor(m / 3) < NQ && ks.includes(k)) s[Math.floor(m / 3)]++;
  return s;
};

test('Деректер жиыны: 100 286 вакансия, 8 өңір, 8 сала, 34 мамандық, 47 дағды', () => {
  assert.equal(D.v.length, 100286);
  assert.equal(D.regions.length, 8);
  assert.equal(D.sectors.length, 8);
  assert.equal(D.titles.length, 34);
  assert.equal(D.skills.length, 47);
  assert.equal(NQ, 27);
});

test('Әр вакансия жазбасының индекстері анықтамалықтар шегінде', () => {
  for (const [m, r, s, t, , sal, ks] of D.v) {
    assert.ok(m >= 0 && m < D.meta.months && r < 8 && s < 8 && t < 34 && sal > 0);
    assert.ok(ks.length > 0 && ks.every(k => k >= 0 && k < 47));
  }
});

test('fit: тұрақты қатарда тренд ≈ 0, болжам деңгейді сақтайды', () => {
  const m = MKModel.fit(new Array(20).fill(100));
  assert.ok(Math.abs(m.tr) < 1e-9);
  const f = MKModel.forecast(m, 8);
  f.mean.forEach(v => assert.ok(Math.abs(v - 100) < 1e-6));
});

test('fit: экспоненциалды өсетін қатарда болжам өседі, бірақ сөндіріледі (φ ≤ 0,98)', () => {
  const y = Array.from({ length: 24 }, (_, t) => Math.round(100 * Math.exp(0.05 * t)));
  const m = MKModel.fit(y);
  assert.ok(m.tr > 0.03 && m.phi <= 0.98);
  const f = MKModel.forecast(m, 40).mean;
  assert.ok(f[0] > y[23]);
  // сөндірілген тренд: шексіз сызықтық экстраполяциядан аз
  assert.ok(f[39] < y[23] * Math.exp(0.05 * 40));
});

test('fit: параметрлер торда, σ > 0', () => {
  const m = MKModel.fit(seriesOf(D.skills.indexOf('Python')));
  assert.ok([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].includes(m.alpha));
  assert.ok([0.02, 0.05, 0.1, 0.2, 0.3].includes(m.beta));
  assert.ok([0.8, 0.85, 0.9, 0.95, 0.98].includes(m.phi));
  assert.ok(m.sigma > 0);
});

test('forecast: lo ≤ mean ≤ hi, теріс емес, аралық көкжиекпен кеңейеді', () => {
  const f = MKModel.forecast(MKModel.fit(seriesOf(D.skills.indexOf('Машиналық оқыту'))), 17);
  for (let i = 0; i < 17; i++) {
    assert.ok(f.lo[i] >= 0 && f.lo[i] <= f.mean[i] && f.mean[i] <= f.hi[i]);
    if (i) assert.ok(f.hi[i] - f.lo[i] >= f.hi[i - 1] - f.lo[i - 1]);
  }
});

test('Python: жұмыста келтірілген параметрлер мен 2030 болжамы қайталанады', () => {
  const y = seriesOf(D.skills.indexOf('Python'));
  const m = MKModel.fit(y);
  assert.deepEqual([m.alpha, m.beta, m.phi], [0.1, 0.02, 0.98]);
  const f = MKModel.forecast(m, 17).mean, base = y.slice(-4).reduce((a, b) => a + b);
  const g = f.slice(-4).reduce((a, b) => a + b) / base - 1;
  assert.equal(base, 3026);
  assert.ok(Math.abs(g - 0.722) < 0.002, `өсу ${g}`);
});

test('backtest: 47 дағды бойынша орташа MAPE ≈ 7,9%, қарапайым әдіс ≈ 11,3%', () => {
  let a = 0, b = 0, wins = 0;
  for (let k = 0; k < 47; k++) {
    const r = MKModel.backtest(seriesOf(k));
    a += r.mape; b += r.naiveMape; wins += r.mape < r.naiveMape;
  }
  assert.ok(Math.abs(100 * a / 47 - 7.9) < 0.1);
  assert.ok(Math.abs(100 * b / 47 - 11.3) < 0.1);
  assert.equal(wins, 37);
});

test('Ансамбль: n < 5 болса сауалнама салмағы 0, n → ∞ болса w → 0,5', () => {
  assert.equal(MKEnsemble.score([2, 1, 1, 0], 16).w, 0);
  assert.ok(Math.abs(MKEnsemble.score([3, 1, 1, 0], 16).w - 0.5 * 5 / 25) < 1e-12);
  assert.ok(MKEnsemble.score([10000, 0, 0, 0], 16).w > 0.499);
  // барлығы «өседі» → s = 1, 4 жылда gS = 0,6
  assert.ok(Math.abs(MKEnsemble.score([20, 0, 0, 0], 16).gS - 0.6) < 1e-12);
});

test('Ансамбль: Машиналық оқыту — модель +130%, ансамбль +111% (2030)', () => {
  const k = D.skills.indexOf('Машиналық оқыту'), y = seriesOf(k);
  const f = MKModel.forecast(MKModel.fit(y), 17);
  const base = y.slice(-4).reduce((a, b) => a + b), target = f.mean.slice(-4).reduce((a, b) => a + b);
  const r = { base, target, growth: target / base - 1, fc: f };
  MKEnsemble.blend(r, k, {}, 17);
  assert.ok(Math.abs(r.growthModel - 1.30) < 0.01);
  assert.equal(r.surveyN, 26);
  assert.ok(Math.abs(r.surveyW - 0.5 * 26 / 46) < 1e-9);
  assert.ok(Math.abs(r.growth - 1.11) < 0.01, `ансамбль ${r.growth}`);
});

test('Сауалнама агрегаттары: 47 дағды, дауыстар теріс емес', () => {
  assert.equal(S.votes.length, 47);
  S.votes.forEach(v => v.forEach(x => assert.ok(x >= 0)));
});
