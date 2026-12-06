'use strict';
/* QCM Encadrement OFPPT — application de révision (PWA) */
const SB = 'https://zaploykppglouqgsgdyo.supabase.co';
const KEY = 'sb_publishable_Aa4b02UkUhAlkonQoa1RKQ_VS_Wjrgh';
const SEC_PER_Q = 72;                // 2 h pour 100 questions
const E_TXT = "Aucune réponse n'est valable";
const LETTERS = ['A', 'B', 'C', 'D', 'E'];
const LEVELS = {
  r: ['À renforcer', 'b-r'], c: ['À consolider', 'b-c'], a: ['Acquis', 'b-a'], b: ['Bien maîtrisé', 'b-b'], n: ['Pas assez de données', 'b-n']
};

/* ---------- stockage local ---------- */
const LS = {
  get(k, d) { try { const v = localStorage.getItem('qcm.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('qcm.' + k, JSON.stringify(v)); } catch (e) { toast('Mémoire de l\'appareil pleine'); } },
  del(k) { localStorage.removeItem('qcm.' + k); }
};
const S = {
  sess: LS.get('sess', null), bank: LS.get('bank', null), events: LS.get('events', []),
  outbox: LS.get('outbox', []), since: LS.get('since', 0), kv: LS.get('kv', {}), kvDirty: LS.get('kvDirty', {}),
  syncState: 'idle', lastSync: LS.get('lastSync', null)
};
let QI = {}; // index des questions par id
function indexBank() { QI = {}; if (S.bank) S.bank.q.forEach(q => QI[q.id] = q); }
indexBank();
function saveEvents() { LS.set('events', S.events); LS.set('outbox', S.outbox); }
function saveKV() { LS.set('kv', S.kv); LS.set('kvDirty', S.kvDirty); }

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = s => document.querySelector(s);
function toast(m, ms) { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', ms || 2600); }
function fmt(sec) {
  sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}
function fmtMin(sec) { const m = Math.round(sec / 60); return m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : m + ' min'; }
const fmtDate = iso => new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const fmtDT = iso => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/* ---------- serveur ---------- */
async function rpc(fn, args) {
  const r = await fetch(SB + '/rest/v1/rpc/' + fn, {
    method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args)
  });
  const t = await r.text();
  if (!r.ok) { let m; try { m = JSON.parse(t).message; } catch (e) { m = t; } throw new Error(m || ('HTTP ' + r.status)); }
  return t ? JSON.parse(t) : null;
}
const ERR = {
  IDENTIFIANTS_INVALIDES: 'Nom d\'utilisateur ou mot de passe incorrect.',
  COMPTE_BLOQUE_15_MIN: 'Trop d\'essais. Réessayez dans 15 minutes.',
  'Failed to fetch': 'Pas de connexion internet.'
};
const errMsg = e => ERR[e.message] || e.message;

async function loadBank() {
  const r = await rpc('qcm_bank', { p_token: S.sess.token, p_version: S.bank ? S.bank.version : '' });
  if (!r.same) { S.bank = Object.assign({ version: r.version }, r.data); LS.set('bank', S.bank); indexBank(); return true; }
  return false;
}

let syncTimer = null;
function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms == null ? 1500 : ms); }
async function sync() {
  if (!S.sess || S.syncState === 'busy') return;
  if (!navigator.onLine) { S.syncState = 'offline'; paintSync(); return; }
  S.syncState = 'busy'; paintSync();
  const sent = S.outbox.slice();
  const dirty = Object.keys(S.kvDirty).map(k => ({ key: k, value: S.kv[k] ? S.kv[k].value : null, ts: S.kv[k] ? S.kv[k].ts : Date.now() }));
  try {
    const r = await rpc('qcm_sync', { p_token: S.sess.token, p_events: sent, p_since: S.since, p_kv: dirty });
    const ids = new Set(sent.map(e => e.id));
    S.outbox = S.outbox.filter(e => !ids.has(e.id));
    const have = new Set(S.events.map(e => e.id));
    let added = 0;
    r.events.forEach(e => { if (!have.has(e.id)) { S.events.push({ id: e.id, ts: e.ts, kind: e.kind, payload: e.payload }); added++; } });
    if (added) S.events.sort((a, b) => a.ts < b.ts ? -1 : 1);
    S.since = r.since; LS.set('since', S.since);
    dirty.forEach(d => { if (S.kv[d.key] && S.kv[d.key].ts === d.ts) delete S.kvDirty[d.key]; });
    let kvChanged = false;
    r.kv.forEach(k => { const loc = S.kv[k.key]; if (!loc || loc.ts < k.ts) { S.kv[k.key] = { value: k.value, ts: k.ts }; kvChanged = true; } });
    saveEvents(); saveKV();
    S.lastSync = new Date().toISOString(); LS.set('lastSync', S.lastSync);
    S.syncState = 'ok';
    if ((added || kvChanged) && ['home', 'releve', 'dash'].includes(route().name)) render();
  } catch (e) {
    S.syncState = 'error';
    if (e.message === 'SESSION_INVALIDE') { logout(true); return; }
  }
  paintSync();
}
function paintSync() {
  const el = $('#syncst'); if (!el) return;
  const n = S.outbox.length;
  el.textContent = S.syncState === 'busy' ? 'Synchronisation…' :
    S.syncState === 'offline' ? 'Hors connexion · ' + n + ' réponse(s) en attente' :
      S.syncState === 'error' ? 'Synchronisation impossible, nouvel essai bientôt' :
        S.lastSync ? 'Synchronisé ' + fmtDT(S.lastSync) + (n ? ' · ' + n + ' en attente' : '') : '';
}
function addEvent(kind, payload) {
  const e = { id: uid(), ts: new Date().toISOString(), kind, payload };
  S.events.push(e); S.outbox.push(e); saveEvents(); scheduleSync();
  return e;
}
function setKV(key, value, push) { S.kv[key] = { value, ts: Date.now() }; S.kvDirty[key] = 1; saveKV(); if (push) scheduleSync(); }
const getKV = k => S.kv[k] ? S.kv[k].value : null;

/* ---------- session ---------- */
async function doLogin() {
  const u = $('#lu').value.trim(), p = $('#lp').value, msg = $('#lmsg');
  if (!u || !p) { msg.textContent = 'Saisissez votre nom d\'utilisateur et votre mot de passe.'; return; }
  msg.textContent = 'Connexion…';
  try {
    const r = await rpc('qcm_login', { p_username: u, p_password: p });
    if (S.sess && S.sess.username !== r.username) resetLocal();
    S.sess = r; LS.set('sess', r);
    msg.textContent = 'Chargement des questions…';
    await loadBank();
    await sync();
    go('home');
  } catch (e) { msg.textContent = errMsg(e); }
}
function resetLocal() {
  ['events', 'outbox', 'since', 'kv', 'kvDirty', 'lastSync'].forEach(LS.del);
  S.events = []; S.outbox = []; S.since = 0; S.kv = {}; S.kvDirty = {}; S.lastSync = null;
}
async function logout(expired) {
  if (!expired && S.outbox.length && !confirm(S.outbox.length + ' réponse(s) ne sont pas encore synchronisées et seront perdues. Se déconnecter quand même ?')) return;
  if (!expired) { try { await sync(); await rpc('qcm_logout', { p_token: S.sess.token }); } catch (e) { } }
  LS.del('sess'); S.sess = null;
  if (!expired) resetLocal();
  stopTick(); go('login'); if (expired) toast('Session expirée, reconnectez-vous.');
}

/* ---------- statistiques ---------- */
const answers = () => S.events.filter(e => e.kind === 'answer');
function level(net, n) {
  if (n < 3) return 'n';
  return net < 40 ? 'r' : net < 60 ? 'c' : net < 80 ? 'a' : 'b';
}
// Score net par thème (1..12, numérotation des cours). weighted : pondère les réponses récentes (demi-vie 10 jours)
function themeStats(ans, weighted) {
  const now = Date.now(), T = {};
  for (let i = 1; i <= 12; i++) T[i] = { n: 0, good: 0, bad: 0, blank: 0, w: 0, wnet: 0 };
  ans.forEach(a => {
    const q = QI[a.q]; if (!q) return;
    const t = T[q.off], w = weighted ? Math.pow(0.5, (now - new Date(a.ts).getTime()) / 864e5 / 10) : 1;
    t.n++; t.w += w;
    if (a.c == null) t.blank++; else if (a.ok) { t.good++; t.wnet += w; } else { t.bad++; t.wnet -= w; }
  });
  Object.values(T).forEach(t => { t.net = t.w ? Math.round(t.wnet / t.w * 100) : 0; t.lv = level(t.net, t.n); });
  return T;
}
// historique par question pour la répétition espacée (boîtes 1 à 5)
const BOX_DAYS = [0, 1, 3, 7, 14, 30];
function srsState() {
  const st = {};
  answers().forEach(e => {
    const a = e.payload, s = st[a.q] || (st[a.q] = { box: 0, last: 0, wrong: 0, seen: 0 });
    s.seen++; s.last = new Date(e.ts).getTime();
    if (a.ok) s.box = Math.min(5, s.box + 1); else { s.box = 1; s.wrong++; }
  });
  const now = Date.now();
  Object.values(st).forEach(s => { s.due = s.wrong > 0 && s.last + BOX_DAYS[s.box] * 864e5 <= now && !(s.box >= 5); });
  return st;
}

/* ---------- routeur ---------- */
function route() { const h = location.hash.slice(1).split('/'); return { name: h[0] || 'home', arg: h[1] }; }
function go(name, arg) { const h = '#' + name + (arg != null ? '/' + arg : ''); if (location.hash === h) render(); else location.hash = h; }
window.addEventListener('hashchange', render);
function render() {
  const r = route();
  if (r.name !== 'run') stopTick();
  if (!S.sess) return viewLogin();
  if (!S.bank) return viewLoading();
  const V = { home: viewHome, exam: viewExamList, rev: viewRevSetup, run: viewRun, report: viewReport, releve: viewReleve, dash: viewDash, hist: viewHist };
  (V[r.name] || viewHome)(r.arg);
  window.scrollTo(0, 0);
}
const app = html => { $('#app').innerHTML = html; };
const backBtn = (to, label) => `<button class="back" onclick="go('${to || 'home'}')">‹ ${label || 'Accueil'}</button>`;

/* ---------- vues ---------- */
function viewLogin() {
  app(`<div style="max-width:420px;margin:8vh auto 0">
  <div style="text-align:center;margin-bottom:22px">
    <img src="icon-192.png" alt="" width="64" height="64" style="border-radius:16px">
    <h1 style="font-size:22px">QCM Encadrement</h1><p class="muted small">Concours interne OFPPT · session 2025</p></div>
  <div class="card">
    <label for="lu">Nom d'utilisateur</label><input id="lu" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="identifiant">
    <label for="lp">Mot de passe</label><input id="lp" type="password" autocomplete="current-password" inputmode="numeric">
    <div style="height:16px"></div>
    <button class="btn pri full" onclick="doLogin()">Se connecter</button>
    <p id="lmsg" class="small" style="color:var(--amber);margin-top:10px;min-height:20px"></p>
    <p class="tiny muted" style="text-align:center">Ce nom apparaît en en-tête de vos relevés.<br>Même identifiant sur PC et iPhone.</p>
  </div></div>`);
  $('#lp').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
}
function viewLoading() {
  app(`<div class="card" style="margin-top:20vh;text-align:center"><p>Chargement des questions…</p><p class="small muted" id="lmsg"></p></div>`);
  loadBank().then(render).catch(e => { $('#lmsg').textContent = errMsg(e) + ' Réessayez une fois connecté à internet.'; });
}

function exams() { return S.events.filter(e => e.kind === 'session' && e.payload.mode !== 'rev'); }
function viewHome() {
  const cur = getKV('run');
  const ex = exams(), last = ex[ex.length - 1];
  const st = srsState(), due = Object.values(st).filter(s => s.due).length;
  const nAns = new Set(answers().map(e => e.payload.q)).size;
  app(`<div class="row between"><div><p class="muted small" style="margin:0">Bonjour</p><h1 style="margin-top:0">${esc(S.sess.username)}</h1></div>
    <button class="btn ghost sm" onclick="logout()">Déconnexion</button></div>
  <p class="sync" id="syncst"></p>
  ${cur ? `<div class="card" style="border-color:var(--blue)"><h3>${cur.mode === 'rev' ? 'Révision en cours' : 'Épreuve en cours'} : ${esc(cur.title)}</h3>
    <p class="small muted">${Object.keys(cur.ans).length} / ${cur.qids.length} répondues · temps utilisé ${fmt(cur.elapsed)} sur ${fmt(cur.limit)}</p>
    <div class="row"><button class="btn pri" onclick="go('run')">Reprendre</button><button class="btn ghost sm" onclick="abandonRun()">Abandonner</button></div></div>` : ''}
  <div class="grid2" style="margin-bottom:14px">
    <div class="kpi"><div class="l">Dernière note nette</div><div class="v">${last ? last.payload.score + ' / ' + last.payload.n : '–'}</div></div>
    <div class="kpi"><div class="l">Questions vues</div><div class="v">${nAns} / ${S.bank.q.length}</div></div>
  </div>
  <div class="grid2">
    <a class="tile" onclick="go('exam')"><div class="t">Examen réel</div><div class="s">100 questions · 2 h · correction à la fin</div></a>
    <a class="tile" onclick="go('rev')"><div class="t">Révision</div><div class="s">Correction immédiate · ${due} erreur(s) à revoir</div></a>
    <a class="tile" onclick="startSprint()"><div class="t">Sprint</div><div class="s">20 questions · 24 min</div></a>
    <a class="tile" onclick="go('releve')"><div class="t">Relevé par thème</div><div class="s">Niveau sur les 12 thèmes</div></a>
    <a class="tile" onclick="go('dash')"><div class="t">Tableau de bord</div><div class="s">Notes et gestion du temps</div></a>
    <a class="tile" onclick="go('hist')"><div class="t">Historique</div><div class="s">Toutes vos séances</div></a>
  </div>`);
  paintSync();
}
function abandonRun() { if (confirm('Abandonner la séance en cours ? Les réponses données ne seront pas comptées.')) { setKV('run', null, true); render(); } }

function viewExamList() {
  const done = {};
  exams().forEach(e => { if (e.payload.ep) (done[e.payload.ep] = done[e.payload.ep] || []).push(e.payload.score); });
  const tiles = [1, 2, 3, 4, 5, 6].map(n => {
    const s = done[n];
    return `<a class="tile" onclick="startExam(${n})"><div class="t">${esc(S.bank.meta.epreuves[n])}</div>
      <div class="s">${s ? 'Passée ' + s.length + ' fois · meilleure note ' + Math.max(...s) + ' / 100' : 'Jamais passée'}</div></a>`;
  }).join('');
  app(`${backBtn()}<h1>Examen réel</h1>
  <p class="muted small">100 questions dans l'ordre de l'épreuve, chronomètre de 2 h, remise automatique à 0:00. Aucune correction pendant l'épreuve. Notation +1 / −1 / 0.</p>
  <div class="grid2">${tiles}</div>`);
}

/* ---------- séance (examen, sprint, révision) ---------- */
function newRun(mode, title, qids, ep) {
  if (getKV('run') && !confirm('Une séance est déjà en cours. La remplacer ?')) return;
  const run = { sess: uid(), mode, title, ep: ep || null, qids, cur: 0, ans: {}, flags: {}, times: {}, checked: {},
    elapsed: 0, limit: qids.length * SEC_PER_Q, started: new Date().toISOString() };
  setKV('run', run, true); go('run');
}
function startExam(n) { newRun('exam', S.bank.meta.epreuves[n], S.bank.q.filter(q => q.ep === n).sort((a, b) => a.n - b.n).map(q => q.id), n); }
function startSprint() { newRun('sprint', 'Sprint 20 questions', shuffle(S.bank.q).slice(0, 20).map(q => q.id)); }

let tick = null, RUN = null, lastPush = 0;
function stopTick() { if (tick) { clearInterval(tick); tick = null; } if (RUN) { setKV('run', RUN, true); RUN = null; } }
function viewRun() {
  RUN = getKV('run'); SHEET = null;
  if (!RUN) return go('home');
  drawRun();
  if (!tick) tick = setInterval(onTick, 1000);
}
function onTick() {
  if (!RUN || document.hidden) return;
  const q = RUN.qids[RUN.cur];
  RUN.elapsed++;
  if (!(RUN.mode === 'rev' && RUN.checked[q])) RUN.times[q] = (RUN.times[q] || 0) + 1;
  S.kv.run = { value: RUN, ts: Date.now() }; S.kvDirty.run = 1;
  if (RUN.elapsed % 5 === 0) saveKV();
  if (Date.now() - lastPush > 30000) { lastPush = Date.now(); scheduleSync(0); }
  paintTimer();
  if (RUN.mode !== 'rev' && RUN.elapsed >= RUN.limit) { toast('Temps écoulé : épreuve remise automatiquement.', 4000); finishRun(true); }
}
function paintTimer() {
  const el = $('#tm'); if (!el) return;
  const left = RUN.limit - RUN.elapsed;
  el.textContent = left >= 0 ? fmt(left) : '+' + fmt(-left);
  el.className = 'timer' + (left < 0 ? ' over' : left < RUN.limit * 0.1 ? ' warn' : '');
  const qt = $('#qt'); if (qt) { const t = RUN.times[RUN.qids[RUN.cur]] || 0; qt.textContent = fmt(t); qt.className = t > SEC_PER_Q ? 'wn' : ''; }
}
function optText(q, L) { return L === 'E' ? E_TXT : q.o['ABCD'.indexOf(L)]; }
function squaresHTML(q, choice, reveal, small) {
  return `<div class="squares">${LETTERS.map(L => {
    let cls = 'sq' + (small ? ' sm' : '');
    if (reveal) { if (L === q.k) cls += ' ok'; else if (L === choice) cls += ' ko'; }
    return `<div class="sqw"><div class="lt">${L}</div><div class="${cls}" ${reveal ? '' : `onclick="pick('${L}')"`} role="button" aria-label="Réponse ${L}">${choice === L ? '✕' : ''}</div></div>`;
  }).join('')}</div>`;
}
let SHEET = null; // panneau ouvert sur l'écran de question : 'corr' | 'grid' | null
function drawRun() {
  const R = RUN, qid = R.qids[R.cur], q = QI[qid], N = R.qids.length, ch = R.ans[qid] || null;
  const rev = R.mode === 'rev', checked = rev && R.checked[qid];
  const answered = Object.keys(R.ans).length, last = R.cur >= N - 1;
  const optCls = L => 'opt' + (checked ? (L === q.k ? ' good' : L === ch ? ' bad' : '') : ch === L ? ' sel' : '');
  const gridHTML = `<div class="row between"><b class="small">Grille · ${answered} / ${N}</b><span class="tiny muted">bleu = répondue · orange = à revoir</span></div>
    <div class="qgrid">${R.qids.map((id, i) => `<div class="${R.ans[id] ? 'a' : ''}${R.flags[id] ? ' f' : ''}${i === R.cur ? ' c' : ''}" onclick="jumpQ(${i})">${i + 1}</div>`).join('')}</div>
    <button class="btn danger full sm" style="margin-top:10px" onclick="confirmFinish()">Terminer et remettre la copie</button>`;
  let acts;
  if (rev && !checked) {
    acts = `<button class="btn pri sm grow" onclick="checkRev()">${ch ? 'Valider' : 'Valider sans réponse'}</button>`;
  } else if (rev) {
    const pts = ch == null ? 0 : ch === q.k ? 1 : -1;
    acts = `<span class="${pts > 0 ? 'ok' : pts < 0 ? 'ko' : 'muted'} small" style="font-weight:600">${pts > 0 ? '+1 point' : pts < 0 ? '−1 point' : '0 point'}</span>
      <button class="btn sm grow" onclick="openSheet('corr')">Voir la correction</button>
      ${last ? `<button class="btn pri sm" onclick="finishRun()">Terminer</button>` : ''}`;
  } else {
    acts = `<button class="btn sm grow ${R.flags[qid] ? 'pri' : ''}" onclick="toggleFlag()">⚑ À revoir</button>
      <button class="btn sm grow nowide" onclick="openSheet('grid')">Grille ${answered}/${N}</button>`;
  }
  let body = `<div class="runv${rev ? ' rev' : ''}">
  <div class="rh"><button class="rpause" onclick="pauseRun()" title="Pause : le chronomètre s'arrête">‖ Pause</button>
    <span class="rt">${esc(R.title)}${rev || R.mode === 'sprint' ? ' · T' + q.off : ''}</span>
    <span class="rq-n">Q ${R.cur + 1}/${N}</span>
    <span class="rqt"><span id="qt"></span><span class="nomob"> / ${SEC_PER_Q} s</span></span>
    <span>⏱ <span id="tm" class="timer"></span></span></div>
  <div class="bar"><div style="width:${(R.cur + 1) / N * 100}%"></div></div>
  <div class="rbody">
    <div class="rq" id="rq"><p class="stem">${esc(q.st)}</p>
      ${LETTERS.map(L => `<div class="${optCls(L)}" ${checked ? '' : `onclick="pick('${L}')"`}><b>${L}</b><span>${esc(optText(q, L))}</span></div>`).join('')}</div>
    <div class="rside">
      <div class="rans"><button class="btn navb" onclick="moveQ(-1)" ${R.cur ? '' : 'disabled'} aria-label="Question précédente">‹</button>
        ${squaresHTML(q, ch, checked)}
        <button class="btn navb ${checked && !last ? 'pri' : ''}" onclick="moveQ(1)" ${last ? 'disabled' : ''} aria-label="Question suivante">›</button></div>
      <div class="ract">${acts}</div>
      ${rev ? '' : `<div class="rgrid">${gridHTML}</div>`}
    </div>
  </div></div>`;
  if (SHEET === 'corr' && checked) {
    const pts = ch == null ? 0 : ch === q.k ? 1 : -1;
    body += `<div class="sheet" onclick="if(event.target===this)closeSheet()"><div class="sh">
      <div class="shh"><div><h3 style="margin:0">Correction · Q ${R.cur + 1}</h3><span class="tiny muted">Temps de réponse : ${fmt(R.times[qid] || 0)}</span></div>
        <span class="${pts > 0 ? 'ok' : pts < 0 ? 'ko' : 'muted'}" style="font-weight:600">${pts > 0 ? '+1 point' : pts < 0 ? '−1 point' : '0 point (sans réponse)'}</span>
        <button class="shx" onclick="closeSheet()" aria-label="Fermer">✕</button></div>
      <div class="shb">${correctionHTML(q, ch)}</div>
      <div class="shf"><button class="btn sm" onclick="closeSheet()">Fermer</button>
        ${last ? `<button class="btn pri sm grow" onclick="finishRun()">Terminer la séance</button>` : `<button class="btn pri sm grow" onclick="moveQ(1)">Question suivante ›</button>`}</div>
    </div></div>`;
  } else if (SHEET === 'grid' && !rev) {
    body += `<div class="sheet" onclick="if(event.target===this)closeSheet()"><div class="sh">
      <div class="shh"><h3 style="margin:0">Navigation</h3><button class="shx" onclick="closeSheet()" aria-label="Fermer">✕</button></div>
      <div class="shb">${gridHTML}</div></div></div>`;
  }
  const old = $('.runv'), keep = old && old.dataset.q === String(qid) ? old.scrollTop : 0;
  app(body); paintTimer(); fitRun();
  const nv = $('.runv'); if (nv) { nv.dataset.q = qid; nv.scrollTop = keep; }
}
function openSheet(k) { SHEET = k; drawRun(); }
function closeSheet() { SHEET = null; drawRun(); }
/* Taille du texte dynamique : la plus grande taille (21 px max) qui fait tenir question, options et réponse dans l'écran ;
   si même 15 px ne suffit pas (question longue), on garde 15 px et l'écran défile */
function fitRun() {
  const el = $('#rq'); if (!el) return;
  const wide = innerWidth >= 900, box = wide ? el : el.closest('.runv');
  let f = wide ? 17 : 21; const min = wide ? 12.5 : 15;
  el.style.fontSize = f + 'px';
  while (box.scrollHeight > box.clientHeight + 1 && f > min) { f -= 0.5; el.style.fontSize = f + 'px'; }
}
window.addEventListener('resize', () => { if (RUN && route().name === 'run') fitRun(); });
document.addEventListener('keydown', e => {
  if (!RUN || route().name !== 'run' || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toUpperCase();
  if (SHEET && k === 'ESCAPE') closeSheet();
  else if (!SHEET && LETTERS.includes(k)) pick(k);
  else if (k === 'ARROWRIGHT') moveQ(1);
  else if (k === 'ARROWLEFT') moveQ(-1);
});
function pick(L) {
  const qid = RUN.qids[RUN.cur];
  if (RUN.mode === 'rev' && RUN.checked[qid]) return;
  if (RUN.ans[qid] === L) delete RUN.ans[qid]; else RUN.ans[qid] = L;
  setKV('run', RUN); drawRun();
}
function moveQ(d) { SHEET = null; RUN.cur = Math.max(0, Math.min(RUN.qids.length - 1, RUN.cur + d)); setKV('run', RUN); drawRun(); window.scrollTo(0, 0); }
function jumpQ(i) { SHEET = null; RUN.cur = i; setKV('run', RUN); drawRun(); window.scrollTo(0, 0); }
function toggleFlag() { const q = RUN.qids[RUN.cur]; if (RUN.flags[q]) delete RUN.flags[q]; else RUN.flags[q] = 1; setKV('run', RUN); drawRun(); }
function pauseRun() { SHEET = null; setKV('run', RUN, true); go('home'); }
function checkRev() {
  const qid = RUN.qids[RUN.cur], q = QI[qid], c = RUN.ans[qid] || null;
  RUN.checked[qid] = 1;
  addEvent('answer', { q: qid, c, ok: c === q.k, mode: 'rev', sess: RUN.sess, t: RUN.times[qid] || 0 });
  SHEET = 'corr'; setKV('run', RUN, true); drawRun();
}
function confirmFinish() {
  const N = RUN.qids.length, a = Object.keys(RUN.ans).length, f = Object.keys(RUN.flags).length;
  if (confirm(`Remettre la copie ?\n${a} répondue(s), ${N - a} sans réponse, ${f} marquée(s) « à revoir ».\nTemps restant : ${fmt(RUN.limit - RUN.elapsed)}`)) finishRun();
}
function finishRun(auto) {
  const R = RUN; if (!R) return;
  clearInterval(tick); tick = null;
  let good = 0, bad = 0, blank = 0;
  R.qids.forEach(id => {
    const q = QI[id], c = R.ans[id] || null;
    if (R.mode === 'rev') { if (!R.checked[id]) return; }
    else addEvent('answer', { q: id, c, ok: c === q.k, mode: R.mode, sess: R.sess, t: R.times[id] || 0 });
    if (c == null) blank++; else if (c === q.k) good++; else bad++;
  });
  const n = R.mode === 'rev' ? Object.keys(R.checked).length : R.qids.length;
  if (R.mode === 'rev' && n === 0) { RUN = null; setKV('run', null, true); return go('home'); }
  const ev = addEvent('session', {
    sess: R.sess, mode: R.mode, ep: R.ep, title: R.title, n, good, bad, blank, score: good - bad,
    elapsed: R.elapsed, limit: R.mode === 'rev' ? n * SEC_PER_Q : R.limit, auto: !!auto, started: R.started,
    qids: R.mode === 'rev' ? R.qids.filter(id => R.checked[id]) : R.qids, ans: R.ans, times: R.times, flags: R.flags
  });
  RUN = null; setKV('run', null, true); scheduleSync(0);
  go('report', ev.payload.sess);
}

/* ---------- correction ---------- */
function correctionHTML(q, ch) {
  const x = q.x || {}, P = x.p || {};
  const items = LETTERS.map(L => {
    const isK = L === q.k, isC = L === ch;
    const tags = (isK ? '<span class="tag g">Bonne réponse</span>' : '') + (isC && !isK ? '<span class="tag r">Votre réponse</span>' : '') +
      (isC && isK ? '<span class="tag g">Votre réponse</span>' : '') +
      (!isK && P[L] ? `<span class="tag ${isC ? 'r' : ''}">Piège ${esc(P[L])} : ${esc(S.bank.meta.pieges[P[L]] || '')}</span>` : '');
    const w = x[L] || (isK ? '' : 'Explication en cours de rédaction.');
    return `<div class="ex ${isK ? 'good' : isC ? 'bad' : ''}"><div class="h">${L}${tags}</div>
      <div class="o">${esc(optText(q, L))}</div>${w ? `<div class="w">${esc(w)}</div>` : ''}</div>`;
  }).join('');
  const c = S.bank.meta.cours[q.th];
  return items + `<p class="tiny" style="color:var(--blue);margin:6px 0 0">Cours ${esc(q.th.replace('T0', 'T'))} : ${esc(c)}${x.ref ? ', ' + esc(x.ref) : ''}</p>`;
}

/* ---------- révision ---------- */
let REVF = LS.get('revf2', { th: '', ty: '', src: 'all', n: 20 });
function viewRevSetup() {
  const M = S.bank.meta, st = srsState();
  const due = Object.values(st).filter(s => s.due).length, wrong = Object.values(st).filter(s => s.wrong).length;
  const offs = Object.entries(M.themes).sort((a, b) => a[1][0] - b[1][0]);
  app(`${backBtn()}<h1>Révision</h1>
  <p class="muted small">Correction immédiate après chaque question. Chronomètre de ${SEC_PER_Q} s par question, comme à l'examen.</p>
  <div class="card">
    <label>Thème</label><select id="rth"><option value="">Tous les thèmes</option>${offs.map(([k, v]) => `<option value="${v[0]}" ${REVF.th == v[0] ? 'selected' : ''}>${v[0]}. ${esc(v[1])}</option>`).join('')}</select>
    <label>Type de question</label><select id="rty"><option value="">Tous les types</option>${Object.entries(M.types).filter(t => t[0]).map(([k, v]) => `<option value="${k}" ${REVF.ty === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
    <label>Questions</label><select id="rsrc">
      <option value="all">Toutes les questions</option>
      <option value="due">Erreurs à revoir aujourd'hui (${due})</option>
      <option value="wrong">Toutes mes erreurs (${wrong})</option>
      <option value="new">Jamais vues</option>
      ${[1, 2, 3, 4, 5, 6].map(n => `<option value="ep${n}">${esc(M.epreuves[n])} uniquement</option>`).join('')}
    </select>
    <label>Nombre de questions</label><select id="rn">${[10, 20, 30, 50].map(n => `<option ${REVF.n == n ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <div style="height:16px"></div><button class="btn pri full" onclick="startRev()">Commencer</button>
    <p id="rmsg" class="small" style="color:var(--amber);margin-top:8px"></p>
  </div>`);
  $('#rsrc').value = REVF.src;
}
function startRev() {
  REVF = { th: $('#rth').value, ty: $('#rty').value, src: $('#rsrc').value, n: +$('#rn').value }; LS.set('revf2', REVF);
  const st = srsState();
  let pool = S.bank.q.filter(q => (!REVF.th || q.off == REVF.th) && (!REVF.ty || q.ty === REVF.ty));
  if (REVF.src === 'due') pool = pool.filter(q => st[q.id] && st[q.id].due);
  else if (REVF.src === 'wrong') pool = pool.filter(q => st[q.id] && st[q.id].wrong);
  else if (REVF.src === 'new') pool = pool.filter(q => !st[q.id]);
  else if (REVF.src.startsWith('ep')) pool = pool.filter(q => q.ep === +REVF.src.slice(2));
  if (!pool.length) { $('#rmsg').textContent = 'Aucune question ne correspond à ces critères.'; return; }
  const ids = shuffle(pool).slice(0, REVF.n).map(q => q.id);
  const th = REVF.th ? 'Thème ' + REVF.th : 'Révision';
  newRun('rev', th + ' · ' + ids.length + ' questions', ids);
}

/* ---------- graphiques SVG ---------- */
function radarSVG(series, size) {
  const R = 100, P = (i, r) => { const a = -Math.PI / 2 + i * Math.PI / 6; return [(r * Math.cos(a)).toFixed(1), (r * Math.sin(a)).toFixed(1)]; };
  let h = `<svg viewBox="-135 -128 270 256" width="100%" style="max-width:${size || 380}px;display:block;margin:0 auto" role="img" aria-label="Radar des 12 thèmes">`;
  for (let k = 1; k <= 5; k++) h += `<polygon points="${[...Array(12)].map((_, i) => P(i, k * 20).join(',')).join(' ')}" fill="none" stroke="#3a4868" stroke-width=".7"/>`;
  for (let i = 0; i < 12; i++) { const p = P(i, R), t = P(i, 116); h += `<line x1="0" y1="0" x2="${p[0]}" y2="${p[1]}" stroke="#3a4868" stroke-width=".7"/><text x="${t[0]}" y="${t[1]}" font-size="11" fill="#7d8aa6" text-anchor="middle" dominant-baseline="central">${i + 1}</text>`; }
  series.forEach(s => {
    h += `<polygon points="${s.v.map((x, i) => P(i, Math.max(2, Math.min(100, x))).join(',')).join(' ')}" fill="${s.c}" fill-opacity="${s.fo == null ? .22 : s.fo}" stroke="${s.c}" stroke-width="1.8" ${s.dash ? 'stroke-dasharray="4 3"' : ''}/>`;
  });
  return h + '</svg>';
}
function lineChart(pts, o) {
  // pts : [{x:label, y, c}] ; o : {min,max,ref,refLabel,unit}
  if (!pts.length) return '<p class="small muted">Pas encore de données.</p>';
  const W = 380, H = 190, L = 34, B = 24, T = 10, Rr = 10, min = o.min, max = o.max;
  const xs = i => L + (pts.length === 1 ? (W - L - Rr) / 2 : i * (W - L - Rr) / (pts.length - 1));
  const ys = v => T + (H - T - B) * (1 - (Math.max(min, Math.min(max, v)) - min) / (max - min));
  let h = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">`;
  o.ticks.forEach(t => h += `<line x1="${L}" x2="${W - Rr}" y1="${ys(t)}" y2="${ys(t)}" stroke="#243150"/><text x="${L - 6}" y="${ys(t)}" font-size="11" fill="#7d8aa6" text-anchor="end" dominant-baseline="central">${t}${o.unit || ''}</text>`);
  if (o.ref != null) h += `<line x1="${L}" x2="${W - Rr}" y1="${ys(o.ref)}" y2="${ys(o.ref)}" stroke="#f0a030" stroke-dasharray="5 4"/><text x="${W - Rr}" y="${ys(o.ref) - 6}" font-size="11" fill="#f0a030" text-anchor="end">${o.refLabel}</text>`;
  if (o.bars) {
    const bw = Math.min(26, (W - L - Rr) / pts.length * 0.6);
    pts.forEach((p, i) => { const x = pts.length === 1 ? xs(i) : L + (i + .5) * (W - L - Rr) / pts.length; h += `<rect x="${x - bw / 2}" y="${Math.min(ys(p.y), ys(0))}" width="${bw}" height="${Math.abs(ys(0) - ys(p.y))}" rx="3" fill="${p.c || '#2f8fe0'}"><title>${esc(p.x)} : ${p.y}${o.unit || ''}</title></rect>`; });
  } else {
    h += `<polyline fill="none" stroke="#2f8fe0" stroke-width="2.2" points="${pts.map((p, i) => xs(i) + ',' + ys(p.y)).join(' ')}"/>`;
    pts.forEach((p, i) => h += `<circle cx="${xs(i)}" cy="${ys(p.y)}" r="4" fill="${p.c || '#2f8fe0'}"><title>${esc(p.x)} : ${p.y}${o.unit || ''}</title></circle>`);
  }
  const step = Math.ceil(pts.length / 8);
  pts.forEach((p, i) => { if (i % step === 0 || i === pts.length - 1) { const x = o.bars ? (pts.length === 1 ? xs(i) : L + (i + .5) * (W - L - Rr) / pts.length) : xs(i); h += `<text x="${x}" y="${H - 8}" font-size="10" fill="#7d8aa6" text-anchor="middle">${esc(p.x)}</text>`; } });
  return h + '</svg>';
}

/* ---------- relevé par thème ---------- */
function themeRows(T) {
  const M = S.bank.meta, names = {};
  Object.values(M.themes).forEach(v => names[v[0]] = v[1]);
  return [...Array(12)].map((_, i) => {
    const t = T[i + 1], lv = LEVELS[t.lv];
    return `<div class="trow"><div class="row" style="align-items:flex-start"><span class="num">${i + 1}</span><span>${esc(names[i + 1])}
      <br><span class="tiny muted">${t.n ? `${t.good} bonnes · ${t.bad} erreurs · ${t.blank} sans réponse · net ${t.net} %` : 'aucune réponse'}</span></span></div>
      <span class="badge ${lv[1]}">${lv[0]}</span></div>`;
  }).join('');
}
function prioritiesHTML(T) {
  const M = S.bank.meta, names = {};
  Object.values(M.themes).forEach(v => names[v[0]] = v[1]);
  const pr = Object.entries(T).filter(([k, t]) => t.n >= 3 && t.lv !== 'b').sort((a, b) => a[1].net - b[1].net).slice(0, 3);
  if (!pr.length) return '';
  return `<div class="card"><h2>Thèmes à travailler en priorité</h2><ol style="margin:0;padding-left:22px;line-height:1.7">${pr.map(([k]) => `<li>${esc(names[k])}</li>`).join('')}</ol>
    <button class="btn sm" style="margin-top:10px" onclick="revTheme(${pr[0][0]})">Réviser le thème ${pr[0][0]} maintenant</button></div>`;
}
function revTheme(n) { REVF = { th: String(n), ty: '', src: 'all', n: 20 }; LS.set('revf2', REVF); go('rev'); }
function releveHTML(T, subtitle, compare) {
  const series = [];
  if (compare) series.push({ v: [...Array(12)].map((_, i) => Math.max(0, compare[i + 1].net)), c: '#9aa7c0', fo: 0, dash: true });
  series.push({ v: [...Array(12)].map((_, i) => Math.max(0, T[i + 1].net)), c: '#2f8fe0' });
  return `<h1>Relevé par thème</h1><p class="muted">${esc(S.sess.username)} — ${subtitle}</p>
  <div class="card"><p>Ce relevé indique, pour chaque thème de l'épreuve, votre niveau de maîtrise. Les thèmes « À renforcer » et « À consolider » sont ceux où un effort de préparation vous sera le plus profitable. Bonne préparation !</p></div>
  <div class="card">${radarSVG(series)}
    <p class="small muted" style="text-align:center;margin-top:8px">Plus la surface s'étend vers l'extérieur, plus le thème est maîtrisé. Les numéros renvoient au tableau ci-dessous.</p>
    ${compare ? '<div class="legend" style="justify-content:center"><span><i style="background:#2f8fe0"></i>actuel</span><span><i style="background:#9aa7c0"></i>comparaison</span></div>' : ''}</div>
  <div class="card"><h2>Niveau par thème</h2>${themeRows(T)}
    <p class="tiny muted" style="margin-top:8px">Score net du thème = (bonnes − erreurs) / questions. Moins de 40 % : à renforcer ; 40 à 59 % : à consolider ; 60 à 79 % : acquis ; 80 % et plus : bien maîtrisé.</p></div>
  ${prioritiesHTML(T)}`;
}
function viewReleve(arg) {
  const ex = exams();
  const sel = arg || 'cumul';
  let T, sub, cmp = null;
  if (sel === 'cumul') {
    T = themeStats(answers().map(e => Object.assign({ ts: e.ts }, e.payload)), true);
    sub = 'relevé cumulé au ' + fmtDate(new Date().toISOString()) + ' (toutes séances, les plus récentes comptent davantage)';
  } else {
    const e = S.events.find(x => x.kind === 'session' && x.payload.sess === sel); if (!e) return go('releve');
    T = themeStats(sessAnswers(e), false);
    sub = 'épreuve ' + e.payload.title + ' · ' + fmtDate(e.ts);
    const i = ex.findIndex(x => x.payload.sess === sel);
    if (i > 0) cmp = themeStats(sessAnswers(ex[i - 1]), false);
  }
  app(`${backBtn()}
  <div class="row wrap" style="margin-bottom:8px"><select style="flex:1" onchange="go('releve', this.value)">
    <option value="cumul">Relevé cumulé (toutes les séances)</option>
    ${ex.slice().reverse().map(e => `<option value="${e.payload.sess}" ${sel === e.payload.sess ? 'selected' : ''}>${esc(e.payload.title)} · ${fmtDate(e.ts)} · ${e.payload.score} / ${e.payload.n}</option>`).join('')}
  </select><button class="btn sm" onclick="window.print()">Imprimer / PDF</button></div>
  ${releveHTML(T, sub, cmp)}`);
}
function sessAnswers(e) {
  const p = e.payload;
  return p.qids.map(id => ({ q: id, c: p.ans[id] || null, ok: (p.ans[id] || null) === (QI[id] || {}).k, ts: e.ts }));
}

/* ---------- rapport de fin de séance ---------- */
function viewReport(sess) {
  const e = S.events.find(x => x.kind === 'session' && x.payload.sess === sess);
  if (!e) return go('home');
  const p = e.payload, A = sessAnswers(e), T = themeStats(A, false);
  const quarters = [];
  if (p.mode === 'exam') {
    for (let k = 0; k < 4; k++) {
      const ids = p.qids.slice(k * 25, k * 25 + 25), t = ids.reduce((s, id) => s + (p.times[id] || 0), 0);
      const g = ids.filter(id => p.ans[id] === QI[id].k).length, b = ids.filter(id => p.ans[id] && p.ans[id] !== QI[id].k).length;
      quarters.push({ k, t, net: g - b });
    }
  }
  const wrong = p.qids.filter(id => p.ans[id] && p.ans[id] !== QI[id].k), blank = p.qids.filter(id => !p.ans[id]);
  const avg = p.n ? p.elapsed / p.n : 0;
  const types = {};
  A.forEach(a => { const ty = QI[a.q].ty; if (!ty) return; const t = types[ty] || (types[ty] = { n: 0, net: 0 }); t.n++; t.net += a.c == null ? 0 : a.ok ? 1 : -1; });
  app(`${backBtn()}
  <h1>Résultat</h1><p class="muted">${esc(S.sess.username)} — ${esc(p.title)} · ${fmtDate(e.ts)}</p>
  <div class="card"><div class="grid2">
    <div class="kpi"><div class="l">Note nette</div><div class="v">${p.score} / ${p.n}</div></div>
    <div class="kpi"><div class="l">Bonnes / erreurs / vides</div><div class="v"><span class="ok">${p.good}</span> / <span class="ko">${p.bad}</span> / ${p.blank}</div></div>
    <div class="kpi"><div class="l">Temps utilisé</div><div class="v">${fmt(p.elapsed)}</div><div class="tiny muted">sur ${fmt(p.limit)}${p.auto ? ' · remise automatique' : ''}</div></div>
    <div class="kpi"><div class="l">Temps moyen / question</div><div class="v ${avg > SEC_PER_Q ? 'wn' : ''}">${Math.round(avg)} s</div><div class="tiny muted">repère ${SEC_PER_Q} s</div></div>
  </div>
  ${p.elapsed > p.limit ? `<p class="small wn" style="margin-top:10px">Dépassement de ${fmt(p.elapsed - p.limit)} par rapport au temps de l'examen.</p>` : ''}</div>
  ${quarters.length ? `<div class="card"><h2>Gestion du temps par quart d'épreuve</h2>
    ${lineChart(quarters.map(q => ({ x: 'Q' + (q.k * 25 + 1) + '–' + (q.k * 25 + 25), y: Math.round(q.t / 60), c: q.t > 1800 ? '#f0a030' : '#2fb36a' })), { min: 0, max: Math.max(40, ...quarters.map(q => Math.ceil(q.t / 60) + 5)), ticks: [0, 10, 20, 30, 40], ref: 30, refLabel: 'repère 30 min', unit: ' min', bars: true })}
    <table class="t" style="margin-top:8px"><tr><th>Quart</th><th>Temps</th><th>Note nette</th></tr>${quarters.map(q => `<tr><td>Q${q.k * 25 + 1}–${q.k * 25 + 25}</td><td class="${q.t > 1800 ? 'wn' : ''}">${fmtMin(q.t)}</td><td>${q.net}</td></tr>`).join('')}</table></div>` : ''}
  ${Object.keys(types).length ? `<div class="card"><h2>Par type de question</h2><table class="t"><tr><th>Type</th><th>Questions</th><th>Note nette</th></tr>
    ${Object.entries(types).map(([k, t]) => `<tr><td>${esc(S.bank.meta.types[k])}</td><td>${t.n}</td><td>${t.net}</td></tr>`).join('')}</table></div>` : ''}
  ${releveHTML(T, esc(p.title) + ' · ' + fmtDate(e.ts)).replace('<h1>Relevé par thème</h1>', '<h1 style="margin-top:20px">Relevé par thème</h1>')}
  <div class="card"><h2>Corrections</h2>
    <details><summary>Questions ratées (${wrong.length})</summary>${wrong.map(id => qCorr(id, p)).join('')}</details>
    <details><summary>Questions sans réponse (${blank.length})</summary>${blank.map(id => qCorr(id, p)).join('')}</details>
    <details><summary>Toutes les questions (${p.qids.length})</summary>${p.qids.map(id => qCorr(id, p)).join('')}</details>
  </div>`);
}
function qCorr(id, p) {
  const q = QI[id], c = p.ans[id] || null, i = p.qids.indexOf(id) + 1;
  return `<div style="border-top:1px solid var(--line);padding-top:12px;margin-top:12px"><p class="small muted" style="margin:0">Question ${i} · thème ${q.off} · ${fmt(p.times[id] || 0)}</p>
    <p style="font-weight:600;margin:4px 0">${esc(q.st)}</p>${squaresHTML(q, c, true, true)}<div style="height:10px"></div>${correctionHTML(q, c)}</div>`;
}

/* ---------- tableau de bord ---------- */
function viewDash() {
  const ss = S.events.filter(e => e.kind === 'session');
  const ex = ss.filter(e => e.payload.mode === 'exam');
  const A = answers();
  const st = srsState(), boxes = [0, 0, 0, 0, 0, 0]; Object.values(st).forEach(s => boxes[s.box]++);
  // temps vs réussite
  const bins = [[0, 36, '≤ 36 s'], [36, 72, '37–72 s'], [72, 120, '73–120 s'], [120, 1e9, '> 120 s']].map(([a, b, l]) => {
    const xs = A.filter(e => e.payload.c && e.payload.t > a && e.payload.t <= b); return { l, n: xs.length, ok: xs.filter(e => e.payload.ok).length };
  });
  const last30 = ss.slice(-30);
  const inTime = ex.filter(e => e.payload.elapsed <= e.payload.limit && !e.payload.auto).length;
  app(`${backBtn()}<h1>Tableau de bord</h1><p class="muted">${esc(S.sess.username)}</p>
  <div class="grid2" style="margin-bottom:14px">
    <div class="kpi"><div class="l">Examens passés</div><div class="v">${ex.length}</div></div>
    <div class="kpi"><div class="l">Meilleure note (examen)</div><div class="v">${ex.length ? Math.max(...ex.map(e => e.payload.score)) : '–'}</div></div>
    <div class="kpi"><div class="l">Examens finis dans les 2 h</div><div class="v">${ex.length ? inTime + ' / ' + ex.length : '–'}</div></div>
    <div class="kpi"><div class="l">Réussite globale (réponses données)</div><div class="v">${(n => n ? Math.round(A.filter(e => e.payload.c && e.payload.ok).length / n * 100) + ' %' : '–')(A.filter(e => e.payload.c).length)}</div><div class="tiny muted">${A.length} réponse(s) enregistrée(s)</div></div>
  </div>
  <div class="card"><h2>Évolution de la note nette (examens)</h2>
    ${lineChart(ex.map(e => ({ x: fmtDate(e.ts).slice(0, 5), y: e.payload.score })), { min: -20, max: 100, ticks: [0, 25, 50, 75, 100], ref: 50, refLabel: 'repère 50' })}</div>
  <div class="card"><h2>Gestion du temps : secondes par question</h2>
    <p class="small muted">Chaque barre est une séance (examen, sprint ou révision). Vert : dans le rythme de l'examen (${SEC_PER_Q} s). Orange : trop lent.</p>
    ${lineChart(last30.map(e => { const v = Math.round(e.payload.elapsed / Math.max(1, e.payload.n)); return { x: fmtDate(e.ts).slice(0, 5), y: v, c: v > SEC_PER_Q ? '#f0a030' : '#2fb36a' }; }), { min: 0, max: Math.max(120, ...last30.map(e => Math.round(e.payload.elapsed / Math.max(1, e.payload.n)) + 10)), ticks: [0, 36, 72, 108], ref: SEC_PER_Q, refLabel: 'repère 72 s', unit: ' s', bars: true })}
    <div class="legend"><span><i style="background:#2fb36a"></i>dans le rythme</span><span><i style="background:#f0a030"></i>trop lent</span></div></div>
  ${ex.length ? `<div class="card"><h2>Temps par quart d'épreuve (examens)</h2><table class="t"><tr><th>Date</th><th>Épreuve</th><th>Q1–25</th><th>Q26–50</th><th>Q51–75</th><th>Q76–100</th><th>Reste</th></tr>
    ${ex.slice(-8).reverse().map(e => { const p = e.payload; const q = [0, 1, 2, 3].map(k => p.qids.slice(k * 25, k * 25 + 25).reduce((s, id) => s + (p.times[id] || 0), 0));
      return `<tr><td>${fmtDate(e.ts).slice(0, 5)}</td><td>${esc(p.ep == 6 ? 'Modèle' : 'Ép. ' + p.ep)}</td>${q.map(t => `<td class="${t > 1800 ? 'wn' : ''}">${Math.round(t / 60)}′</td>`).join('')}<td class="${p.elapsed > p.limit ? 'ko' : 'ok'}">${p.elapsed > p.limit || p.auto ? '0′' : Math.round((p.limit - p.elapsed) / 60) + '′'}</td></tr>`; }).join('')}</table>
    <p class="tiny muted" style="margin-top:6px">Repère : 30 min par quart. En orange : quart trop long.</p></div>` : ''}
  <div class="card"><h2>Temps de réponse et réussite</h2><table class="t"><tr><th>Temps passé</th><th>Réponses</th><th>Taux de bonnes réponses</th></tr>
    ${bins.map(b => `<tr><td>${b.l}</td><td>${b.n}</td><td>${b.n ? Math.round(b.ok / b.n * 100) + ' %' : '–'}</td></tr>`).join('')}</table>
    <p class="tiny muted" style="margin-top:6px">Si le taux baisse fortement au-delà de 120 s, s'attarder ne rapporte pas : marquez la question « à revoir » et passez.</p></div>
  <div class="card"><h2>Répétition espacée</h2><table class="t"><tr><th>Boîte</th>${[1, 2, 3, 4, 5].map(b => `<th>${b}</th>`).join('')}</tr><tr><td>Questions</td>${[1, 2, 3, 4, 5].map(b => `<td>${boxes[b]}</td>`).join('')}</tr></table>
    <p class="tiny muted" style="margin-top:6px">Une erreur renvoie la question en boîte 1 (retour le lendemain), puis 3, 7, 14 et 30 jours après chaque bonne réponse.</p></div>`);
}
function viewHist() {
  const ss = S.events.filter(e => e.kind === 'session').slice().reverse();
  const lab = { exam: 'Examen', sprint: 'Sprint', rev: 'Révision' };
  app(`${backBtn()}<h1>Historique</h1>
  ${ss.length ? `<div class="card"><table class="t"><tr><th>Date</th><th>Séance</th><th>Note</th><th>Temps</th></tr>
  ${ss.map(e => { const p = e.payload; return `<tr onclick="go('report','${p.sess}')" style="cursor:pointer"><td>${fmtDT(e.ts)}</td><td>${lab[p.mode]} · ${esc(p.title)}</td><td>${p.score} / ${p.n}</td><td class="${p.elapsed > p.limit ? 'wn' : ''}">${fmt(p.elapsed)}</td></tr>`; }).join('')}</table></div>` : '<p class="muted">Aucune séance pour le moment.</p>'}`);
}

/* ---------- démarrage ---------- */
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (RUN) setKV('run', RUN); saveKV(); sync(); } else { sync(); } });
window.addEventListener('online', () => sync());
setInterval(() => sync(), 60000);
// Mise à jour automatique : vérifie une nouvelle version à chaque retour au premier plan,
// puis recharge la page dès qu'elle est installée (sauf pendant une séance : rechargée à la prochaine ouverture)
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  let hadSW = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => { }); });
  }).catch(() => { });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadSW && !RUN) { if (S.sess) saveKV(); location.reload(); }
    hadSW = true;
  });
}
render();
if (S.sess) { sync(); loadBank().then(ch => { if (ch) render(); }).catch(() => { }); }
