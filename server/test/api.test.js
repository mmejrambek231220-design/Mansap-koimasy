// ===== Интеграциялық тесттер: Express сервері + MS SQL Server =====
// Сервер жеке портта (3100) іске қосылады, HTTP сұраулар жіберіліп, нәтиже дерекқордан тікелей тексеріледі.
// Тест пайдаланушылары: +7700000xxxx нөмірлері; соңында олар және ұйымдары өшіріледі.
// Іске қосу:  cd server && npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { sql, getPool } = require('../db');

const PORT = 3100, BASE = `http://localhost:${PORT}`;
const tag = String(Date.now()).slice(-4);
const PHONE_EMP = `+7700000${tag}`.slice(0, 12), PHONE_EDU = `+7700001${tag}`.slice(0, 12), PHONE_STU = `+7700002${tag}`.slice(0, 12);
const PASS = 'Test' + crypto.randomBytes(4).toString('hex') + '1';
let srv, db;

// Cookie сақтайтын қарапайым клиент (браузер сияқты)
function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(BASE + url, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text() };
  };
}
const emp = client(), edu = client(), stu = client(), anon = client();
const q = async (text, inputs = {}) => {
  const r = db.request();
  for (const [k, [t, v]] of Object.entries(inputs)) r.input(k, t, v);
  return (await r.query(text)).recordset;
};

test.before(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT) } });
  await new Promise((ok, fail) => {
    const t = setTimeout(() => fail(new Error('сервер іске қосылмады')), 20000);
    srv.stdout.on('data', d => { if (String(d).includes('http://localhost')) { clearTimeout(t); ok(); } });
    srv.on('exit', c => fail(new Error('сервер тоқтады: ' + c)));
  });
  db = await getPool();
});

test.after(async () => {
  // Тест деректерін тазалау (ұйымдар өшкенде сауалнамалар каскадпен өшеді)
  const phones = [PHONE_EMP, PHONE_EDU, PHONE_STU];
  const ids = (await q(`SELECT Id, OrganizationId FROM dbo.Users WHERE Phone IN ('${phones.join("','")}')`));
  for (const u of ids) {
    await q('DELETE FROM dbo.Sessions WHERE UserId = @id', { id: [sql.Int, u.Id] });
    await q('DELETE FROM dbo.EmployerSurveys WHERE UserId = @id', { id: [sql.Int, u.Id] });
    await q('DELETE FROM dbo.EducationPrograms WHERE UserId = @id', { id: [sql.Int, u.Id] });
    await q('DELETE FROM dbo.Users WHERE Id = @id', { id: [sql.Int, u.Id] });
    if (u.OrganizationId) await q('DELETE FROM dbo.Organizations WHERE Id = @id', { id: [sql.Int, u.OrganizationId] });
  }
  await db.close();
  srv.kill();
});

test('ИТ-1. Сервер мен SQL Server байланысы: статистика API дерекқордан оқиды', async () => {
  const r = await anon('GET', '/api/surveys/stats');
  assert.equal(r.status, 200);
  const [row] = await q('SELECT COUNT(*) AS n FROM dbo.EmployerSurveys');
  assert.equal(r.body.employers, row.n);
  assert.ok(r.body.employers >= 150 && r.body.programs >= 69);
});

test('ИТ-2. Статикалық беттер сервер арқылы беріледі, server/ қалтасы жабық', async () => {
  for (const p of ['/', '/forecast.html', '/login.html', '/account.html', '/js/model.js']) assert.equal((await anon('GET', p)).status, 200, p);
  assert.equal((await anon('GET', '/server/db.js')).status, 404);
  assert.equal((await anon('GET', '/api/none')).status, 404);
});

test('ИТ-3. Телефонды тексеру: жаңа нөмір — exists = false, қате нөмір — 400', async () => {
  const r = await anon('POST', '/api/auth/phone/check', { phone: PHONE_EMP });
  assert.equal(r.status, 200); assert.equal(r.body.exists, false);
  assert.equal((await anon('POST', '/api/auth/phone/check', { phone: '123' })).status, 400);
});

test('ИТ-4. Тіркелу: жұмыс беруші → Users және Organizations кестелеріне жазылады, құпиясөз bcrypt', async () => {
  const r = await emp('POST', '/api/auth/register', { fullName: 'Тест Жұмыс беруші', phone: PHONE_EMP, password: PASS, role: 'employer', orgName: 'Тест ЖШС', sector: 0, region: 1 });
  assert.equal(r.status, 201);
  const [u] = await q('SELECT u.Role, u.PasswordHash, o.Name, o.Type, o.Sector FROM dbo.Users u JOIN dbo.Organizations o ON o.Id = u.OrganizationId WHERE u.Phone = @p', { p: [sql.VarChar(20), PHONE_EMP] });
  assert.equal(u.Role, 'employer'); assert.equal(u.Name, 'Тест ЖШС'); assert.equal(u.Type, 'employer'); assert.equal(u.Sector, 0);
  assert.match(u.PasswordHash, /^\$2[aby]\$10\$/);
  assert.notEqual(u.PasswordHash, PASS);
});

test('ИТ-5. Қайта тіркелу — 409, әлсіз құпиясөз — 400', async () => {
  assert.equal((await anon('POST', '/api/auth/register', { fullName: 'Қайталау', phone: PHONE_EMP, password: PASS, role: 'student' })).status, 409);
  assert.equal((await anon('POST', '/api/auth/register', { fullName: 'Әлсіз', phone: PHONE_STU, password: '12345678', role: 'student' })).status, 400);
});

test('ИТ-6. Сессия: /me cookie бойынша пайдаланушыны қайтарады, Sessions кестесінде жазба бар', async () => {
  const r = await emp('GET', '/api/auth/me');
  assert.equal(r.body.user.phone, PHONE_EMP);
  const [s] = await q('SELECT COUNT(*) AS n FROM dbo.Sessions s JOIN dbo.Users u ON u.Id = s.UserId WHERE u.Phone = @p', { p: [sql.VarChar(20), PHONE_EMP] });
  assert.ok(s.n >= 1);
});

let surveyId;
test('ИТ-7. Жұмыс беруші сауалнамасы: API → 4 кесте (Surveys, Ratings, Hires, Salary)', async () => {
  const r = await emp('POST', '/api/surveys/employer', {
    sector: 0, region: 1, size: 'medium', horizonYears: 2,
    hires: [{ title: 0, count: 5 }], salaries: [{ title: 0, from: 400, to: 700 }],
    skills: [{ skill: 0, trend: 1 }, { skill: 6, trend: 1, hardToFind: true }, { skill: 19, trend: -1 }],
  });
  assert.equal(r.status, 201);
  surveyId = r.body.id;
  const [c] = await q(`SELECT (SELECT COUNT(*) FROM dbo.EmployerSkillRatings WHERE SurveyId = @id) AS ratings,
    (SELECT COUNT(*) FROM dbo.EmployerHires WHERE SurveyId = @id) AS hires,
    (SELECT COUNT(*) FROM dbo.EmployerSalary WHERE SurveyId = @id) AS salary,
    (SELECT SUM(CAST(HardToFind AS INT)) FROM dbo.EmployerSkillRatings WHERE SurveyId = @id) AS hard`, { id: [sql.Int, surveyId] });
  assert.deepEqual({ ...c }, { ratings: 3, hires: 1, salary: 1, hard: 1 });
});

test('ИТ-8. Қате сауалнама (2 дағды, trend = 5) — 400, дерекқорға ештеңе жазылмайды', async () => {
  const before = (await q('SELECT COUNT(*) AS n FROM dbo.EmployerSurveys'))[0].n;
  const r = await emp('POST', '/api/surveys/employer', { sector: 0, region: 1, size: 'small', horizonYears: 1, skills: [{ skill: 0, trend: 5 }, { skill: 1, trend: 1 }] });
  assert.equal(r.status, 400);
  assert.equal((await q('SELECT COUNT(*) AS n FROM dbo.EmployerSurveys'))[0].n, before);
});

test('ИТ-9. Жиынтық: insights/employer жаңа дауысты SQL агрегатына қосады', async () => {
  const r = await emp('GET', '/api/insights/employer?sector=0');
  assert.equal(r.status, 200);
  const ml = r.body.skills.find(s => s.skill === 6);
  const [d] = await q(`SELECT SUM(CASE WHEN r.Trend = 1 THEN 1 ELSE 0 END) AS up FROM dbo.EmployerSkillRatings r
    JOIN dbo.EmployerSurveys s ON s.Id = r.SurveyId WHERE s.Sector = 0 AND r.SkillId = 6`);
  assert.equal(ml.up, d.up);
});

test('ИТ-10. Рөлдер: студент жұмыс беруші API-іне кіре алмайды (403), кірмеген адам — 401', async () => {
  assert.equal((await stu('POST', '/api/auth/register', { fullName: 'Тест Студент', phone: PHONE_STU, password: PASS, role: 'student' })).status, 201);
  assert.equal((await stu('POST', '/api/surveys/employer', {})).status, 403);
  assert.equal((await anon('GET', '/api/surveys/mine')).status, 401);
});

test('ИТ-11. Оқу орны: бағдарлама → EducationPrograms, ProgramGraduates, ProgramSkills; сәйкестік %', async () => {
  assert.equal((await edu('POST', '/api/auth/register', { fullName: 'Тест Университет', phone: PHONE_EDU, password: PASS, role: 'education', orgName: 'Тест университеті' })).status, 201);
  const r = await edu('POST', '/api/programs', { title: 0, name: 'Бағдарламалық инженерия', employmentRate: 80, graduates: { 2026: 40, 2027: 45 }, skills: [0, 1, 2], plannedSkills: [6] });
  assert.equal(r.status, 201);
  const [c] = await q(`SELECT (SELECT COUNT(*) FROM dbo.ProgramGraduates WHERE ProgramId = @id) AS g,
    (SELECT COUNT(*) FROM dbo.ProgramSkills WHERE ProgramId = @id AND Planned = 0) AS t,
    (SELECT COUNT(*) FROM dbo.ProgramSkills WHERE ProgramId = @id AND Planned = 1) AS p`, { id: [sql.Int, r.body.id] });
  assert.deepEqual({ ...c }, { g: 2, t: 3, p: 1 });
  const ins = await edu('GET', `/api/insights/program/${r.body.id}`);
  assert.equal(ins.status, 200);
  assert.ok(ins.body.fit >= 0 && ins.body.fit <= 100);
  // Басқа ұйымның бағдарламасы көрінбейді
  assert.equal((await edu('GET', '/api/insights/program/1')).status, 404);
});

test('ИТ-12. Кіру/шығу: қате құпиясөз — 401, дұрыс — 200; шыққанда сессия өшеді', async () => {
  const c = client();
  assert.equal((await c('POST', '/api/auth/login', { phone: PHONE_EMP, password: 'Wrong12345' })).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { phone: '8' + PHONE_EMP.slice(2), password: PASS })).status, 200);
  assert.equal((await c('GET', '/api/auth/me')).body.user.role, 'employer');
  assert.equal((await c('POST', '/api/auth/logout')).status, 200);
  assert.equal((await c('GET', '/api/auth/me')).body.user, null);
});

test('ИТ-13. Сауалнаманы өшіру: каскадпен бағынышты кестелер де тазаланады', async () => {
  assert.equal((await emp('DELETE', `/api/surveys/employer/${surveyId}`)).status, 200);
  const [c] = await q('SELECT (SELECT COUNT(*) FROM dbo.EmployerSkillRatings WHERE SurveyId = @id) + (SELECT COUNT(*) FROM dbo.EmployerHires WHERE SurveyId = @id) AS n', { id: [sql.Int, surveyId] });
  assert.equal(c.n, 0);
});
