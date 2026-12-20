import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth, setPersistence, browserSessionPersistence,
  signInWithEmailAndPassword, signOut, onAuthStateChanged,
  getIdToken, getIdTokenResult
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  getFirestore, collection, doc, getDoc, getDocs, getCountFromServer,
  query, where, orderBy, limit, startAt, endAt, updateDoc, addDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { firebaseConfig, supabaseConfig } from './firebase-config.js';

const root = document.getElementById('app');
const toastRoot = document.getElementById('toast-root');
const state = {
  auth: null, db: null, user: null, uid: null, email: null,
  page: 'overview', reportsStatus: 'pending', reports: [],
  verifications: [], blocks: [], users: [], audit: [],
  authChecked: false, activeUid: null, authCheckingUid: null, authError: ''
};

const navItems = [
  ['overview', '⌂', 'Genel Bakış'],
  ['verifications', '✧', 'Kimlik Doğrulama'],
  ['reports', '⚑', 'Şikâyetler'],
  ['blocks', '⊘', 'Engellemeler'],
  ['users', '♙', 'Kullanıcılar'],
  ['audit', '≋', 'İşlem Geçmişi'],
  ['compatibilityQuestions', '♡', 'Uyum Testi Soruları'],
];

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function safeImageUrl(value) {
  try { const u = new URL(String(value || '')); return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : ''; }
  catch { return ''; }
}
function dateText(value) {
  if (!value) return '—';
  const date = value?.toDate ? value.toDate() : (value instanceof Date ? value : new Date(value));
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('tr-TR', {dateStyle:'medium',timeStyle:'short'}).format(date);
}
function millis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  const d = value?.toDate ? value.toDate() : new Date(value);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}
function plainObject(value) {
  if (!value || typeof value !== 'object') return {};
  const out = {};
  for (const [k,v] of Object.entries(value)) {
    out[k] = v?.toDate ? v.toDate().toISOString() : v;
  }
  return out;
}
function toast(message, error = false) {
  const item = document.createElement('div');
  item.className = `toast${error ? ' error' : ''}`;
  item.textContent = message;
  toastRoot.appendChild(item);
  window.setTimeout(() => item.remove(), 4200);
}
function firebaseError(error) {
  const code = error?.code || '';
  const messages = {
    'auth/invalid-credential': 'E-posta veya şifre hatalı.',
    'auth/user-not-found': 'Bu e-posta ile bir hesap bulunamadı.',
    'auth/wrong-password': 'Şifre hatalı.',
    'auth/user-disabled': 'Bu yönetici hesabı devre dışı bırakılmış.',
    'auth/too-many-requests': 'Çok fazla deneme yapıldı. Biraz sonra tekrar dene.',
    'auth/invalid-api-key': 'Firebase Web API anahtarı hatalı. firebase-config.js dosyasını kontrol et.',
    'permission-denied': 'Firestore erişimi reddedildi. Admin kurallarını ve mevcut Rules ayarlarını kontrol et.',
    'failed-precondition': 'Firestore sorgusu için eksik bir indeks gerekiyor veya işlem önkoşulu sağlanmadı.',
    'unavailable': 'Firebase servisine şu anda ulaşılamıyor.'
  };
  return messages[code] || error?.message || 'Beklenmeyen bir hata oluştu.';
}
function loginHtml(errorMessage = '') {
  root.innerHTML = `
    <main class="login-shell">
      <section class="login-card">
        <div class="login-brand"><div class="brand-mark">V</div><div><div class="eyebrow">VYRA · OPERATIONS</div><div style="font:800 16px Manrope;margin-top:3px">Yönetim Merkezi</div></div></div>
        <h1>Tekrar hoş geldin.</h1>
        <p>Yalnızca Firebase üzerinde <b>admin: true</b> yetkisi bulunan hesaplar giriş yapabilir.</p>
        <div id="login-error" class="error-box" style="${errorMessage ? 'display:block' : ''}">${esc(errorMessage)}</div>
        <form id="login-form">
          <div class="field"><label for="email">Yönetici e-postası</label><input id="email" name="email" type="email" autocomplete="username" required placeholder="admin@vyra.app" /></div>
          <div class="field"><label for="password">Şifre</label><input id="password" name="password" type="password" autocomplete="current-password" required placeholder="••••••••••" /></div>
          <button class="btn btn-primary btn-block" id="login-submit" type="submit">Güvenli giriş yap <span>→</span></button>
        </form>
        <p class="hint" style="margin:18px 0 0">Giriş Firebase Authentication ile doğrulanır. Yönetici parolası kaynak dosyalara yazılmaz.</p>
      </section>
    </main>`;
  document.getElementById('login-form').addEventListener('submit', onLogin);
}

async function requireAdmin(user) {
  const tokenResult = await getIdTokenResult(user, true);
  if (tokenResult.claims?.admin !== true) {
    await signOut(state.auth);
    throw new Error('Bu hesapta admin: true yetkisi bulunamadı. Firebase custom claim değerini kontrol et.');
  }
  state.user = user;
  state.uid = user.uid;
  state.email = user.email || '';
  state.activeUid = user.uid;
  renderShell();
  await loadPage(state.page);
}

async function onLogin(event) {
  event.preventDefault();
  const button = document.getElementById('login-submit');
  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;
  button.disabled = true;
  button.textContent = 'Kontrol ediliyor…';
  try {
    await signInWithEmailAndPassword(state.auth, email, password);
    // onAuthStateChanged oturumu admin claim ile kontrol edip paneli açar.
  } catch (error) {
    await signOut(state.auth).catch(() => {});
    loginHtml(firebaseError(error));
  }
}

async function logout() {
  await signOut(state.auth).catch(() => {});
  state.user = null; state.uid = null; state.email = null; state.activeUid = null;
  loginHtml();
}

function renderShell() {
  root.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="side-brand"><div class="brand-mark">V</div><div><strong>VYRA</strong><small>ADMIN CONSOLE</small></div></div>
        <div class="nav-label">Yönetim</div>
        <nav class="nav-list" id="nav-list">${navItems.map(([id,icon,label]) => `<button class="nav-btn ${state.page===id?'active':''}" data-page="${id}"><span class="nav-icon">${icon}</span><span>${label}</span>${id==='reports'?'<span class="nav-count" id="nav-report-count" style="display:none"></span>':''}</button>`).join('')}</nav>
        <div class="sidebar-bottom">
          <div class="admin-chip"><div class="avatar-admin">A</div><div><strong>${esc(state.email || 'Yönetici')}</strong><small>Firebase admin</small></div></div>
          <button class="btn btn-ghost btn-small" id="logout-btn" style="width:100%">Oturumu kapat ↗</button>
        </div>
      </aside>
      <main class="main">
        <header class="topbar"><div><div class="page-kicker">VYRA · MODERATION & TRUST</div><h1 class="page-title" id="page-title">Genel Bakış</h1></div><div class="top-actions"><span class="status-pill"><span class="dot"></span> Yönetici oturumu</span><button class="btn btn-ghost btn-small" id="refresh-btn">↻ Yenile</button></div></header>
        <div id="page-content"><div class="empty">Veriler yükleniyor…</div></div>
      </main>
    </div>`;
  document.getElementById('nav-list').addEventListener('click', event => {
    const button = event.target.closest('[data-page]');
    if (button) loadPage(button.dataset.page);
  });
  document.getElementById('logout-btn').addEventListener('click', logout);
  document.getElementById('refresh-btn').addEventListener('click', () => loadPage(state.page));
}

function setActiveNav(page) {
  document.querySelectorAll('.nav-btn').forEach(button => button.classList.toggle('active', button.dataset.page === page));
  const titles = {overview:'Genel Bakış',verifications:'Kimlik Doğrulamaları',reports:'Şikâyet Yönetimi',blocks:'Engelleme Kayıtları',users:'Kullanıcı Yönetimi',audit:'Yönetici İşlem Geçmişi',compatibilityQuestions:'Uyum Testi Soruları'};
  const title = document.getElementById('page-title');
  if (title) title.textContent = titles[page] || 'Yönetim';
}

async function loadPage(page) {
  state.page = page;
  setActiveNav(page);
  const content = document.getElementById('page-content');
  if (!content) return;
  content.innerHTML = '<div class="empty">Veriler yükleniyor…</div>';
  try {
    if (page === 'overview') await renderOverview(content);
    else if (page === 'verifications') await renderVerifications(content);
    else if (page === 'reports') await renderReports(content);
    else if (page === 'blocks') await renderBlocks(content);
    else if (page === 'users') renderUsers(content);
    else if (page === 'audit') await renderAudit(content);
    else if (page === 'compatibilityQuestions') await renderCompatibilityQuestions(content);
  } catch (error) {
    content.innerHTML = `<section class="panel"><div class="empty"><div class="big">⚠</div>${esc(firebaseError(error))}<br><br><button class="btn btn-secondary btn-small" id="retry-page">Tekrar dene</button></div></section>`;
    document.getElementById('retry-page')?.addEventListener('click', () => loadPage(page));
  }
}

function statCard(label, value, icon, foot) {
  return `<div class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-number">${value}</div><div class="stat-foot">${foot}</div></div>`;
}

async function countQuery(ref) {
  const snap = await getCountFromServer(ref);
  return snap.data().count;
}

async function renderOverview(content) {
  const [pendingReports, activeBlocks, users, pendingVerifications] = await Promise.all([
    countQuery(query(collection(state.db, 'userReports'), where('status', '==', 'pending'))),
    countQuery(collection(state.db, 'blocks')),
    countQuery(collection(state.db, 'users')),
    countQuery(query(collection(state.db, 'verificationRequests'), where('status', '==', 'pending')))
  ]);
  const reportBadge = document.getElementById('nav-report-count');
  if (reportBadge) {
    reportBadge.style.display = pendingReports ? '' : 'none';
    reportBadge.textContent = pendingReports > 99 ? '99+' : String(pendingReports);
  }
  content.innerHTML = `
    <div class="grid-stats">
      ${statCard('Bekleyen doğrulama',pendingVerifications,'✧','Manuel selfie incelemesi')}
      ${statCard('Bekleyen şikâyet',pendingReports,'⚑','İnceleme bekleyen kayıt')}
      ${statCard('Engelleme kaydı',activeBlocks,'⊘','Kullanıcılar arası engeller')}
      ${statCard('Toplam kullanıcı',users,'♙','Vyra kullanıcı profilleri')}
    </div>
    <div class="content-grid">
      <section class="panel"><div class="panel-head"><div><h2>Güven ve topluluk merkezi</h2><p>Başvuruları ve güvenlik bildirimlerini tek yerden yönet.</p></div><span class="tag">LIVE DATA</span></div>
        <div class="list">
          <div class="list-row"><div class="stat-icon">✧</div><div class="row-main"><strong>Kimlik doğrulama</strong><small>Selfie ve profil fotoğrafını manuel karşılaştır; onayla veya gerekçeyle reddet.</small></div><button class="btn btn-secondary btn-small" data-goto="verifications">Aç →</button></div>
          <div class="list-row"><div class="stat-icon">⚑</div><div class="row-main"><strong>Şikâyetler</strong><small>Taciz, tehdit, sahte profil ve spam bildirimlerini incele.</small></div><button class="btn btn-secondary btn-small" data-goto="reports">Aç →</button></div>
          <div class="list-row"><div class="stat-icon">⊘</div><div class="row-main"><strong>Engellemeler</strong><small>Kim kimi engellemiş, kaynak ve zaman bilgileriyle takip et.</small></div><button class="btn btn-secondary btn-small" data-goto="blocks">Aç →</button></div>
        </div>
      </section>
      <section class="panel"><div class="panel-head"><div><h2>Güvenlik notları</h2><p>Yönetim paneli için önemli kurallar.</p></div></div>
        <div class="notice"><strong>Selfie verisi özeldir.</strong><br>Doğrulama fotoğrafları özel Supabase bucket'tan süreli imzalı bağlantıyla açılır. Fotoğrafı indirme veya paylaşma.</div>
        <div class="notice"><strong>Yönetici girişi.</strong><br>Panel Firebase Authentication ve admin: true custom claim kontrolü yapar.</div>
        <div class="notice"><strong>Firestore Rules şu anda açık.</strong><br>Veritabanında allow read, write: if true varsa herkes veriye erişebilir. Panelin giriş ekranı bunu engellemez. Kuralları ayrıca güvenli hale getirmeliyiz.</div>
        <div class="notice"><strong>Bu statik panelin sınırı.</strong><br>GitHub Pages sunucu çalıştırmaz. Firebase Authentication kullanıcılarını kapatma gibi Admin SDK işlemleri bu HTML panelde yapılmaz.</div>
      </section>
    </div>`;
  content.querySelectorAll('[data-goto]').forEach(btn => btn.addEventListener('click', () => loadPage(btn.dataset.goto)));
}

async function getVerificationAdmin(body) {
  if (!state.user) throw new Error('Yönetici oturumu bulunamadı.');
  const token = await getIdToken(state.user, true);
  const response = await fetch(`${supabaseConfig.url}/functions/v1/verification-admin`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': supabaseConfig.publishableKey,
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify(body)
  });
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = {error: raw.slice(0, 400)}; }
  if (!response.ok || data?.error) {
    throw new Error(data?.error || data?.message || `Doğrulama servisi HTTP ${response.status}`);
  }
  return data;
}


async function getVipAdmin(body) {
  if (!state.user) throw new Error('Yönetici oturumu bulunamadı.');
  const token = await getIdToken(state.user, true);
  const response = await fetch(
    `${supabaseConfig.url}/functions/v1/vyra-admin-users`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseConfig.publishableKey,
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(body)
    }
  );
  const raw = await response.text();
  let data = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = {error: raw.slice(0, 400)};
  }
  if (!response.ok || data?.error) {
    throw new Error(
      data?.error || data?.message || `VIP servisi HTTP ${response.status}`
    );
  }
  return data;
}


async function writeAudit(action, details = {}) {
  try {
    await addDoc(collection(state.db, 'adminAuditLogs'), {
      adminUid: state.uid,
      adminEmail: state.email || '',
      action,
      details,
      createdAt: serverTimestamp()
    });
  } catch (error) {
    console.error('Audit log yazılamadı:', error);
    toast('İşlem tamamlandı ancak audit kaydı yazılamadı. Firestore Rules kontrol edilmeli.', true);
  }
}

function photo(url, label) {
  const src = safeImageUrl(url);
  return `<div class="photo-box"><label>${esc(label)}</label>${src ? `<a href="${esc(src)}" target="_blank" rel="noopener noreferrer"><img src="${esc(src)}" loading="lazy" referrerpolicy="no-referrer" alt="${esc(label)}" /></a>` : '<div class="empty" style="height:200px;border:1px dashed var(--line);border-radius:12px;padding:70px 8px">Görsel yok</div>'}</div>`;
}

async function renderVerifications(content) {
  const data = await getVerificationAdmin({action:'list_pending'});
  state.verifications = Array.isArray(data.requests) ? data.requests : [];
  content.innerHTML = `<div class="section-head"><div><h2>Kimlik doğrulama başvuruları</h2><p>Selfie'leri profil fotoğraflarıyla manuel olarak karşılaştır.</p></div><span class="tag">${state.verifications.length} bekleyen</span></div>
    <div class="notice"><strong>Gizlilik:</strong> Selfie görselleri özel depodan imzalı URL ile gösterilir. Yalnızca doğrulama amacıyla görüntüle; indirme veya paylaşma.</div>
    ${state.verifications.length ? `<div class="verification-grid">${state.verifications.map((request,index) => {
      const p = request.profile || {}; const name = p.name || 'İsimsiz kullanıcı';
      const photos = Array.isArray(p.photoUrls) ? p.photoUrls : (Array.isArray(p.photos) ? p.photos : []);
      const profileImage = photos.find(x => safeImageUrl(x)) || p.photoUrl || '';
      return `<article class="verify-card"><div class="verify-user"><div class="avatar">${safeImageUrl(profileImage)?`<img src="${esc(safeImageUrl(profileImage))}" alt=""/>`:esc(name.slice(0,1).toUpperCase())}</div><div><strong>${esc(name)}${p.age ? `, ${esc(p.age)}` : ''}</strong><small>${esc(p.city || 'Şehir yok')} · ${esc(request.uid || '')}</small></div><span class="status status-pending">Bekliyor</span></div><div class="photo-pair">${photo(profileImage,'Profil fotoğrafı')}${photo(request.selfieSignedUrl,'Doğrulama selfiesi')}</div><div class="uid">Başvuru: ${dateText(request.submittedAt || request.createdAt)}</div><div class="verify-actions"><button class="btn btn-danger btn-small" data-review="rejected" data-index="${index}">Reddet</button><button class="btn btn-primary btn-small" data-review="approved" data-index="${index}">Onayla ✓</button></div></article>`;
    }).join('')}</div>` : '<section class="panel"><div class="empty"><div class="big">✧</div>Bekleyen doğrulama başvurusu yok.</div></section>'}`;
  content.querySelectorAll('[data-review]').forEach(button => button.addEventListener('click', async () => {
    const request = state.verifications[Number(button.dataset.index)];
    const decision = button.dataset.review;
    let reviewNote = '';
    if (decision === 'rejected') {
      reviewNote = prompt('Kullanıcıya gösterilecek ret açıklaması:', 'Selfie net değil veya profil fotoğrafınla eşleşme doğrulanamadı. Lütfen daha net bir selfie gönder.') ?? '';
      if (!reviewNote.trim()) return;
    } else if (!confirm(`${request.profile?.name || 'Bu kullanıcının'} profilini doğrulamak istediğine emin misin?`)) return;
    button.disabled = true;
    try {
      await getVerificationAdmin({action:'review', uid:String(request.uid || ''), decision, reviewNote});
      await writeAudit(`verification_${decision}`, {uid:request.uid, reviewNote});
      toast(decision==='approved'?'Profil doğrulandı.':'Başvuru reddedildi.');
      await renderVerifications(content);
    } catch (error) { toast(error.message || firebaseError(error),true); button.disabled = false; }
  }));
}

function statusPill(status) {
  const labels = {pending:'Bekliyor',resolved:'Çözüldü',dismissed:'İşlem yok',approved:'Onaylandı',rejected:'Reddedildi'};
  const cls = ['pending','resolved','dismissed','approved','rejected'].includes(status) ? status : 'unknown';
  return `<span class="status status-${cls}">${esc(labels[status] || status || '—')}</span>`;
}

function adminRestrictionIsActive(user) {
  if (user?.adminBlocked !== true) return false;
  if (!user.adminBlockedUntil) return true;
  const expiry = millis(user.adminBlockedUntil);
  // Treat an unparseable expiry conservatively as permanent until reviewed.
  return expiry === 0 || expiry > Date.now();
}

async function loadProfile(uid) {
  if (!uid) return null;
  const snap = await getDoc(doc(state.db, 'users', uid));
  return snap.exists() ? {uid:snap.id, ...snap.data()} : null;
}

async function profilesFor(uids) {
  const unique = [...new Set(uids.filter(Boolean))];
  const pairs = await Promise.all(unique.map(async uid => [uid, await loadProfile(uid).catch(() => null)]));
  return Object.fromEntries(pairs);
}

async function renderReports(content) {
  const snap = await getDocs(query(collection(state.db, 'userReports'), limit(300)));
  let rows = snap.docs.map(d => ({id:d.id,...d.data()}));
  if (state.reportsStatus !== 'all') rows = rows.filter(r => (r.status || 'pending') === state.reportsStatus);
  rows.sort((a,b) => millis(b.createdAt)-millis(a.createdAt));
  const profileMap = await profilesFor(rows.flatMap(r => [r.reporterId,r.reportedUserId]));
  state.reports = rows.map(r => ({...r, reporter:profileMap[r.reporterId] || null, reported:profileMap[r.reportedUserId] || null}));
  const pendingCount = state.reports.filter(r=>r.status==='pending').length;
  const contentRows = state.reports.length ? state.reports.map((r,i)=>`<tr><td><span class="primary-cell">${esc(r.reported?.name || r.reportedUserName || r.reportedUserId || 'Kullanıcı')}</span><span class="secondary-cell">${esc(r.reportedUserId || '')}</span></td><td><span class="primary-cell">${esc(r.reporter?.name || r.reporterId || '—')}</span><span class="secondary-cell">${esc(r.reporterId || '')}</span></td><td><span class="primary-cell">${esc(r.category || 'Belirtilmedi')}</span><span class="secondary-cell">${esc(r.details || 'Açıklama eklenmemiş')}</span></td><td>${dateText(r.createdAt)}</td><td>${statusPill(r.status)}</td><td><div class="report-actions"><button class="btn btn-secondary btn-small" data-report-detail="${i}">Detay</button>${r.status==='pending'?`<button class="btn btn-primary btn-small" data-report-action="resolved" data-index="${i}">Çözüldü</button><button class="btn btn-ghost btn-small" data-report-action="dismissed" data-index="${i}">Kapat</button>`:''}</div></td></tr>`).join('') : '<tr><td colspan="6"><div class="empty">Bu filtrede şikâyet yok.</div></td></tr>';
  content.innerHTML = `<div class="section-head"><div><h2>Şikâyet kuyruğu</h2><p>Kullanıcı bildirimlerini incele ve kararını kaydet. ${pendingCount} bekleyen kayıt.</p></div><div class="toolbar"><select class="select-small" id="report-filter"><option value="pending" ${state.reportsStatus==='pending'?'selected':''}>Bekleyenler</option><option value="resolved" ${state.reportsStatus==='resolved'?'selected':''}>Çözülenler</option><option value="dismissed" ${state.reportsStatus==='dismissed'?'selected':''}>İşlem yapılmayanlar</option><option value="all" ${state.reportsStatus==='all'?'selected':''}>Tümü</option></select></div></div>
    <section class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>Şikâyet edilen</th><th>Bildiren</th><th>Neden / Açıklama</th><th>Tarih</th><th>Durum</th><th>İşlem</th></tr></thead><tbody>${contentRows}</tbody></table></div></section>`;
  document.getElementById('report-filter').addEventListener('change', e => {state.reportsStatus=e.target.value;renderReports(content).catch(err=>toast(firebaseError(err),true));});
  content.querySelectorAll('[data-report-detail]').forEach(btn=>btn.addEventListener('click',()=>{
    const r=state.reports[Number(btn.dataset.reportDetail)];
    alert(`Şikâyet edilen: ${r.reported?.name || r.reportedUserName || r.reportedUserId}\nUID: ${r.reportedUserId}\nBildiren: ${r.reporter?.name || r.reporterId}\nKategori: ${r.category}\nAçıklama: ${r.details || '—'}\nSohbet: ${r.chatRoomId || '—'}\nKaynak: ${r.source || '—'}\nDurum: ${r.status}\nYönetici notu: ${r.adminNote || '—'}`);
  }));
  content.querySelectorAll('[data-report-action]').forEach(btn=>btn.addEventListener('click',async()=>{
    const r=state.reports[Number(btn.dataset.index)]; const status=btn.dataset.reportAction;
    const note=prompt(status==='resolved'?'Yönetici inceleme notu (isteğe bağlı):':'Kapatma nedeni (isteğe bağlı):','');
    if(note===null)return;
    btn.disabled=true;
    try{
      await updateDoc(doc(state.db,'userReports',r.id),{
        status, adminNote:note.trim(),
        reviewedAt:serverTimestamp(), reviewedBy:state.uid
      });
      await writeAudit('report_status_changed',{reportId:r.id,status,adminNote:note.trim()});
      toast('Şikâyet durumu güncellendi.');
      await renderReports(content);
    }catch(error){toast(firebaseError(error),true);btn.disabled=false;}
  }));
}

async function renderBlocks(content) {
  const snap = await getDocs(query(collection(state.db, 'blocks'), limit(500)));
  const rows = snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>millis(b.createdAt)-millis(a.createdAt));
  const profileMap = await profilesFor(rows.flatMap(r=>[r.blockerId,r.blockedId]));
  state.blocks = rows.map(r=>({...r, blocker:profileMap[r.blockerId], blocked:profileMap[r.blockedId]}));
  content.innerHTML=`<div class="section-head"><div><h2>Engelleme kayıtları</h2><p>Kullanıcıların birbirini engelleme geçmişini takip et. Bu ekran engeli otomatik kaldırmaz.</p></div><span class="tag">${state.blocks.length} kayıt gösteriliyor</span></div>
    <section class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>Engelleyen</th><th>Engellenen</th><th>Tarih</th><th>Kaynak</th><th>Belge kimliği</th></tr></thead><tbody>${state.blocks.length?state.blocks.map(b=>`<tr><td><span class="primary-cell">${esc(b.blocker?.name||b.blockerId||'—')}</span><span class="secondary-cell">${esc(b.blockerId||'')}</span></td><td><span class="primary-cell">${esc(b.blocked?.name||b.blockedId||'—')}</span><span class="secondary-cell">${esc(b.blockedId||'')}</span></td><td>${dateText(b.createdAt)}</td><td><span class="tag">${esc(b.source||'—')}</span></td><td><span class="secondary-cell">${esc(b.id)}</span></td></tr>`).join(''):'<tr><td colspan="5"><div class="empty">Henüz engelleme kaydı bulunamadı.</div></td></tr>'}</tbody></table></div></section>`;
}

function closeUserProfileModal() {
  document.getElementById('user-profile-modal')?.remove();
}

async function openUserProfile(uid) {
  closeUserProfileModal();
  const overlay = document.createElement('div');
  overlay.id = 'user-profile-modal';
  overlay.className = 'profile-modal-backdrop';
  overlay.innerHTML = '<div class="profile-modal"><div class="empty">Profil ve yönetim geçmişi yükleniyor…</div></div>';
  document.body.appendChild(overlay);
  overlay.addEventListener('click', event => {
    if (event.target === overlay) closeUserProfileModal();
  });

  try {
    const user = await loadProfile(uid);
    if (!user) throw new Error('Kullanıcı profili bulunamadı.');

    const display = [user.firstName, user.lastName]
      .filter(value => typeof value === 'string' && value.trim())
      .join(' ')
      .trim() || user.name || 'İsimsiz kullanıcı';

    const mediaItems = Array.isArray(user.profileMedia) ? user.profileMedia : [];
    const mediaImages = mediaItems
      .filter(item => item && item.type !== 'video')
      .map(item => item.url);
    const videos = mediaItems.filter(item => item && item.type === 'video');
    const imageCandidates = [
      ...(Array.isArray(user.photoUrls) ? user.photoUrls : []),
      ...(Array.isArray(user.photos) ? user.photos : []),
      ...mediaImages,
      user.photoUrl
    ];
    const photos = [...new Set(imageCandidates.map(safeImageUrl).filter(Boolean))];

    // Each history query is isolated: a missing/denied history collection
    // must not prevent the core profile from opening.
    const readRows = async ref => {
      try {
        const snap = await getDocs(ref);
        return {rows: snap.docs.map(item => ({id:item.id, ...item.data()})), available:true};
      } catch (error) {
        console.warn('Kullanıcı geçmişi okunamadı:', error);
        return {rows:[], available:false};
      }
    };

    const [reportsReceivedResult, reportsFiledResult, blocksMadeResult,
      blocksReceivedResult, auditResult] = await Promise.all([
      readRows(query(
        collection(state.db, 'userReports'),
        where('reportedUserId', '==', uid),
        limit(100)
      )),
      readRows(query(
        collection(state.db, 'userReports'),
        where('reporterId', '==', uid),
        limit(100)
      )),
      readRows(query(
        collection(state.db, 'blocks'),
        where('blockerId', '==', uid),
        limit(100)
      )),
      readRows(query(
        collection(state.db, 'blocks'),
        where('blockedId', '==', uid),
        limit(100)
      )),
      readRows(query(
        collection(state.db, 'adminAuditLogs'),
        where('details.uid', '==', uid),
        limit(100)
      ))
    ]);

    const reportsReceived = reportsReceivedResult.rows
      .sort((a,b) => millis(b.createdAt)-millis(a.createdAt));
    const reportsFiled = reportsFiledResult.rows
      .sort((a,b) => millis(b.createdAt)-millis(a.createdAt));
    const blocksMade = blocksMadeResult.rows
      .sort((a,b) => millis(b.createdAt)-millis(a.createdAt));
    const blocksReceived = blocksReceivedResult.rows
      .sort((a,b) => millis(b.createdAt)-millis(a.createdAt));
    const auditRows = auditResult.rows
      .sort((a,b) => millis(b.createdAt)-millis(a.createdAt));

    const pendingReports = reportsReceived.filter(item =>
      (item.status || 'pending') === 'pending'
    ).length;
    const vipActive = user.isVip === true &&
      (!user.vipUntil || millis(user.vipUntil) > Date.now());
    const restrictionActive = adminRestrictionIsActive(user);
    const accessStatus = restrictionActive
      ? (user.adminBlockedUntil
          ? 'Geçici erişim kısıtlaması aktif'
          : 'Kalıcı erişim engeli aktif')
      : (user.adminBlocked === true
          ? 'Önceki kısıtlamanın süresi dolmuş'
          : 'Uygulama erişimi açık');
    const vipStatus = vipActive
      ? (user.vipUntil
          ? 'VIP · ' + dateText(user.vipUntil) + ' tarihine kadar'
          : 'VIP · Süresiz')
      : (user.isVip === true ? 'VIP süresi dolmuş' : 'Standart üyelik');
    const lastSeenMs = millis(user.lastSeen);
    const recentlyActive = lastSeenMs > 0 &&
      Date.now() >= lastSeenMs &&
      Date.now() - lastSeenMs <= 24 * 60 * 60 * 1000;
    const activityText = user.lastSeen
      ? (recentlyActive ? 'Son 24 saat içinde aktifti' : 'Son 24 saatten daha eski')
      : (user.isOnline === true ? 'Aktiflik işareti mevcut' : 'Aktivite bilgisi yok');
    const profileStatus = user.profileCompleted === true
      ? 'Profil tamamlandı'
      : 'Profil tamamlanmamış';
    const verifiedStatus = user.isVerified === true || user.verified === true
      ? 'Doğrulanmış'
      : 'Doğrulanmamış';

    const profileFields = [
      ['Yaş', 'age'],
      ['Şehir', 'city'],
      ['Cinsiyet', 'gender'],
      ['İlişki amacı', 'intent'],
      ['Bağlantıya açıklık', 'connectionOpenTo'],
      ['İlişki türleri', 'relationshipTypes'],
      ['Tercihler', 'datingPreferences'],
      ['Meslek', 'occupation'],
      ['Boy', 'height'],
      ['Medeni durum', 'maritalStatus'],
      ['Saç rengi', 'hairColor'],
      ['Göz rengi', 'eyeColor'],
      ['Ten rengi', 'skinColor'],
      ['Hobiler', 'hobbies'],
      ['Alkol kullanımı', 'alcoholUse'],
      ['Sigara kullanımı', 'smoking'],
      ['Çocuk durumu', 'childrenStatus']
    ];
    const details = profileFields
      .filter(([, key]) => user[key] !== undefined &&
        user[key] !== null && user[key] !== '')
      .map(([label, key]) => {
        const value = Array.isArray(user[key])
          ? user[key].join(', ')
          : (typeof user[key] === 'object'
              ? JSON.stringify(plainObject(user[key]))
              : String(user[key]));
        return '<div class="profile-detail-item"><span>' +
          esc(label) + '</span><strong>' + esc(value) +
          '</strong></div>';
      }).join('');

    const accountFields = [
      ['Kayıt tarihi', user.createdAt ? dateText(user.createdAt) : 'Kayıt tarihi yok'],
      ['Son görülme', user.lastSeen ? dateText(user.lastSeen) : 'Son görülme bilgisi yok'],
      ['Hesap aktivitesi', activityText],
      ['Profil durumu', profileStatus],
      ['E-posta doğrulaması', user.emailOtpVerified === true ? 'Doğrulandı' : 'Doğrulanmadı / bilinmiyor'],
      ['Fotoğraf sayısı', String(photos.length)],
      ['Video sayısı', String(videos.length)]
    ];
    if (user.vipPlan) accountFields.push(['VIP planı', String(user.vipPlan)]);
    if (user.vipGrantedAt) accountFields.push(['VIP veriliş tarihi', dateText(user.vipGrantedAt)]);
    if (user.vipGrantedBy) accountFields.push(['VIP veren yönetici UID', String(user.vipGrantedBy)]);
    if (user.adminBlockedAt) accountFields.push(['Son erişim kısıtlama tarihi', dateText(user.adminBlockedAt)]);
    if (user.adminBlockedUntil) accountFields.push(['Kısıtlama bitişi', dateText(user.adminBlockedUntil)]);
    if (user.adminBlockType) accountFields.push(['Kısıtlama türü', user.adminBlockType === 'temporary' ? 'Süreli' : 'Kalıcı']);
    if (user.adminBlockReason) accountFields.push(['Kısıtlama nedeni', String(user.adminBlockReason)]);
    if (user.adminBlockedBy) accountFields.push(['Engeli koyan yönetici UID', String(user.adminBlockedBy)]);

    const accountMarkup = accountFields.map(([label, value]) =>
      '<div class="profile-detail-item"><span>' + esc(label) +
      '</span><strong>' + esc(value) + '</strong></div>'
    ).join('');

    const metric = (label, value, note) =>
      '<div class="profile-history-metric"><span>' + esc(label) +
      '</span><strong>' + esc(String(value)) +
      '</strong><small>' + esc(note) + '</small></div>';

    const photoMarkup = photos.length
      ? '<div class="profile-modal-photos">' + photos.map((src, index) =>
          '<a href="' + esc(src) + '" target="_blank" rel="noopener noreferrer" ' +
          'aria-label="Profil fotoğrafı ' + (index + 1) + '">' +
          '<img src="' + esc(src) + '" loading="lazy" alt="Profil fotoğrafı ' +
          (index + 1) + '" /></a>'
        ).join('') + '</div>'
      : '<div class="hint">Profil fotoğrafı bulunamadı.</div>';

    const recentReportsMarkup = reportsReceived.length
      ? reportsReceived.slice(0, 8).map(report =>
          '<article class="profile-history-row"><div class="profile-history-row-top">' +
            '<strong>' + esc(report.category || 'Kategori belirtilmemiş') + '</strong>' +
            statusPill(report.status || 'pending') +
          '</div><p>' + esc(report.details || 'Açıklama eklenmemiş') +
          '</p><small>' + esc(dateText(report.createdAt)) +
          ' · Bildiren UID: ' + esc(report.reporterId || 'Bilinmiyor') +
          '</small></article>'
        ).join('')
      : '<div class="profile-history-empty">Bu kullanıcı hakkında kayıtlı şikâyet yok.</div>';

    const submittedReportsMarkup = reportsFiled.length
      ? reportsFiled.slice(0, 8).map(report =>
          '<article class="profile-history-row"><div class="profile-history-row-top">' +
            '<strong>' + esc(report.category || 'Kategori belirtilmemiş') + '</strong>' +
            statusPill(report.status || 'pending') +
          '</div><p>' + esc(report.details || 'Açıklama eklenmemiş') +
          '</p><small>' + esc(dateText(report.createdAt)) +
          ' · Bildirilen kullanıcı UID: ' + esc(report.reportedUserId || 'Bilinmiyor') +
          '</small></article>'
        ).join('')
      : '<div class="profile-history-empty">Bu kullanıcının yaptığı şikâyet kaydı yok.</div>';

    const blockEvents = [
      ...blocksMade.map(item => ({...item, direction:'made'})),
      ...blocksReceived.map(item => ({...item, direction:'received'}))
    ].sort((a,b) => millis(b.createdAt)-millis(a.createdAt));
    const blocksMarkup = blockEvents.length
      ? blockEvents.slice(0, 10).map(item => {
          const label = item.direction === 'made'
            ? 'Bu kullanıcı engelledi'
            : 'Bu kullanıcı engellendi';
          const otherUid = item.direction === 'made'
            ? item.blockedId
            : item.blockerId;
          return '<article class="profile-history-row"><div class="profile-history-row-top">' +
            '<strong>' + esc(label) + '</strong><span class="tag">' +
            esc(item.source || 'Kaynak belirtilmemiş') +
            '</span></div><small>Diğer kullanıcı UID: ' + esc(otherUid || 'Bilinmiyor') +
            ' · ' + esc(dateText(item.createdAt)) + '</small></article>';
        }).join('')
      : '<div class="profile-history-empty">Bu kullanıcı için engelleme kaydı yok.</div>';

    const actionLabels = {
      vip_granted:'VIP verildi',
      vip_revoked:'VIP kaldırıldı',
      user_warned:'Kullanıcıya uyarı gönderildi',
      user_suspended:'Süreli erişim kısıtlaması uygulandı',
      user_blocked:'Uygulama erişimi kalıcı olarak engellendi',
      user_unblocked:'Uygulama erişimi açıldı',
      verification_approved:'Profil doğrulandı',
      verification_rejected:'Doğrulama reddedildi'
    };
    const auditMarkup = auditRows.length
      ? auditRows.slice(0, 12).map(log => {
          const detailText = JSON.stringify(plainObject(log.details || {}));
          return '<article class="profile-history-row"><div class="profile-history-row-top">' +
            '<strong>' + esc(actionLabels[log.action] || log.action || 'Yönetici işlemi') +
            '</strong><span class="tag">' + esc(log.adminEmail || log.adminUid || 'Yönetici') +
            '</span></div><small>' + esc(dateText(log.createdAt)) + '</small>' +
            '<p class="profile-history-detail">' + esc(detailText) +
            '</p></article>';
        }).join('')
      : '<div class="profile-history-empty">Bu kullanıcıyla eşleşen yönetici işlemi bulunamadı.</div>';

    const historyWarnings = [
      reportsReceivedResult.available,
      reportsFiledResult.available,
      blocksMadeResult.available,
      blocksReceivedResult.available,
      auditResult.available
    ].every(Boolean) ? '' :
      '<div class="notice">Bazı geçmiş kayıtları okunamadı. Profil bilgileri yine de gösteriliyor; eksik bölümler veritabanı erişimi veya kayıt bulunmamasından kaynaklanabilir.</div>';

    overlay.innerHTML =
      '<section class="profile-modal" role="dialog" aria-modal="true" ' +
      'aria-labelledby="profile-modal-title">' +
        '<header class="profile-modal-head"><div>' +
          '<div class="page-kicker">VYRA · USER PROFILE</div>' +
          '<h2 id="profile-modal-title">Kullanıcı profili ve geçmişi</h2></div>' +
          '<button class="btn btn-ghost btn-small" id="close-profile-modal" ' +
          'type="button" aria-label="Kapat">✕</button></header>' +
        '<div class="profile-modal-user">' +
          '<div class="avatar profile-modal-avatar">' +
            (photos[0] ? '<img src="' + esc(photos[0]) + '" alt="" />' :
              esc(display.slice(0, 1).toLocaleUpperCase('tr-TR'))) +
          '</div><div class="profile-modal-user-main">' +
            '<strong>' + esc(display) + '</strong>' +
            '<small>' + esc(user.city || 'Şehir belirtilmemiş') +
              (user.age ? ' · ' + esc(user.age) + ' yaş' : '') + '</small>' +
            '<small class="uid">' + esc(user.uid || uid) + '</small>' +
            '<div class="profile-modal-badges">' +
              '<span class="user-vip-state ' + (vipActive ? 'active' : 'inactive') +
                '">' + esc(vipStatus) + '</span>' +
              '<span class="user-vip-state ' + (user.adminBlocked ? 'expired' : 'active') +
                '">' + esc(accessStatus) + '</span>' +
              '<span class="user-vip-state ' + ((user.isVerified === true || user.verified === true) ? 'active' : 'inactive') +
                '">' + esc(verifiedStatus) + '</span>' +
            '</div>' +
          '</div></div>' +
        '<section class="profile-modal-section"><div class="profile-section-heading">' +
          '<h3>Hesap özeti</h3><span class="tag">Hesap ve üyelik</span></div>' +
          '<div class="profile-detail-grid">' + accountMarkup + '</div></section>' +
        '<section class="profile-modal-section"><div class="profile-section-heading">' +
          '<h3>Güven ve topluluk geçmişi</h3><span class="tag">Kayıtlı veriler</span></div>' +
          '<div class="profile-history-metrics">' +
            metric('Hakkında şikâyet', reportsReceived.length, 'Toplam kayıt') +
            metric('Bekleyen şikâyet', pendingReports, 'İnceleme bekliyor') +
            metric('Yaptığı şikâyet', reportsFiled.length, 'Bildirim kaydı') +
            metric('Engellediği', blocksMade.length, 'Kullanıcı') +
            metric('Engellendiği', blocksReceived.length, 'Kayıt') +
            metric('Yönetici işlemi', auditRows.length, 'Eşleşen kayıt') +
          '</div></section>' +
        '<section class="profile-modal-section"><div class="profile-section-heading">' +
          '<h3>Profil fotoğrafları ve videolar</h3><span class="tag">' +
          photos.length + ' fotoğraf · ' + videos.length + ' video</span></div>' +
          photoMarkup +
          (videos.length ? '<div class="profile-video-list">' +
            videos.map((item,index) => '<div class="profile-video-item">Video ' +
              (index + 1) + ' · ' + esc(item.url ? 'Medya kaydı mevcut' : 'Bağlantı bulunamadı') +
            '</div>').join('') + '</div>' : '') +
        '</section>' +
        '<section class="profile-modal-section"><div class="profile-section-heading">' +
          '<h3>Profil bilgileri</h3><span class="tag">' +
          profileFields.filter(([, key]) => user[key] !== undefined && user[key] !== null && user[key] !== '').length + ' alan</span></div>' +
          '<div class="profile-detail-grid">' +
            (details || '<div class="empty">Görüntülenecek profil bilgisi yok.</div>') +
          '</div></section>' +
        '<section class="profile-modal-section"><div class="profile-section-heading">' +
          '<h3>Hakkındaki şikâyetler</h3><span class="tag">' +
          reportsReceived.length + ' kayıt</span></div>' +
          '<div class="profile-history-list">' + recentReportsMarkup + '</div></section>' +
        '<section class="profile-modal-section"><div class="profile-section-heading">' +
          '<h3>Kullanıcının yaptığı şikâyetler</h3><span class="tag">' +
          reportsFiled.length + ' kayıt</span></div>' +
          '<div class="profile-history-list">' + submittedReportsMarkup + '</div></section>' +
        '<section class="profile-modal-section"><div class="profile-section-heading">' +
          '<h3>Engelleme geçmişi</h3><span class="tag">' +
          blockEvents.length + ' kayıt</span></div>' +
          '<div class="profile-history-list">' + blocksMarkup + '</div></section>' +
        '<section class="profile-modal-section"><div class="profile-section-heading">' +
          '<h3>Yönetici işlem geçmişi</h3><span class="tag">' +
          auditRows.length + ' kayıt</span></div>' +
          '<div class="profile-history-list">' + auditMarkup + '</div></section>' +
        historyWarnings +
        '<footer class="profile-modal-foot">' +
          '<span class="hint">E-posta, telefon, doğum tarihi, konum koordinatı ve özel rıza alanları bu ekranda gösterilmez.</span>' +
          '<button class="btn btn-secondary btn-small" id="profile-modal-done" ' +
          'type="button">Kapat</button></footer></section>';

    overlay.querySelector('#close-profile-modal')
      ?.addEventListener('click', closeUserProfileModal);
    overlay.querySelector('#profile-modal-done')
      ?.addEventListener('click', closeUserProfileModal);
  } catch (error) {
    overlay.innerHTML =
      '<section class="profile-modal"><header class="profile-modal-head">' +
      '<h2>Profil açılamadı</h2><button class="btn btn-ghost btn-small" ' +
      'id="close-profile-modal" type="button">✕</button></header>' +
      '<div class="empty">' + esc(firebaseError(error)) + '</div></section>';
    overlay.querySelector('#close-profile-modal')
      ?.addEventListener('click', closeUserProfileModal);
  }
}
function renderUsers(content) {
  content.innerHTML = `
    <div class="section-head">
      <div>
        <h2>Kullanıcı yönetimi</h2>
        <p>Kullanıcı profilini, topluluk geçmişini ve VIP üyeliğini tek yerden yönet.</p>
      </div>
    </div>
    <section class="panel">
      <form id="user-search-form" class="toolbar">
        <input
          id="user-search"
          class="search-input"
          placeholder="UID, ad veya soyad ara…"
          autocomplete="off"
        />
        <button class="btn btn-primary" type="submit">Ara</button>
      </form>
      <div class="hint">
        Ad, soyad veya ikisini birlikte yazabilirsin. UID tam eşleşmeyle aranır.
      </div>
      <div class="notice">
        <strong>VIP yönetimi:</strong>
        Günlük 1 gün, aylık 30 gün, yıllık 365 gün ekler.
        Kullanıcının mevcut aktif VIP süresi varsa yeni süre bitiş tarihine eklenir.
      </div>
      <div id="user-results" class="empty">
        Arama yapmak için UID, ad veya soyad gir.
      </div>
    </section>`;

  const form = document.getElementById('user-search-form');
  const input = document.getElementById('user-search');
  const box = document.getElementById('user-results');
  let currentTerm = '';

  function displayName(user) {
    const combined = [user.firstName, user.lastName]
      .filter(value => typeof value === 'string' && value.trim())
      .join(' ')
      .trim();
    return combined || user.name || 'İsimsiz kullanıcı';
  }

  function vipIsActive(user) {
    if (user.isVip !== true) return false;
    if (!user.vipUntil) return true;
    return millis(user.vipUntil) > Date.now();
  }

  function searchVariants(value) {
    const trimmed = value.trim();
    const lower = trimmed.toLocaleLowerCase('tr-TR');
    const title = lower
      ? lower.charAt(0).toLocaleUpperCase('tr-TR') + lower.slice(1)
      : '';
    return [...new Set([trimmed, lower, title].filter(Boolean))];
  }

  async function findUsers(term) {
    if (!term.includes('/')) {
      const exact = await getDoc(doc(state.db, 'users', term));
      if (exact.exists()) {
        return [{uid: exact.id, ...exact.data()}];
      }
    }

    const words = term.split(/\s+/).filter(Boolean);
    const specs = words.length > 1
      ? [
          ['name', term],
          ['firstName', words[0]],
          ['lastName', words[words.length - 1]],
          ['lastName', words[0]],
          ['firstName', words[words.length - 1]]
        ]
      : [
          ['name', term],
          ['firstName', term],
          ['lastName', term]
        ];

    const jobs = [];
    for (const [field, prefix] of specs) {
      for (const variant of searchVariants(prefix)) {
        jobs.push(
          getDocs(query(
            collection(state.db, 'users'),
            orderBy(field),
            startAt(variant),
            endAt(`${variant}\uf8ff`),
            limit(30)
          ))
        );
      }
    }

    const snapshots = await Promise.all(jobs);
    const unique = new Map();
    for (const snapshot of snapshots) {
      for (const item of snapshot.docs) {
        if (!unique.has(item.id)) {
          unique.set(item.id, {uid: item.id, ...item.data()});
        }
      }
    }

    const tokens = words.map(word => word.toLocaleLowerCase('tr-TR'));
    const matched = [...unique.values()]
      .filter(user => {
        const searchable = [
          user.name,
          user.firstName,
          user.lastName
        ].filter(Boolean).join(' ').toLocaleLowerCase('tr-TR');
        return tokens.every(token => searchable.includes(token));
      })
      .sort((a, b) => displayName(a).localeCompare(displayName(b), 'tr'))
      .slice(0, 30);

    return matched.map(user => ({
      ...user,
      adminBlocked: user.adminBlocked === true
    }));
  }

  function renderUserCards(rows) {
    state.users = rows;
    if (!rows.length) {
      box.innerHTML = '<div class="empty">Kullanıcı bulunamadı.</div>';
      return;
    }

    box.innerHTML = rows.map(user => {
      const name = displayName(user);
      const vipActive = vipIsActive(user);
      const vipExpired = user.isVip === true && !vipActive;
      const vipText = vipActive
        ? (user.vipUntil
            ? `VIP aktif · Bitiş: ${esc(dateText(user.vipUntil))}`
            : 'VIP aktif · Süresiz')
        : (vipExpired ? 'VIP süresi dolmuş' : 'VIP değil');
      const vipClass = vipActive ? 'active' : (vipExpired ? 'expired' : 'inactive');
      const initial = name.slice(0, 1).toLocaleUpperCase('tr-TR');

      return `
        <article class="user-result">
          <div class="avatar">
            ${safeImageUrl(user.photoUrl)
              ? `<img src="${esc(safeImageUrl(user.photoUrl))}" alt="" />`
              : esc(initial)}
          </div>
          <div class="user-result-main">
            <strong>
              ${esc(name)}${user.age ? `, ${esc(user.age)}` : ''}
              ${user.isVerified === true || user.verified === true ? '✓' : ''}
              ${vipActive ? '💎' : ''}
            </strong>
            <small>${esc(user.city || 'Şehir belirtilmemiş')}</small>
            <small class="uid">${esc(user.uid)}</small>
            <small>
              ${adminRestrictionIsActive(user)
                ? (user.adminBlockedUntil
                    ? 'Erişim kısıtlı · Bitiş: ' + esc(dateText(user.adminBlockedUntil))
                    : 'Kalıcı uygulama engeli aktif')
                : (user.adminBlocked === true ? 'Önceki kısıtlamanın süresi dolmuş' : 'Uygulama erişimi açık')}
              · ${user.isVerified || user.verified ? 'Doğrulanmış' : 'Doğrulanmamış'}
            </small>
            <span class="user-vip-state ${vipClass}">${esc(vipText)}</span>
          </div>
          <div class="user-vip-controls">
            <button class="btn btn-secondary btn-small"
              data-user-profile="${esc(user.uid)}" type="button">Profili aç</button>
            <button class="btn ${adminRestrictionIsActive(user) ? 'btn-danger' : 'btn-ghost'} btn-small"
              data-user-block="${esc(user.uid)}"
              type="button">${adminRestrictionIsActive(user) ? 'Erişimi aç' : 'Kalıcı engelle'}</button>
            <select class="select-small vip-plan-select" data-vip-plan="${esc(user.uid)}">
              <option value="daily">Günlük · 1 gün</option>
              <option value="monthly" selected>Aylık · 30 gün</option>
              <option value="yearly">Yıllık · 365 gün</option>
            </select>
            <button class="btn btn-primary btn-small" data-vip-grant="${esc(user.uid)}">
              VIP ver
            </button>
            ${user.isVip === true
              ? `<button class="btn btn-danger btn-small" data-vip-revoke="${esc(user.uid)}">VIP kaldır</button>`
              : ''}
            <details class="user-moderation-details">
              <summary>Moderasyon araçları</summary>
              <div class="user-moderation-tools">
                <button class="btn btn-secondary btn-small" data-user-warning="${esc(user.uid)}" type="button">Uyarı gönder</button>
                <select class="select-small" data-user-suspension-duration="${esc(user.uid)}" aria-label="Kısıtlama süresi">
                  <option value="24">24 saat</option>
                  <option value="168">7 gün</option>
                  <option value="720">30 gün</option>
                  <option value="0">Kalıcı</option>
                </select>
                <input class="user-moderation-reason" data-user-suspension-reason="${esc(user.uid)}" type="text" maxlength="500" placeholder="Kısıtlama nedeni…" aria-label="Kısıtlama nedeni" />
                <button class="btn btn-danger btn-small" data-user-suspend="${esc(user.uid)}" type="button">Kısıtlamayı uygula</button>
              </div>
              <small class="user-moderation-help">Uyarı uygulama içi bildirime gönderilir. Süreli kısıtlama süre bitince otomatik sona erer.</small>
            </details>
          </div>
        </article>`;
    }).join('');

    box.querySelectorAll('[data-user-profile]').forEach(button => {
      button.addEventListener('click', async () => {
        const uid = button.dataset.userProfile;
        const originalText = button.textContent;
        button.disabled = true;
        button.textContent = 'Açılıyor…';
        try {
          await openUserProfile(uid);
        } finally {
          button.disabled = false;
          button.textContent = originalText;
        }
      });
    });

    box.querySelectorAll('[data-user-block]').forEach(button => {
      button.addEventListener('click', async () => {
        const uid = button.dataset.userBlock;
        const target = rows.find(item => item.uid === uid);
        const currentlyBlocked = adminRestrictionIsActive(target);
        const action = currentlyBlocked ? 'unblockUser' : 'blockUser';
        const question = currentlyBlocked
          ? `${displayName(target || {})} kullanıcısının uygulama erişimi yeniden açılsın mı?`
          : `${displayName(target || {})} kullanıcısına kalıcı uygulama engeli uygulansın mı?`;
        if (!confirm(question)) return;
        const reason = currentlyBlocked
          ? ''
          : (prompt('Kalıcı engelleme nedeni:', 'Topluluk kurallarının ihlali') || '').trim();
        if (!currentlyBlocked && reason.length < 3) {
          toast('Engelleme nedeni en az 3 karakter olmalı.', true);
          return;
        }

        const originalText = button.textContent;
        button.disabled = true;
        button.textContent = 'Kaydediliyor…';
        try {
          await getVipAdmin({action, uid, reason});
          toast(currentlyBlocked
            ? 'Kullanıcının uygulama erişimi açıldı.'
            : 'Kullanıcının uygulama erişimi engellendi.');
          await performSearch(currentTerm);
        } catch (error) {
          toast(error.message || firebaseError(error), true);
          button.disabled = false;
          button.textContent = originalText;
        }
      });
    });

    box.querySelectorAll('[data-user-warning]').forEach(button => {
      button.addEventListener('click', async () => {
        const uid = button.dataset.userWarning;
        const target = rows.find(item => item.uid === uid);
        const message = (prompt(
          `${displayName(target || {})} kullanıcısına gönderilecek uyarı mesajı:`,
          'Lütfen VYRA topluluk kurallarına uygun davran. Tekrarlanan ihlaller hesabına kısıtlama getirilmesine neden olabilir.'
        ) || '').trim();
        if (message.length < 5 || message.length > 1000) {
          if (message) toast('Uyarı mesajı 5 ile 1000 karakter arasında olmalı.', true);
          return;
        }
        const originalText = button.textContent;
        button.disabled = true;
        button.textContent = 'Gönderiliyor…';
        try {
          await getVipAdmin({action:'warnUser', uid, message});
          toast('Yönetici uyarısı uygulama içi bildirime gönderildi.');
          button.textContent = originalText;
        } catch (error) {
          toast(error.message || firebaseError(error), true);
          button.disabled = false;
          button.textContent = originalText;
        }
      });
    });

    box.querySelectorAll('[data-user-suspend]').forEach(button => {
      button.addEventListener('click', async () => {
        const uid = button.dataset.userSuspend;
        const target = rows.find(item => item.uid === uid);
        const durationSelect = [...box.querySelectorAll('[data-user-suspension-duration]')]
          .find(item => item.dataset.userSuspensionDuration === uid);
        const reasonInput = [...box.querySelectorAll('[data-user-suspension-reason]')]
          .find(item => item.dataset.userSuspensionReason === uid);
        const durationHours = Number(durationSelect?.value ?? 24);
        const reason = (reasonInput?.value || '').trim();
        if (reason.length < 3) {
          toast('Kısıtlama nedeni en az 3 karakter olmalı.', true);
          reasonInput?.focus();
          return;
        }
        if (adminRestrictionIsActive(target)) {
          toast('Kullanıcının zaten aktif bir erişim kısıtlaması var. Önce erişimi aç.', true);
          return;
        }
        const durationLabel = durationHours === 0
          ? 'kalıcı'
          : (durationHours === 24 ? '24 saatlik' : (durationHours === 168 ? '7 günlük' : '30 günlük'));
        if (!confirm(
          `${displayName(target || {})} kullanıcısına ${durationLabel} erişim kısıtlaması uygulansın mı?\nNeden: ${reason}`
        )) return;

        const originalText = button.textContent;
        button.disabled = true;
        button.textContent = 'Uygulanıyor…';
        try {
          const result = await getVipAdmin({
            action:'suspendUser',
            uid,
            durationHours,
            reason
          });
          toast(result.expiresAt
            ? `Kısıtlama uygulandı. Bitiş: ${dateText(result.expiresAt)}`
            : 'Kalıcı erişim engeli uygulandı.');
          await performSearch(currentTerm);
        } catch (error) {
          toast(error.message || firebaseError(error), true);
          button.disabled = false;
          button.textContent = originalText;
        }
      });
    });

    box.querySelectorAll('[data-vip-grant]').forEach(button => {
      button.addEventListener('click', async () => {
        const uid = button.dataset.vipGrant;
        const select = [...box.querySelectorAll('[data-vip-plan]')]
          .find(item => item.dataset.vipPlan === uid);
        const plan = select?.value || 'monthly';
        const planLabels = {
          daily: 'Günlük · 1 gün',
          monthly: 'Aylık · 30 gün',
          yearly: 'Yıllık · 365 gün'
        };
        const target = rows.find(item => item.uid === uid);
        if (!confirm(
          `${displayName(target || {})} kullanıcısına ${planLabels[plan]} VIP verilsin mi? Mevcut aktif VIP süresi varsa üzerine eklenecek.`
        )) return;

        button.disabled = true;
        button.textContent = 'Kaydediliyor…';
        try {
          const result = await getVipAdmin({
            action: 'grantVip',
            uid,
            plan
          });
          toast(
            `VIP verildi. Yeni bitiş: ${dateText(result.vipUntil)}`
          );
          await performSearch(currentTerm);
        } catch (error) {
          toast(error.message || firebaseError(error), true);
          button.disabled = false;
          button.textContent = 'VIP ver';
        }
      });
    });

    box.querySelectorAll('[data-vip-revoke]').forEach(button => {
      button.addEventListener('click', async () => {
        const uid = button.dataset.vipRevoke;
        const target = rows.find(item => item.uid === uid);
        if (!confirm(
          `${displayName(target || {})} kullanıcısının VIP üyeliği hemen kaldırılsın mı?`
        )) return;

        button.disabled = true;
        button.textContent = 'Kaldırılıyor…';
        try {
          await getVipAdmin({action: 'revokeVip', uid});
          toast('Kullanıcının VIP üyeliği kaldırıldı.');
          await performSearch(currentTerm);
        } catch (error) {
          toast(error.message || firebaseError(error), true);
          button.disabled = false;
          button.textContent = 'VIP kaldır';
        }
      });
    });
  }

  async function performSearch(term) {
    currentTerm = term.trim();
    if (!currentTerm) {
      box.innerHTML = '<div class="empty">Arama yapmak için UID, ad veya soyad gir.</div>';
      return;
    }
    box.innerHTML = '<div class="empty">Aranıyor…</div>';
    try {
      const rows = await findUsers(currentTerm);
      renderUserCards(rows);
    } catch (error) {
      box.innerHTML = `<div class="empty">${esc(firebaseError(error))}</div>`;
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    performSearch(input.value);
  });
}

const DEFAULT_COMPATIBILITY_QUESTIONS = [
  'Birlikte yeni yerler keşfetmeyi sever misiniz?',
  'Boş zamanlarınızı çoğunlukla benzer şekilde mi değerlendirirsiniz?',
  'Önemli konuları açıkça konuşabildiğinizi düşünüyor musunuz?',
  'Geleceğe dair beklentilerinizin benzer olduğunu düşünüyor musunuz?',
  'Birlikteyken kendiniz gibi davranabildiğinizi hissediyor musunuz?',
  'Anlaşmazlıkları sakin şekilde çözebileceğinize inanıyor musunuz?',
  'Birbirinizin kişisel alanına ve sınırlarına saygı duyuyor musunuz?',
  'Bu kişiyle yeniden tanışmak ister miydiniz?',
  'Yeni şeyler denemek size heyecan verir mi?',
  'Bir plan son anda değiştiğinde kolayca uyum sağlayabilir misiniz?',
  'Birlikte sessiz vakit geçirmek de size iyi gelir mi?',
  'Özel günleri kutlamayı önemser misiniz?',
  'Duygularınızı konuşarak paylaşmak sizin için kolay mı?',
  'Birlikte yemek yapmaktan keyif alır mısınız?',
  'Tatil planlarında benzer şeylerden hoşlanır mısınız?',
  'Arkadaşlarınızla vakit geçirirken birbirinize alan tanıyabilir misiniz?',
  'Bir karar alırken karşılıklı fikir alışverişi yapmayı sever misiniz?',
  'Gün içinde birbirinize küçük mesajlar atmak hoşunuza gider mi?',
  'Birlikte doğada vakit geçirmekten hoşlanır mısınız?',
  'İlişkide güvenin en önemli konulardan biri olduğuna katılıyor musunuz?'
];

async function renderCompatibilityQuestions(content) {
  const questionsRef = collection(state.db, 'compatibilityQuestions');
  let snapshot = await getDocs(questionsRef);

  // The original app questions are copied into Firestore once, so they can be managed here.
  if (snapshot.empty) {
    content.innerHTML = '<div class="empty">İlk soru havuzu hazırlanıyor…</div>';
    await Promise.all(DEFAULT_COMPATIBILITY_QUESTIONS.map(text => addDoc(questionsRef, {
      text,
      active: true,
      createdBy: state.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    })));
    snapshot = await getDocs(questionsRef);
  }

  const questions = snapshot.docs
    .map(questionDoc => ({id: questionDoc.id, ...questionDoc.data()}))
    .sort((a, b) => String(a.text || '').localeCompare(String(b.text || ''), 'tr'));
  const activeCount = questions.filter(question => question.active !== false).length;
  content.innerHTML = `
    <div class="section-head">
      <div><h2>Karşılıklı uyum testi</h2><p>Aktif havuzdan her yeni test için rastgele 8 soru seçilir. Seçilen sorular test boyunca sabit kalır.</p></div>
      <span class="tag">${activeCount} aktif · ${questions.length} toplam</span>
    </div>
    ${activeCount < 8 ? '<div class="notice"><strong>En az 8 aktif soru gerekli.</strong><br>Yeni testlerin başlayabilmesi için soru ekle veya kapalı soruları yeniden etkinleştir.</div>' : ''}
    <section class="panel">
      <div class="panel-head"><div><h2>Yeni soru ekle</h2><p>Soru evet/hayır ile cevaplanabilir olmalı.</p></div></div>
      <form id="compatibility-question-form" class="question-add-form">
        <textarea id="new-compatibility-question" maxlength="240" rows="2" required placeholder="Yeni evet/hayır sorusunu yaz…"></textarea>
        <button class="btn btn-primary" type="submit">+ Soruyu ekle</button>
      </form>
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Soru havuzu</h2><p>Mevcut soruları düzenleyebilir veya yeni testlerde kullanılmalarını açıp kapatabilirsin.</p></div></div>
      <div class="question-list">
        ${questions.map(question => `
          <article class="question-row ${question.active === false ? 'inactive' : ''}">
            <textarea maxlength="240" rows="2" data-question-text="${esc(question.id)}">${esc(question.text || '')}</textarea>
            <div class="question-row-actions">
              <span class="status ${question.active === false ? 'status-dismissed' : 'status-approved'}">${question.active === false ? 'Kapalı' : 'Aktif'}</span>
              <button class="btn btn-secondary btn-small" data-save-question="${esc(question.id)}">Kaydet</button>
              <button class="btn btn-ghost btn-small" data-toggle-question="${esc(question.id)}" data-active="${question.active !== false}">${question.active === false ? 'Etkinleştir' : 'Kapat'}</button>
            </div>
          </article>`).join('')}
      </div>
    </section>`;

  content.querySelector('#compatibility-question-form').addEventListener('submit', async event => {
    event.preventDefault();
    const input = content.querySelector('#new-compatibility-question');
    const text = input.value.trim();
    if (!text) return;
    if (questions.some(question => String(question.text || '').trim().toLocaleLowerCase('tr') === text.toLocaleLowerCase('tr'))) {
      toast('Bu soru zaten havuzda var.', true);
      return;
    }
    const button = event.submitter;
    button.disabled = true;
    try {
      await addDoc(questionsRef, {
        text,
        active: true,
        createdBy: state.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      toast('Soru eklendi.');
      await writeAudit('compatibility_question_added', {text});
      await renderCompatibilityQuestions(content);
    } catch (error) {
      toast(firebaseError(error), true);
      button.disabled = false;
    }
  });

  content.querySelectorAll('[data-save-question]').forEach(button => button.addEventListener('click', async () => {
    const id = button.dataset.saveQuestion;
    const input = content.querySelector(`[data-question-text="${CSS.escape(id)}"]`);
    const text = input?.value.trim() || '';
    if (!text) { toast('Soru metni boş olamaz.', true); return; }
    if (questions.some(question => question.id !== id && String(question.text || '').trim().toLocaleLowerCase('tr') === text.toLocaleLowerCase('tr'))) {
      toast('Bu soru zaten havuzda var.', true);
      return;
    }
    button.disabled = true;
    try {
      await updateDoc(doc(state.db, 'compatibilityQuestions', id), {
        text,
        updatedBy: state.uid,
        updatedAt: serverTimestamp()
      });
      toast('Soru güncellendi. Devam eden testlerin soruları değişmez.');
      await writeAudit('compatibility_question_updated', {questionId: id});
      await renderCompatibilityQuestions(content);
    } catch (error) {
      toast(firebaseError(error), true);
      button.disabled = false;
    }
  }));

  content.querySelectorAll('[data-toggle-question]').forEach(button => button.addEventListener('click', async () => {
    const id = button.dataset.toggleQuestion;
    const question = questions.find(item => item.id === id);
    const willBeActive = question?.active === false;
    if (!willBeActive && activeCount <= 8) {
      toast('Test için en az 8 aktif soru bırakmalısın.', true);
      return;
    }
    button.disabled = true;
    try {
      await updateDoc(doc(state.db, 'compatibilityQuestions', id), {
        active: willBeActive,
        updatedBy: state.uid,
        updatedAt: serverTimestamp()
      });
      toast(willBeActive ? 'Soru yeniden etkin.' : 'Soru kapatıldı.');
      await writeAudit('compatibility_question_toggled', {questionId: id, active: willBeActive});
      await renderCompatibilityQuestions(content);
    } catch (error) {
      toast(firebaseError(error), true);
      button.disabled = false;
    }
  }));
}

async function renderAudit(content) {
  const snap=await getDocs(query(collection(state.db,'adminAuditLogs'),orderBy('createdAt','desc'),limit(100)));
  const logs=snap.docs.map(d=>({id:d.id,...d.data()}));
  content.innerHTML=`<div class="section-head"><div><h2>Yönetici işlem geçmişi</h2><p>Panel üzerinden gerçekleştirilen onay, ret ve şikâyet işlemleri.</p></div><span class="tag">Son ${logs.length} işlem</span></div><section class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>İşlem</th><th>Yönetici</th><th>Detay</th><th>Tarih</th></tr></thead><tbody>${logs.length?logs.map(log=>`<tr><td class="primary-cell">${esc(log.action)}</td><td>${esc(log.adminEmail||log.adminUid)}</td><td><span class="secondary-cell">${esc(JSON.stringify(plainObject(log.details||{})))}</span></td><td>${dateText(log.createdAt)}</td></tr>`).join(''):'<tr><td colspan="4"><div class="empty">Henüz yönetici işlemi kaydedilmedi.</div></td></tr>'}</tbody></table></div></section>`;
}

async function boot() {
  const missing = !firebaseConfig?.apiKey || firebaseConfig.apiKey.includes('BURAYA') || !firebaseConfig?.appId || firebaseConfig.appId.includes('BURAYA');
  if (missing) {
    loginHtml('Kurulum eksik: firebase-config.example.js dosyasını firebase-config.js olarak kopyala ve Firebase Web uygulama ayarlarını gir.');
    return;
  }
  try {
    const app = initializeApp(firebaseConfig);
    state.auth = getAuth(app);
    state.db = getFirestore(app);
    await setPersistence(state.auth, browserSessionPersistence);
    onAuthStateChanged(state.auth, async user => {
      if (!user) {
        state.user=null;state.uid=null;state.email=null;state.activeUid=null;state.authCheckingUid=null;
        const message = state.authError;
        state.authError = '';
        if (root.querySelector('.layout') || !document.getElementById('login-form')) loginHtml(message);
        else if (message) loginHtml(message);
        return;
      }
      if (state.activeUid === user.uid && root.querySelector('.layout')) return;
      if (state.authCheckingUid === user.uid) return;
      state.authCheckingUid = user.uid;
      try {
        await requireAdmin(user);
      } catch (error) {
        state.authError = firebaseError(error);
        await signOut(state.auth).catch(() => {});
        loginHtml(state.authError);
      } finally {
        state.authCheckingUid = null;
      }
    });
    if (!state.auth.currentUser) loginHtml();
  } catch (error) {
    loginHtml(`Firebase başlatılamadı: ${firebaseError(error)}`);
  }
}

boot();
