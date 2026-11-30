const CFG = window.UNIWASTE_CONFIG || {};
const BASE = String(CFG.url || '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const READY = /^https?:\/\//.test(BASE) && CFG.key && !CFG.key.startsWith('PASTE_');
const SKEY = 'uniwaste_session';
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const TYPES = [['بلاستيك','🧴'],['ورق','📄'],['زجاج','🍾'],['معادن','🥫']];
const STATUS = {pending:'قيد المراجعة', approved:'مقبول', rejected:'مرفوض'};

let session = null, data = null, page = 'home', wasteType = 'بلاستيك', signupMode = false, busy = false;
try { session = JSON.parse(localStorage.getItem(SKEY)); } catch (e) {}

function saveSession(s) {
  session = s && {access_token: s.access_token, refresh_token: s.refresh_token,
    expires_at: Date.now() + (s.expires_in || 3600) * 1000};
  try { session ? localStorage.setItem(SKEY, JSON.stringify(session)) : localStorage.removeItem(SKEY); } catch (e) {}
}

function arError(b, status) {
  const m = b.msg || b.message || b.error_description || b.error || '';
  const code = b.error_code || b.code || '';
  if (/invalid login/i.test(m)) return 'البريد أو كلمة المرور غير صحيحة';
  if (/already registered|already exists/i.test(m)) return 'هذا البريد مسجل بالفعل';
  if (/not confirmed/i.test(m)) return 'فعّل بريدك أولاً من رسالة التأكيد';
  if (status === 429 || /rate limit/i.test(m + code)) return 'محاولات كثيرة، انتظر قليلاً ثم أعد المحاولة';
  if (/password/i.test(m)) return 'كلمة المرور ضعيفة، استخدم كلمة أطول';
  return m || 'حدث خطأ، حاول مرة أخرى';
}

async function call(path, body, token) {
  const headers = {apikey: CFG.key, 'Content-Type': 'application/json'};
  if (token) headers.Authorization = 'Bearer ' + token;
  let res;
  try { res = await fetch(BASE + path, {method: 'POST', headers, body: JSON.stringify(body || {})}); }
  catch (e) { throw new Error('تعذر الاتصال بالسيرفر، تأكد من الإنترنت'); }
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch (e) {}
  if (!res.ok) { const err = new Error(arError(json, res.status)); err.status = res.status; throw err; }
  return json;
}

async function rpc(name, args) {
  if (!session) throw new Error('سجل الدخول أولاً');
  if (Date.now() > session.expires_at - 60000) {
    try { saveSession(await call('/auth/v1/token?grant_type=refresh_token', {refresh_token: session.refresh_token})); }
    catch (e) { if (e.status === 400 || e.status === 401) logout(); throw e; }
  }
  try { return await call('/rest/v1/rpc/' + name, args, session.access_token); }
  catch (e) { if (e.status === 401) logout(); throw e; }
}

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(window.toastTimer); window.toastTimer = setTimeout(() => t.classList.add('hidden'), 3000);
}

function setMode(up) {
  signupMode = up;
  $('signupFields').classList.toggle('hidden', !up);
  $('fullName').required = up; $('studentId').required = up;
  $('tabIn').className = 'btn ' + (up ? 'btn-light' : 'btn-primary');
  $('tabUp').className = 'btn ' + (up ? 'btn-primary' : 'btn-light');
  $('authBtn').textContent = up ? 'إنشاء الحساب' : 'دخول';
  $('authError').textContent = '';
}

async function submitAuth(ev) {
  ev.preventDefault();
  if (!READY) return;
  const email = $('email').value.trim(), password = $('password').value;
  $('authBtn').disabled = true; $('authError').textContent = '';
  try {
    const r = signupMode
      ? await call('/auth/v1/signup', {email, password, data: {full_name: $('fullName').value.trim(), student_id: $('studentId').value.trim()}})
      : await call('/auth/v1/token?grant_type=password', {email, password});
    if (!r.access_token) { setMode(false); $('authError').textContent = 'تم التسجيل. افتح رسالة التأكيد في بريدك ثم سجل الدخول.'; return; }
    saveSession(r);
    $('password').value = '';
    await enter();
  } catch (e) { $('authError').textContent = e.message; }
  finally { $('authBtn').disabled = false; }
}

async function enter() {
  data = await rpc('get_dashboard');
  if (data.profile.role === 'admin') data.admin = await rpc('admin_overview');
  page = data.profile.role === 'admin' ? 'admin' : 'home';
  $('login').classList.add('hidden'); $('dashboard').classList.remove('hidden');
  render();
}

function logout() {
  if (session) call('/auth/v1/logout', {}, session.access_token).catch(() => {});
  saveSession(null); data = null;
  $('content').innerHTML = '';
  $('dashboard').classList.add('hidden'); $('login').classList.remove('hidden');
}

const STUDENT_PAGES = [['home','🏠','الرئيسية'],['add','♻️','إضافة فرز'],['rewards','🎁','المكافآت'],['challenges','🏆','التحديات'],['leaderboard','📊','الترتيب'],['statistics','📈','الإحصائيات'],['profile','👤','حسابي'],['bin','🤖','الحاوية الذكية']];
const ADMIN_PAGES = [['admin','📋','الطلبات'],['students','👥','الطلاب']];

const stat = (icon, value, label) => `<div class="card stat"><div class="icon">${icon}</div><div><div class="value">${esc(value)}</div><div class="muted">${label}</div></div></div>`;
const badge = s => `<span class="badge ${esc(s)}">${STATUS[s]}</span>`;
const table = (heads, rows, empty) => rows.length
  ? `<div class="card scroll"><table><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
  : `<div class="card muted">${empty}</div>`;
const day = d => new Date(d).toLocaleDateString('ar-EG');
const statsRow = () => `<div class="grid stats">${stat('⭐', data.points, 'رصيد النقاط')}${stat('♻️', data.operations, 'عمليات مقبولة')}${stat('⚖️', Number(data.weight).toFixed(1) + ' kg', 'إجمالي المخلفات')}${stat('🥇', '#' + data.rank, 'ترتيبك')}</div>`;

const VIEWS = {
  home: () => `<div class="hero"><div><div>مرحباً، ${esc(data.profile.full_name)} 👋</div><div>ساهم في جعل جامعتنا أكثر استدامة</div></div><div><div>رصيدك</div><div class="value">${data.points} نقطة</div></div></div>${statsRow()}
    <div class="section-title">آخر عملياتك</div>${table(['النوع','الوزن','التاريخ','الحالة'], data.history.map(o => `<tr><td>${esc(o.waste_type)}</td><td>${esc(o.weight)} كجم</td><td>${day(o.created_at)}</td><td>${badge(o.status)}</td></tr>`), 'لا توجد عمليات بعد. ابدأ من "إضافة فرز".')}`,
  add: () => `<div class="card"><h3>اختر نوع المخلفات</h3><div class="grid waste-grid">${TYPES.map(([n, i]) => `<button class="waste ${n === wasteType ? 'selected' : ''}" data-act="type" data-v="${n}"><div class="emoji">${i}</div><b>${n}</b></button>`).join('')}</div>
    <h3>الوزن (كجم)</h3><input id="wasteWeight" type="number" min="0.1" max="20" step="0.1" placeholder="من 0.1 إلى 20">
    <button class="btn btn-primary full" data-act="add">إرسال للمراجعة</button><p class="muted">تضاف النقاط بعد موافقة المشرف: 10 نقاط لكل كيلو. الحد 5 عمليات يومياً.</p></div>`,
  rewards: () => `<div class="card"><b>رصيدك</b><div class="value">${data.points} نقطة</div></div><div class="grid reward-grid" style="margin-top:16px">${data.rewards.map(r => `<div class="card reward"><div class="icon">🎁</div><div style="flex:1"><b>${esc(r.name)}</b><br>${r.cost} نقطة</div><button class="btn btn-outline" data-act="redeem" data-v="${r.id}" ${data.points < r.cost ? 'disabled' : ''}>استبدال</button></div>`).join('')}</div>
    <div class="section-title">طلباتك</div>${table(['المكافأة','النقاط','الحالة'], data.redemptions.map(r => `<tr><td>${esc(r.reward_name)}</td><td>${r.cost}</td><td>${badge(r.status)}</td></tr>`), 'لا توجد طلبات استبدال.')}`,
  challenges: () => `<div class="grid">${data.challenges.map(c => `<div class="card challenge"><h3>${esc(c.title)}</h3><div>${esc(c.description)}</div><div class="bar"><span style="width:${Math.min(100, c.progress / c.target * 100)}%"></span></div><b>${Number(c.progress)}/${c.target} • +${c.bonus} نقطة</b>
    <button class="btn btn-primary" data-act="claim" data-v="${esc(c.key)}" ${c.claimed || +c.progress < +c.target ? 'disabled' : ''}>${c.claimed ? 'تم استلام المكافأة' : 'استلام النقاط'}</button></div>`).join('')}</div>`,
  leaderboard: () => table(['الترتيب','الاسم','النقاط'], data.leaderboard.map((s, i) => `<tr class="${s.me ? 'me' : ''}"><td>${['🥇','🥈','🥉'][i] || ''} ${i + 1}</td><td>${esc(s.full_name)}</td><td>${s.points}</td></tr>`), 'لا يوجد طلاب بعد.'),
  statistics: () => { const max = Math.max(1, ...Object.values(data.by_type).map(Number));
    return `${statsRow()}<div class="card" style="margin-top:16px"><h3>توزيع مخلفاتك المقبولة</h3>${TYPES.map(([n]) => { const v = Number(data.by_type[n] || 0); return `<div class="hbar"><b>${n}</b><div class="bar"><span style="width:${v / max * 100}%"></span></div><span>${v.toFixed(1)} كجم</span></div>`; }).join('')}</div>`; },
  profile: () => `<div class="card profile-head"><div class="big-avatar">${esc(data.profile.full_name[0])}</div><div><h2 style="margin:0">${esc(data.profile.full_name)}</h2><p class="muted">${esc(data.profile.email)}<br>الرقم الجامعي: ${esc(data.profile.student_id)}</p></div></div><div style="margin-top:16px">${statsRow()}</div>
    <button class="btn btn-outline full" data-act="logout">تسجيل الخروج</button>`,
  bin: () => `<div class="card"><h3>الحاوية الذكية (محاكاة)</h3><p>القيم هنا تجريبية ولا تأتي من جهاز حقيقي. ربط ESP32 مرحلة لاحقة.</p><div class="grid hardware"><div class="card hw"><div class="hw-icon">⚖️</div><b>Load Cell + HX711</b><p id="binWeight">2.5 kg</p></div><div class="card hw"><div class="hw-icon">📏</div><b>Ultrasonic</b><p id="binLevel">35%</p></div><div class="card hw"><div class="hw-icon">👁️</div><b>PIR Sensor</b><p>تجريبي</p></div><div class="card hw"><div class="hw-icon">🔳</div><b>QR Code</b><p>BIN-001</p></div></div><button class="btn btn-primary full" data-act="sim">محاكاة قراءة</button></div>`,
  admin: () => { const a = data.admin; const btns = (k, id) => `<button class="btn btn-primary btn-sm" data-act="review" data-kind="${k}" data-v="${id}" data-ok="1">قبول</button><button class="btn btn-outline btn-sm" data-act="review" data-kind="${k}" data-v="${id}" data-ok="0">رفض</button>`;
    return `<div class="grid stats">${stat('👥', a.students_count, 'طالب مسجل')}${stat('♻️', a.approved_count, 'عملية مقبولة')}${stat('⚖️', Number(a.approved_weight).toFixed(1) + ' kg', 'وزن مقبول')}${stat('⏳', a.pending_operations.length, 'تنتظر المراجعة')}</div>
    <button class="btn btn-light full" data-act="refresh">تحديث</button>
    <div class="section-title">عمليات الفرز المعلقة</div>${table(['الطالب','الرقم الجامعي','النوع','الوزن','التاريخ','القرار'], a.pending_operations.map(o => `<tr><td>${esc(o.full_name)}</td><td>${esc(o.student_id)}</td><td>${esc(o.waste_type)}</td><td>${esc(o.weight)}</td><td>${day(o.created_at)}</td><td>${btns('operation', o.id)}</td></tr>`), 'لا توجد عمليات معلقة.')}
    <div class="section-title">طلبات الاستبدال</div>${table(['الطالب','الرقم الجامعي','المكافأة','النقاط','القرار'], a.pending_redemptions.map(r => `<tr><td>${esc(r.full_name)}</td><td>${esc(r.student_id)}</td><td>${esc(r.reward_name)}</td><td>${r.cost}</td><td>${btns('redemption', r.id)}</td></tr>`), 'لا توجد طلبات.')}`; },
  students: () => `<button class="btn btn-light" data-act="csv">تحميل قائمة الطلاب (CSV)</button><div style="margin-top:12px">${table(['الاسم','الرقم الجامعي','البريد','المكتسبة','الرصيد'], data.admin.students.map(s => `<tr><td>${esc(s.full_name)}</td><td>${esc(s.student_id)}</td><td>${esc(s.email)}</td><td>${s.earned}</td><td>${s.points}</td></tr>`), 'لم يسجل أي طالب بعد.')}</div>`
};

function render() {
  if (!data) return;
  const admin = data.profile.role === 'admin';
  const pages = admin ? ADMIN_PAGES : STUDENT_PAGES;
  const btn = ([k, i, t], br) => `<button data-act="page" data-v="${k}" class="${k === page ? 'active' : ''}">${i}${br ? '<br>' : ' '}${t}</button>`;
  const out = br => `<button data-act="logout">🚪${br ? '<br>' : ' '}خروج</button>`;
  $('sideNav').innerHTML = pages.map(p => btn(p)).join('') + out();
  $('mobileNav').innerHTML = pages.map(p => btn(p, true)).join('') + out(true);
  $('topTitle').textContent = pages.find(p => p[0] === page)[2];
  $('topName').textContent = data.profile.full_name;
  $('avatar').textContent = data.profile.full_name[0];
  $('content').innerHTML = VIEWS[page]();
}

async function reload() {
  const next = await rpc('get_dashboard');
  if (next.profile.role === 'admin') next.admin = await rpc('admin_overview');
  data = next; render();
}

function downloadCsv() {
  // منع تنفيذ المعادلات في Excel
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const rows = [['الاسم','الرقم الجامعي','البريد','النقاط المكتسبة','الرصيد'], ...data.admin.students.map(s => [s.full_name, s.student_id, s.email, s.earned, s.points])];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + rows.map(r => r.map(cell).join(',')).join('\n')], {type: 'text/csv'}));
  a.download = 'students.csv'; a.click();
}

async function onClick(ev) {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act, v = el.dataset.v;
  if (act === 'logout') return logout();
  if (act === 'type') { wasteType = v; document.querySelectorAll('.waste').forEach(x => x.classList.toggle('selected', x === el)); return; }
  if (act === 'sim') { $('binWeight').textContent = (1 + Math.random() * 4).toFixed(1) + ' kg'; $('binLevel').textContent = Math.round(20 + Math.random() * 70) + '%'; return; }
  if (act === 'csv') return downloadCsv();
  if (busy) return;
  busy = true; el.disabled = true;
  try {
    if (act === 'page') { page = v; render(); window.scrollTo(0, 0); await reload(); }
    if (act === 'refresh') await reload();
    if (act === 'add') {
      const w = parseFloat($('wasteWeight').value);
      if (!(w >= 0.1 && w <= 20)) throw new Error('أدخل وزناً بين 0.1 و 20 كجم');
      await rpc('add_operation', {p_type: wasteType, p_weight: w});
      page = 'home'; await reload(); toast('تم الإرسال، في انتظار موافقة المشرف');
    }
    if (act === 'redeem') { await rpc('redeem_reward', {p_reward: +v}); await reload(); toast('تم إرسال طلب الاستبدال'); }
    if (act === 'claim') { await rpc('claim_challenge', {p_key: v}); await reload(); toast('تمت إضافة النقاط'); }
    if (act === 'review') { await rpc('admin_review', {p_kind: el.dataset.kind, p_id: +v, p_approve: el.dataset.ok === '1'}); await reload(); toast('تم حفظ القرار'); }
  } catch (e) { toast(e.message); }
  finally { busy = false; if (act !== 'redeem' && act !== 'claim') el.disabled = false; }
}

$('tabIn').onclick = () => setMode(false);
$('tabUp').onclick = () => setMode(true);
$('authForm').onsubmit = submitAuth;
document.addEventListener('click', onClick);
if (!READY) { $('authError').textContent = 'الموقع لم يُربط بقاعدة البيانات بعد. عدّل ملف config.js'; $('authBtn').disabled = true; }
else if (session) enter().catch(e => { $('authError').textContent = e.message; });
