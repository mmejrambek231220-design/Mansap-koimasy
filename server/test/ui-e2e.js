// ===== Функционалдық UI тесттері (браузерде, Chrome DevTools Protocol арқылы) =====
// Microsoft Edge headless режимде ашылады; әр бет жүктеліп, JavaScript қателері мен негізгі элементтер тексеріледі.
// Соңында тест жұмыс берушісі тіркеліп, сауалнама толтырылады және жеке кабинет скриншоты алынады.
// Іске қосу (сервер 3000 портта жұмыс істеп тұрғанда):  cd server && node test/ui-e2e.js
// Нәтиже: test/ui-report.json, ../experiments/fig/*.png скриншоттар
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { sql, getPool } = require('../db');

const BASE = process.env.BASE || 'http://localhost:3000';
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(__dirname, '..', '..', 'experiments', 'fig');
const PORT = 9333;
const PHONE = '+77000003' + String(Date.now()).slice(-3);
const PASS = 'Ui' + crypto.randomBytes(4).toString('hex') + '7';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Тексерілетін беттер: жол → беттегі міндетті элемент (CSS селектор) және күтілетін мәтін
const PAGES = [
  ['/index.html', 'header', 'Мансап'],
  ['/forecast.html', 'canvas', 'болжам'],
  ['/professions.html', 'main', 'Мамандық'],
  ['/profession.html?id=0', 'canvas', 'дағды'],
  ['/skills.html', 'main', 'Python'],
  ['/skill.html?id=6', 'canvas', 'Машиналық оқыту'],
  ['/vacancies.html', 'main', 'вакансия'],
  ['/vacancy.html?id=10', 'main', 'hh.kz'],
  ['/model.html', 'main', 'Holt'],
  ['/login.html', 'input', 'Кіру'],
  ['/account.html', 'main', 'кабинет'],
];

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-edge-'));
  const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`,
    '--window-size=1440,900', '--no-first-run', '--disable-extensions', 'about:blank']);
  let tabs;
  for (let i = 0; i < 50 && !tabs; i++) { await sleep(200); try { tabs = await (await fetch(`http://localhost:${PORT}/json`)).json(); } catch { /* әлі іске қосылмаған */ } }
  const ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));

  let id = 0;
  const wait = new Map(), errors = [];
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text + ' ' + (m.params.entry.url || ''));
  });
  const cdp = (method, params = {}) => new Promise(r => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => (await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const go = async url => { await cdp('Page.navigate', { url: BASE + url }); await sleep(2500); };
  const shot = async (name, clip) => {
    const r = await cdp('Page.captureScreenshot', { format: 'png', ...(clip && { clip: { ...clip, scale: 1 } }) });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.result.data, 'base64'));
  };

  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Log.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  const report = [];
  for (const [url, sel, text] of PAGES) {
    errors.length = 0;
    const t0 = Date.now();
    await go(url);
    const has = await ev(`!!document.querySelector(${JSON.stringify(sel)})`);
    const txt = await ev(`document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`);
    report.push({ url, element: has, text: txt, errors: [...errors], ms: Date.now() - t0 });
    console.log(`${has && txt && !errors.length ? '✔' : '✖'} ${url}  элемент=${has} мәтін=${txt} қателер=${errors.length}`, errors.slice(0, 2).join(' | '));
  }

  // Сценарий: жұмыс беруші тіркеліп, сауалнама жібереді, кабинетте нәтиже көрінеді (деректер SQL Server-ден)
  errors.length = 0;
  await go('/login.html');
  const reg = await ev(`fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: 'Айгерім Серікова', phone: '${PHONE}', password: '${PASS}', role: 'employer', orgName: 'Ақжол Софт ЖШС', sector: 0, region: 1 }) }).then(r => r.status)`);
  const sv = await ev(`fetch('/api/surveys/employer', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sector: 0, region: 1, size: 'medium', horizonYears: 2, hires: [{ title: 0, count: 6 }, { title: 2, count: 3 }],
      salaries: [{ title: 0, from: 450, to: 800 }],
      skills: [{ skill: 0, trend: 1 }, { skill: 1, trend: 1 }, { skill: 6, trend: 1, hardToFind: true }, { skill: 11, trend: 1, hardToFind: true }, { skill: 4, trend: -1 }, { skill: 19, trend: -1 }] }) }).then(r => r.status)`);
  await go('/account.html');
  await sleep(1500);
  const acc = await ev(`document.querySelector('#acTitle')?.innerText`);
  report.push({ url: 'сценарий: тіркелу → сауалнама → кабинет', register: reg, survey: sv, title: acc, errors: [...errors] });
  console.log(`${reg === 201 && sv === 201 && !errors.length ? '✔' : '✖'} сценарий: тіркелу=${reg} сауалнама=${sv} кабинет="${acc}"`);
  const h = await ev('Math.min(document.documentElement.scrollHeight, 2200)');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(800);
  await shot('fig4_7_account.png', { x: 0, y: 0, width: 1440, height: Math.min(h, 1500) });

  fs.writeFileSync(path.join(__dirname, 'ui-report.json'), JSON.stringify(report, null, 1));
  ws.close(); edge.kill();

  // Тест пайдаланушысын тазалау
  const db = await getPool();
  const u = (await db.request().input('p', sql.VarChar(20), PHONE).query('SELECT Id, OrganizationId FROM dbo.Users WHERE Phone = @p')).recordset[0];
  if (u) {
    await db.request().input('id', sql.Int, u.Id).query(`DELETE FROM dbo.Sessions WHERE UserId = @id;
      DELETE FROM dbo.EmployerSurveys WHERE UserId = @id; DELETE FROM dbo.Users WHERE Id = @id`);
    if (u.OrganizationId) await db.request().input('o', sql.Int, u.OrganizationId).query('DELETE FROM dbo.Organizations WHERE Id = @o');
  }
  await db.close();
  const bad = report.filter(r => r.errors.length || r.element === false || r.text === false);
  console.log(bad.length ? `\n✖ ${bad.length} тест сәтсіз` : `\n✔ барлық ${report.length} тест өтті`);
  process.exit(bad.length ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
