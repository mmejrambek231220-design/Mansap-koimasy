// ===== Мансап Компасы — болжам әдістерін салыстыру эксперименттері =====
// Курстық жұмыстың 4-бөліміне арналған (ескертулер 2, 3, 4, 5).
//   1) Holt damped (js/model.js) моделін 8 басқа әдіспен салыстыру;
//   2) әртүрлі болжам көкжиектері (h = 1…8 тоқсан) бойынша «жылжымалы бастау» тексеруі;
//   3) 47 дағды бойынша 80% болжам аралығының нақты қамтуы (coverage) және ені;
//   4) ансамбль коэффициенттерін (G, K, W_MAX, N_MIN) деректерден бағалау және сезімталдық талдауы.
// Іске қосу:  node experiments/run.js        Нәтиже: experiments/results.json

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = { window: {}, Math, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/dataset.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/model.js'), 'utf8') + '\nthis.MKModel = MKModel;', ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/surveys.js'), 'utf8'), ctx);
const D = ctx.window.MK_DATA, MK = ctx.MKModel, SV = ctx.window.MK_SURVEYS;

// --- Тоқсандық сериялар (mk-core.js aggregate сияқты) ---
const NQ = Math.floor(D.meta.months / 3), K = D.skills.length;
const series = Array.from({ length: K }, () => new Array(NQ).fill(0));
for (const [m, , , , , , ks] of D.v) {
  const q = Math.floor(m / 3);
  if (q < NQ) for (const k of ks) series[k][q]++;
}

// --- Көмекші функциялар ---
const Z80 = 1.2816;
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, a.length - 1)); };
const back = z => Math.max(0, Math.expm1(z));
const r3 = x => Math.round(x * 1000) / 1000;

// Әр әдіс: f(y — log1p шкаласындағы оқыту сериясы, H) → log шкаласындағы H нүктелі болжам
const methods = {
  // 1. Қарапайым (naive): барлық болашақ = соңғы мән
  naive: (y, H) => Array(H).fill(y[y.length - 1]),
  // 2. Маусымдық қарапайым: 4 тоқсан бұрынғы мән қайталанады
  snaive: (y, H) => Array.from({ length: H }, (_, i) => y[y.length - 4 + (i % 4)]),
  // 3. Дрейфі бар кездейсоқ серуен: соңғы мән + орташа өсім · h
  drift: (y, H) => { const d = (y[y.length - 1] - y[0]) / (y.length - 1); return Array.from({ length: H }, (_, i) => y[y.length - 1] + d * (i + 1)); },
  // 4. Сызықтық регрессия (log шкаласында, ЕКӘ): z = a + b·t
  linreg: (y, H) => {
    const n = y.length, t = y.map((_, i) => i), tm = mean(t), ym = mean(y);
    const b = t.reduce((s, x, i) => s + (x - tm) * (y[i] - ym), 0) / t.reduce((s, x) => s + (x - tm) ** 2, 0);
    const a = ym - b * tm;
    return Array.from({ length: H }, (_, i) => a + b * (n + i));
  },
  // 5. ARIMA(1,1,0) тұрақтысымен: Δz_t = c + a·Δz_{t−1} + ε (шартты ЕКӘ)
  arima110: (y, H) => {
    const d = y.slice(1).map((v, i) => v - y[i]);
    const x = d.slice(0, -1), z = d.slice(1), xm = mean(x), zm = mean(z);
    let a = x.reduce((s, v, i) => s + (v - xm) * (z[i] - zm), 0) / (x.reduce((s, v) => s + (v - xm) ** 2, 0) || 1);
    a = Math.max(-0.95, Math.min(0.95, a));
    const c = zm - a * xm;
    const out = []; let last = y[y.length - 1], dl = d[d.length - 1];
    for (let i = 0; i < H; i++) { dl = c + a * dl; last += dl; out.push(last); }
    return out;
  },
  // 6. Қарапайым экспоненциалды тегістеу (SES), α торлы іздеумен (бір қадамдық SSE)
  ses: (y, H) => {
    let best = null;
    for (let a = 0.05; a < 1; a += 0.05) {
      let l = y[0], sse = 0;
      for (let t = 1; t < y.length; t++) { const e = y[t] - l; sse += e * e; l += a * e; }
      if (!best || sse < best.sse) best = { sse, l };
    }
    return Array(H).fill(best.l);
  },
  // 7. Холттың сызықтық трендті моделі (φ = 1), шығын js/model.js-тегідей
  holt: (y, H) => holtGrid(y, H, [1]),
  // 8. Холт–Уинтерс (аддитивті маусымдық, сөндірілген тренд, m = 4)
  hw: (y, H) => hwFit(y, H),
  // 9. Holt damped — жұмыста қолданылған модель (js/model.js, өзгеріссіз)
  damped: null,
};

// Холт моделінің торлы іздеуі (тек φ жиыны өзгереді) — model.js-тегі run() логикасы
function holtGrid(y, H, PHIS) {
  const AL = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9], BE = [0.02, 0.05, 0.1, 0.2, 0.3];
  let best = null;
  for (const a of AL) for (const b of BE) for (const p of PHIS) {
    let l = y[0], tr = (y[Math.min(3, y.length - 1)] - y[0]) / Math.min(3, y.length - 1) || 0, sse = 0, sse4 = 0;
    const d4 = p + p * p + p ** 3 + p ** 4;
    for (let t = 1; t < y.length; t++) {
      const f = l + p * tr, e = y[t] - f; sse += e * e;
      const nl = a * y[t] + (1 - a) * f; tr = b * (nl - l) + (1 - b) * p * tr; l = nl;
      if (t + 4 < y.length) { const e4 = y[t + 4] - (l + d4 * tr); sse4 += e4 * e4; }
    }
    if (!best || sse + sse4 < best.loss) best = { loss: sse + sse4, l, tr, p };
  }
  const out = []; let damp = 0;
  for (let i = 1; i <= H; i++) { damp += best.p ** i; out.push(best.l + damp * best.tr); }
  return out;
}

// Холт–Уинтерс: деңгей, сөндірілген тренд, 4 тоқсандық маусымдық құраушы; α, β, γ торлы іздеу
function hwFit(y, H) {
  const m = 4, n = y.length;
  const l0 = mean(y.slice(0, m)), b0 = (mean(y.slice(m, 2 * m)) - l0) / m;
  const s0 = y.slice(0, m).map(v => v - l0);
  let best = null;
  for (const a of [0.1, 0.2, 0.3, 0.5, 0.7, 0.9]) for (const b of [0.02, 0.05, 0.1, 0.2]) for (const g of [0.05, 0.1, 0.2, 0.3]) for (const p of [0.9, 0.95, 0.98]) {
    let l = l0, tr = b0, s = [...s0], sse = 0;
    for (let t = m; t < n; t++) {
      const st = s[t % m], f = l + p * tr + st, e = y[t] - f; sse += e * e;
      const nl = a * (y[t] - st) + (1 - a) * (l + p * tr);
      tr = b * (nl - l) + (1 - b) * p * tr;
      s[t % m] = g * (y[t] - nl) + (1 - g) * st; l = nl;
    }
    if (!best || sse < best.sse) best = { sse, l, tr, s: [...s], p };
  }
  const out = []; let damp = 0;
  for (let i = 1; i <= H; i++) { damp += best.p ** i; out.push(best.l + damp * best.tr + best.s[(n + i - 1) % m]); }
  return out;
}

const NAMES = {
  naive: 'Қарапайым (naive)', snaive: 'Маусымдық қарапайым', drift: 'Дрейфі бар кездейсоқ серуен',
  linreg: 'Сызықтық регрессия (log)', arima110: 'ARIMA(1,1,0) тұрақтысымен', ses: 'Қарапайым экспоненциалды тегістеу (SES)',
  holt: 'Холттың сызықтық моделі (φ = 1)', hw: 'Холт–Уинтерс (маусымдық)', damped: 'Holt damped (жұмыстағы модель)',
};

// --- 1–3. Жылжымалы бастаумен тексеру (rolling origin) ---
// Оқыту кемінде 16 тоқсан (2020 Q1 – 2023 Q4), әр бастаудан 8 тоқсан алға болжам.
const HMAX = 8, MIN_TRAIN = 16;
const keys = Object.keys(methods);
const err = {};             // err[method][h] = [{k, ape, se, sape}]
keys.forEach(mk => { err[mk] = Array.from({ length: HMAX + 1 }, () => []); });
const cover = Array.from({ length: HMAX + 1 }, () => []);   // damped: аралық қамтуы
const coverSkill = Array.from({ length: K }, () => ({ in: 0, n: 0, inShort: 0, nShort: 0, width: [] }));

for (let k = 0; k < K; k++) {
  const y = series[k].map(v => Math.log1p(v));
  for (let T = MIN_TRAIN; T < NQ; T++) {
    const train = y.slice(0, T), H = Math.min(HMAX, NQ - T);
    for (const mk of keys) {
      let fc;
      if (mk === 'damped') {
        const mdl = MK.fit(series[k].slice(0, T)), f = MK.forecast(mdl, H);
        fc = f.mean;
        f.mean.forEach((v, i) => {
          const a = series[k][T + i], inside = a >= f.lo[i] && a <= f.hi[i];
          cover[i + 1].push({ k, inside, w: (f.hi[i] - f.lo[i]) / Math.max(1, f.mean[i]), lo: f.lo[i], hi: f.hi[i], a });
          coverSkill[k].n++; coverSkill[k].in += inside;
          if (i < 4) { coverSkill[k].nShort++; coverSkill[k].inShort += inside; }
          coverSkill[k].width.push((f.hi[i] - f.lo[i]) / Math.max(1, f.mean[i]));
        });
      } else fc = methods[mk](train, H).map(back);
      fc.forEach((p, i) => {
        const a = series[k][T + i];
        err[mk][i + 1].push({ k, ape: Math.abs(p - a) / Math.max(a, 1), sape: 2 * Math.abs(p - a) / Math.max(1, a + p) });
      });
    }
  }
}

// Әр әдістің h көкжиегіндегі MAPE (%) және MASE үшін масштаб (маусымдық қарапайымның оқыту қатесі емес, тек MAPE/sMAPE)
const byH = {};
for (const mk of keys) {
  byH[mk] = {};
  for (let h = 1; h <= HMAX; h++) {
    const e = err[mk][h];
    byH[mk][h] = { mape: r3(100 * mean(e.map(x => x.ape))), smape: r3(100 * mean(e.map(x => x.sape))), n: e.length };
  }
}
// Жалпы (h = 1…4 орташа) және дағдылар бойынша жеңістер саны
const overall = {};
for (const mk of keys) {
  const all = [], perSkill = Array(K).fill(0).map(() => []);
  for (let h = 1; h <= 4; h++) err[mk][h].forEach(x => { all.push(x.ape); perSkill[x.k].push(x.ape); });
  overall[mk] = { mape: r3(100 * mean(all)), median: r3(100 * median(perSkill.map(mean))), perSkill: perSkill.map(a => mean(a)) };
}
const wins = {};
for (const mk of keys) wins[mk] = 0;
for (let k = 0; k < K; k++) {
  let bm = null;
  for (const mk of keys) if (!bm || overall[mk].perSkill[k] < overall[bm].perSkill[k]) bm = mk;
  wins[bm]++;
}
// Holt damped дағдылардың нешеуінде әр әдістен дәлірек
const beats = {};
for (const mk of keys) beats[mk] = overall.damped.perSkill.filter((v, k) => v < overall[mk].perSkill[k]).length;
// Diebold–Mariano тәрізді жұп айырмашылық тесті (дағдылар бойынша орташа APE айырмасы, t-статистика)
const dm = {};
for (const mk of keys) {
  if (mk === 'damped') continue;
  const d = overall[mk].perSkill.map((v, k) => v - overall.damped.perSkill[k]);
  dm[mk] = { meanDiff: r3(100 * mean(d)), t: r3(mean(d) / (sd(d) / Math.sqrt(K))) };
}

// --- Жұмыстағы бастапқы backtest (соңғы 4 тоқсан) барлық әдістер үшін ---
const lastBt = {};
for (const mk of keys) {
  const per = [];
  for (let k = 0; k < K; k++) {
    const T = NQ - 4, y = series[k].map(v => Math.log1p(v));
    const fc = mk === 'damped' ? MK.forecast(MK.fit(series[k].slice(0, T)), 4).mean : methods[mk](y.slice(0, T), 4).map(back);
    per.push(mean(fc.map((p, i) => Math.abs(p - series[k][T + i]) / Math.max(1, series[k][T + i]))));
  }
  lastBt[mk] = { mape: r3(100 * mean(per)), median: r3(100 * median(per)) };
}

// --- Жылдық болжам қатесі: 4 тоқсан қосындысы (h = 1…4 және h = 5…8) ---
const annual = {};
for (const mk of keys) {
  const e1 = [], e2 = [];
  for (let k = 0; k < K; k++) {
    const y = series[k].map(v => Math.log1p(v));
    for (let T = MIN_TRAIN; T + 8 <= NQ; T++) {
      const fc = mk === 'damped' ? MK.forecast(MK.fit(series[k].slice(0, T)), 8).mean : methods[mk](y.slice(0, T), 8).map(back);
      const s = (a, i, j) => a.slice(i, j).reduce((x, v) => x + v, 0);
      const a1 = s(series[k], T, T + 4), a2 = s(series[k], T + 4, T + 8);
      e1.push(Math.abs(s(fc, 0, 4) - a1) / a1); e2.push(Math.abs(s(fc, 4, 8) - a2) / a2);
    }
  }
  annual[mk] = { year1: r3(100 * mean(e1)), year2: r3(100 * mean(e2)), n: e1.length };
}

// --- 4. Аралық сенімділігі (Holt damped) ---
const coverage = {};
for (let h = 1; h <= HMAX; h++) {
  const c = cover[h];
  // Винклер (интервал) бағасы: ені + шекарадан шыққанда айыппұл 2/α·қашықтық, нормаланған
  const wink = c.map(x => ((x.hi - x.lo) + (x.a < x.lo ? 10 * (x.lo - x.a) : 0) + (x.a > x.hi ? 10 * (x.a - x.hi) : 0)) / Math.max(1, x.a));
  coverage[h] = {
    cover: r3(100 * mean(c.map(x => x.inside ? 1 : 0))), width: r3(100 * mean(c.map(x => x.w))),
    below: r3(100 * mean(c.map(x => x.a < x.lo ? 1 : 0))), above: r3(100 * mean(c.map(x => x.a > x.hi ? 1 : 0))),
    winkler: r3(mean(wink)), n: c.length,
  };
}
// Эмпирикалық калибрлеу: аралықты c есе кеңейткенде 80% қамту үшін қажет c_h (лог шкаласында)
const calib = {};
for (let h = 1; h <= HMAX; h++) {
  // лог шкаласындағы стандартталған қате |z − ẑ| / (ẑ_hi − ẑ) · z80
  const u = cover[h].map(x => {
    const zm = Math.log1p((x.lo + x.hi) / 2), half = (Math.log1p(x.hi) - Math.log1p(x.lo)) / 2;
    const zc = (Math.log1p(x.hi) + Math.log1p(x.lo)) / 2;
    return Math.abs(Math.log1p(x.a) - zc) / Math.max(1e-9, half);
  }).sort((a, b) => a - b);
  calib[h] = r3(u[Math.floor(0.8 * (u.length - 1))]);
}
// Балама аралық: (1) σ алғашқы 4 тоқсансыз (модельдің «қызу» кезеңі және 2020 ж. COVID күйзелісі),
// (2) сөндірілген тренд үшін дәл дисперсия: v_h = σ²·[1 + Σ_{j=1}^{h−1} α²(1 + β·φ_j)²], φ_j = φ + … + φ^j.
function intervalAlt(s, H, burn = 4) {
  const m = MK.fit(s), y = s.map(v => Math.log1p(v)), { alpha: a, beta: b, phi: p } = m;
  let l = y[0], tr = (y[Math.min(3, y.length - 1)] - y[0]) / Math.min(3, y.length - 1) || 0, sse = 0, n = 0;
  for (let t = 1; t < y.length; t++) {
    const f = l + p * tr, e = y[t] - f;
    if (t > burn) { sse += e * e; n++; }
    const nl = a * y[t] + (1 - a) * f; tr = b * (nl - l) + (1 - b) * p * tr; l = nl;
  }
  const sig = Math.sqrt(sse / Math.max(1, n - 3)), lo = [], hi = [];
  let damp = 0, v = 1, pj = 0;
  for (let h = 1; h <= H; h++) {
    damp += p ** h;
    if (h > 1) { pj += p ** (h - 1); v += a * a * (1 + b * pj) ** 2; }
    const z = m.l + damp * m.tr, w = Z80 * sig * Math.sqrt(v);
    lo.push(back(z - w)); hi.push(back(z + w));
  }
  return { lo, hi };
}
const coverAlt = {};
for (let h = 1; h <= HMAX; h++) coverAlt[h] = { in: 0, n: 0, w: [] };
const coverSkillAlt = Array.from({ length: K }, () => ({ in: 0, n: 0 }));
for (let k = 0; k < K; k++) for (let T = MIN_TRAIN; T < NQ; T++) {
  const H = Math.min(HMAX, NQ - T), f = intervalAlt(series[k].slice(0, T), H), mm = MK.forecast(MK.fit(series[k].slice(0, T)), H).mean;
  for (let i = 0; i < H; i++) {
    const a = series[k][T + i], ins = a >= f.lo[i] && a <= f.hi[i];
    coverAlt[i + 1].n++; coverAlt[i + 1].in += ins; coverAlt[i + 1].w.push((f.hi[i] - f.lo[i]) / Math.max(1, mm[i]));
    coverSkillAlt[k].n++; coverSkillAlt[k].in += ins;
  }
}
for (let h = 1; h <= HMAX; h++) coverage[h].alt = { cover: r3(100 * coverAlt[h].in / coverAlt[h].n), width: r3(100 * mean(coverAlt[h].w)) };

const perSkillCover = coverSkill.map((c, k) => ({
  coverAlt: r3(100 * coverSkillAlt[k].in / coverSkillAlt[k].n), mape: r3(100 * overall.damped.perSkill[k]),
  best: keys.reduce((b, mk) => overall[mk].perSkill[k] < overall[b].perSkill[k] ? mk : b, 'damped'),
  skill: D.skills[k], cover: r3(100 * c.in / c.n), coverShort: r3(100 * c.inShort / c.nShort), width: r3(100 * mean(c.width)),
}));

// --- 5. Ансамбль коэффициенттері ---
// (а) G: сауалнама сальдосы s мен модельдің жылдық логарифмдік өсуі арасындағы ЕКӘ (нөлден өтетін түзу)
const ens = {};
{
  const rows = [];
  for (let k = 0; k < K; k++) {
    const [up = 0, same = 0, down = 0] = SV.votes[k] || [];
    const n = up + same + down; if (!n) continue;
    const s = (up - down) / n;
    // модельдің 4 жылдық өсуі (16 тоқсан): соңғы 4 тоқсан → болжам 13…16 тоқсандар
    const mdl = MK.fit(series[k]), f = MK.forecast(mdl, 16).mean;
    const base = series[k].slice(-4).reduce((x, v) => x + v, 0), tgt = f.slice(-4).reduce((x, v) => x + v, 0);
    // соңғы 3 жылдағы нақты орташа жылдық өсу
    const hist = Math.pow(base / series[k].slice(-16, -12).reduce((x, v) => x + v, 0), 1 / 3) - 1;
    const varW = (up + down) / n - s * s;              // бір дауыстың дисперсиясы (дағды ішінде)
    rows.push({ k, skill: D.skills[k], n, s, gM: tgt / base - 1, hist, varW });
  }
  const G4 = rows.reduce((a, r) => a + r.s * r.gM, 0) / rows.reduce((a, r) => a + r.s * r.s, 0);
  const G4h = rows.reduce((a, r) => a + r.s * (Math.pow(1 + r.hist, 4) - 1), 0) / rows.reduce((a, r) => a + r.s * r.s, 0);
  const corr = (xs, ys) => { const xm = mean(xs), ym = mean(ys); return xs.reduce((a, x, i) => a + (x - xm) * (ys[i] - ym), 0) / Math.sqrt(xs.reduce((a, x) => a + (x - xm) ** 2, 0) * ys.reduce((a, y) => a + (y - ym) ** 2, 0)); };
  // (ә) K: Бюльман сенімділік теориясы — K = E[σ²_ішкі] / Var(шынайы сальдо)
  const sig2 = mean(rows.map(r => r.varW));
  const tau2 = Math.max(1e-6, sd(rows.map(r => r.s)) ** 2 - mean(rows.map(r => r.varW / r.n)));
  const Kb = sig2 / tau2;
  // (б) N_MIN: n дауыстағы сальдоның стандартты қатесі және 80% аралығының жарты ені
  const seTable = [1, 3, 5, 10, 20, 40].map(n => ({ n, se: r3(Math.sqrt(sig2 / n)), half80: r3(Z80 * Math.sqrt(sig2 / n)) }));
  // (в) W_MAX: Бейтс–Грейнджер оңтайлы салмағы w* = σ²_M / (σ²_M + σ²_S)
  //     σ_M — модельдің 4 жылдық өсуінің стандартты қатесі (аралық енінен), σ_S — сауалнама өсуінің қатесі (G·SE(s))
  const sM = [], sS = [];
  for (const r of rows) {
    const mdl = MK.fit(series[r.k]), f = MK.forecast(mdl, 16);
    const lo = f.lo.slice(-4).reduce((x, v) => x + v, 0), hi = f.hi.slice(-4).reduce((x, v) => x + v, 0);
    const base = series[r.k].slice(-4).reduce((x, v) => x + v, 0);
    sM.push((hi - lo) / base / (2 * Z80));
    sS.push(0.6 * Math.sqrt(r.varW / r.n) + 0.6 * 0.25);   // таңдама қатесі + сарапшылардың жүйелі қатесі (≈ 0,25 сальдо)
  }
  const wStar = sM.map((m, i) => m * m / (m * m + sS[i] * sS[i]));
  // (г) Сезімталдық: K және W_MAX өзгергенде ансамбль өсуі (2030, топ-дағдылар)
  const H30 = 17;   // 2026 Q3 → 2030 Q4
  const sens = [];
  for (const [Kx, Wx] of [[10, 0.5], [20, 0.5], [40, 0.5], [20, 0.3], [20, 0.7], [Kb, 0.5]]) {
    const g = rows.map(r => {
      const f = MK.forecast(MK.fit(series[r.k]), H30).mean, base = series[r.k].slice(-4).reduce((x, v) => x + v, 0);
      const gM = f.slice(-4).reduce((x, v) => x + v, 0) / base - 1;
      const gS = Math.min(1.5, Math.max(-0.8, r.s * 0.6 * (H30 / 4) / 4));
      const w = r.n < 5 ? 0 : r.n / (r.n + Kx) * Wx;
      return { k: r.k, g: (1 - w) * gM + w * gS, gM, w };
    });
    const ml = g.find(x => D.skills[x.k] === 'Машиналық оқыту');
    const top = g => new Set([...g].sort((a, b) => b.g - a.g).slice(0, 10).map(x => x.k));
    const t0 = top(rows.map(r => ({ k: r.k, g: r.gM })));
    const same = [...top(g)].filter(k => t0.has(k)).length;
    sens.push({ top10same: same, K: r3(Kx), W: Wx, meanAbsShift: r3(100 * mean(g.map(x => Math.abs(x.g - x.gM)))), ml: r3(100 * ml.g), mlW: r3(ml.w) });
  }
  ens.G = { fitModel: r3(G4), fitHistory: r3(G4h), used: 0.6, corrModel: r3(corr(rows.map(r => r.s), rows.map(r => r.gM))), n: rows.length };
  ens.K = { sigma2Within: r3(sig2), tau2Between: r3(tau2), K: r3(Kb), used: 20 };
  ens.nmin = seTable;
  ens.wmax = { medianOpt: r3(median(wStar)), meanOpt: r3(mean(wStar)), p90: r3([...wStar].sort((a, b) => a - b)[Math.floor(0.9 * (wStar.length - 1))]), used: 0.5 };
  ens.sens = sens;
  ens.rows = rows.map(r => ({ skill: r.skill, n: r.n, s: r3(r.s), gM: r3(r.gM), hist: r3(r.hist) }));
}

const out = {
  generated: new Date().toISOString().slice(0, 10),
  setup: { skills: K, quarters: NQ, minTrain: MIN_TRAIN, hMax: HMAX, origins: NQ - MIN_TRAIN },
  names: NAMES, byH, overall: Object.fromEntries(keys.map(mk => [mk, { mape: overall[mk].mape, median: overall[mk].median }])),
  wins, beats, dm, lastBt, annual, coverage, calib, perSkillCover, ensemble: ens,
};
fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify(out, null, 1));

// --- Қысқаша есеп консольге ---
console.log('Әдіс'.padEnd(42), 'h1    h2    h4    h8    | 1–4 орт | соңғы4 | жыл1  жыл2 | жеңіс | damped дәлірек');
for (const mk of keys) {
  const b = byH[mk];
  console.log(NAMES[mk].padEnd(42), [1, 2, 4, 8].map(h => b[h].mape.toFixed(1).padStart(5)).join(' '), '|', overall[mk].mape.toFixed(1).padStart(6),
    '|', lastBt[mk].mape.toFixed(1).padStart(5), '|', annual[mk].year1.toFixed(1).padStart(5), annual[mk].year2.toFixed(1).padStart(5), '|', String(wins[mk]).padStart(4), '|', beats[mk]);
}
console.log('\nDM t-статистикасы (оң → damped дәлірек):', JSON.stringify(dm));
console.log('\nАралық (Holt damped):');
for (let h = 1; h <= HMAX; h++) console.log(' h=' + h, JSON.stringify(coverage[h]), 'calib c=', calib[h]);
const sc = perSkillCover.map(x => x.cover), sca = perSkillCover.map(x => x.coverAlt);
console.log("Балама: орта", mean(sca).toFixed(1), "мин", Math.min(...sca), "<60%:", perSkillCover.filter(x => x.coverAlt < 60).map(x => x.skill).join(", "));
console.log('Дағдылар бойынша қамту: орта', mean(sc).toFixed(1), 'мин', Math.min(...sc), 'макс', Math.max(...sc), '<60%:', perSkillCover.filter(x => x.cover < 60).map(x => x.skill).join(', '));
console.log('\nАнсамбль:', JSON.stringify({ G: ens.G, K: ens.K, wmax: ens.wmax, nmin: ens.nmin }, null, 0));
console.log('Сезімталдық:', JSON.stringify(ens.sens));
