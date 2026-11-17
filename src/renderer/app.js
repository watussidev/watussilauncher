'use strict';
/* global api -- exposed by the preload via contextBridge */
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const bg = (url) => (url ? `url("${String(url).replace(/["\\\n]/g, '')}")` : '');
let st = null; let info = null; let packs = []; let current = null; let lastRev = -1;

// ---------- window ----------
const LOGO = { light: '../../assets/logos/vortex-icon.svg', dark: '../../assets/logos/vortex-icon-cream.svg' };
const logoSrc = () => LOGO[document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'];
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  document.querySelectorAll('img[data-logo], .pcard .cover img').forEach((i) => (i.src = logoSrc()));
  $('tb-theme').textContent = t === 'dark' ? '' : ''; // sun / moon glyphs
  $('tb-theme').title = t === 'dark' ? 'Modo claro' : 'Modo oscuro';
}
$('tb-theme').onclick = async () => applyTheme(await api.theme.set(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
$('tb-min').onclick = () => api.win('min');
$('tb-close').onclick = () => api.win('close');

// ---------- views ----------
function show(view) {
  for (const v of ['login', 'home']) $(v).classList.toggle('hidden', v !== view);
  requestAnimationFrame(() => document.body.classList.add('ready'));
}
function page(name) {
  for (const p of ['catalog', 'detail', 'skin', 'settings', 'admin']) $('page-' + p).classList.toggle('hidden', p !== name);
  document.querySelectorAll('.nav').forEach((b) => b.classList.toggle('active', b.dataset.go === name || (name === 'detail' && b.dataset.go === 'catalog')));
  $('hero-bg').classList.toggle('on', name === 'detail' && !!current?.image);
  if (name === 'settings') refreshInfo();
  if (name === 'skin') skinLoad();
  if (name === 'admin') adminLoad();
}
document.querySelectorAll('.nav').forEach((b) => (b.onclick = () => page(b.dataset.go)));

// ---------- state ----------
function render(s) {
  st = s;
  $('nav-admin').classList.toggle('hidden', !s.admin);
  updateHead();
  if (!s.nick && !$('home').classList.contains('hidden')) show('login');
  $('admin-open').classList.toggle('hidden', !!s.admin);
  if (s.revision !== lastRev) { lastRev = s.revision; loadCatalog(); }
  renderDetailAction();
  const mine = !s.activePack || s.activePack === current?.id;
  $('cancel').classList.toggle('hidden', !(s.phase === 'busy' && mine && s.activePack));
  $('p-label').textContent = (mine && s.label) || ' ';
  const det = s.total > 0 && mine;
  $('p-bar').parentElement.classList.toggle('indeterminate', s.phase === 'busy' && mine && !det);
  $('p-bar').style.width = det ? Math.min(100, (s.done / s.total) * 100).toFixed(1) + '%' : (s.phase === 'busy' && mine ? '' : '0');
  $('p-pct').textContent = det && s.phase === 'busy' ? Math.floor((s.done / s.total) * 100) + '%' : '';
  $('error').textContent = (mine && s.error) || '';
  $('cat-note').textContent = s.catalogOffline ? 'Sin conexión: catálogo guardado' : '';
  for (const id of ['change-root', 'cat-refresh', 'd-repair', 'f-publish', 'e-save', 'e-publish', 'e-delete', 'e-cover-btn', 'adm-new']) {
    if ($(id)) $(id).disabled = s.phase !== 'idle' || (id === 'f-publish' && !filesDirty());
  }
  document.querySelectorAll('.cbtn').forEach((b) => (b.disabled = s.phase !== 'idle' || b.dataset.na === '1'));
}
api.onState(render);

// ---------- catalog ----------
function statusOf(p) {
  if (!p.installedVersion) return { text: 'No instalado', cls: '', action: 'INSTALAR' };
  if (p.updateAvailable) return { text: `Actualización ${p.version}`, cls: 'upd', action: 'ACTUALIZAR' };
  return { text: 'Instalado', cls: 'on', action: 'JUGAR' };
}
async function loadCatalog() {
  const r = await api.catalog();
  packs = r.packs;
  const grid = $('cards'); grid.textContent = '';
  $('cat-empty').classList.toggle('hidden', packs.length > 0);
  packs.forEach((p, i) => {
    const s = statusOf(p);
    const c = el('div', 'pcard'); c.tabIndex = 0; c.style.animationDelay = `${i * 50}ms`;
    const cover = el('div', 'cover');
    if (p.image) cover.style.backgroundImage = bg(p.image); else { const im = el('img'); im.src = logoSrc(); im.alt = ''; cover.append(im); }
    const body = el('div', 'body');
    body.append(el('h3', null, p.name), el('p', 'desc', p.description || ''));
    const chips = el('div', 'chips');
    if (!p.inCatalog) chips.append(el('span', 'chip', 'Guardado en este PC'));
    else if (!p.published) chips.append(el('span', 'chip draft', 'Borrador'));
    if (p.version) chips.append(el('span', 'chip', `v${p.version}`));
    if (p.minecraft) chips.append(el('span', 'chip', `MC ${p.minecraft}`));
    if (p.loader) chips.append(el('span', 'chip', loaderChip(p)));
    if (p.mods != null) chips.append(el('span', 'chip', `${p.mods} mods`));
    body.append(chips);
    const foot = el('div', 'foot');
    foot.append(el('span', 'chip ' + s.cls, s.text));
    const b = el('button', 'btn primary cbtn', s.action);
    b.dataset.na = !p.available && !p.installedVersion ? '1' : '';
    if (b.dataset.na) b.title = 'Este modpack todavía no tiene archivos publicados';
    b.disabled = !st || st.phase !== 'idle' || !!b.dataset.na;
    b.onclick = (ev) => { ev.stopPropagation(); openDetail(p.id); doAction(p); };
    foot.append(b); body.append(foot);
    c.append(cover, body);
    c.onclick = () => openDetail(p.id);
    c.onkeydown = (ev) => { if (ev.key === 'Enter') openDetail(p.id); };
    grid.append(c);
  });
  if (current) { current = packs.find((p) => p.id === current.id) || null; if (current) fillDetail(); else page('catalog'); }
}
function doAction(p) { return p.installedVersion && !p.updateAvailable ? api.play(p.id) : (p.installedVersion ? api.play(p.id) : api.install(p.id)); }
$('cat-refresh').onclick = () => api.refreshCatalog();

// ---------- detail ----------
function openDetail(id) {
  current = packs.find((p) => p.id === id);
  if (!current) return;
  api.selectPack(id);
  fillDetail();
  page('detail');
}
function fillDetail() {
  const p = current;
  $('d-name').textContent = p.name;
  $('d-desc').textContent = p.description || '';
  $('d-state').textContent = !p.inCatalog ? 'Guardado en este PC' : p.published ? 'Modpack' : 'Borrador (solo administrador)';
  const chips = $('d-chips'); chips.textContent = '';
  const s = statusOf(p);
  chips.append(el('span', 'chip ' + s.cls, p.installedVersion ? `${s.text} · v${p.installedVersion}` : s.text));
  for (const [k, v] of [['Versión', p.version], ['Minecraft', p.minecraft], ['Mods', p.mods]]) if (v != null) chips.append(el('span', 'chip', `${k} ${v}`));
  if (p.loader) chips.append(el('span', 'chip', loaderChip(p)));
  $('hero-bg').style.backgroundImage = bg(p.image);
  $('hero-bg').classList.toggle('on', !!p.image && !$('page-detail').classList.contains('hidden'));
  $('d-open').disabled = !p.installedVersion;
  renderDetailAction();
}
function renderDetailAction() {
  if (!current || !st) return;
  const s = statusOf(current);
  const playingThis = st.phase === 'playing' && st.activePack === current.id;
  $('d-action').textContent = playingThis ? 'JUGANDO' : (st.phase === 'busy' && st.activePack === current.id ? 'PREPARANDO…' : s.action);
  $('d-action').disabled = st.phase !== 'idle' || !st.nick || (!current.available && !current.installedVersion);
  $('d-repair').disabled = st.phase !== 'idle' || !current.installedVersion;
}
$('d-action').onclick = () => doAction(current);
$('d-repair').onclick = () => api.repair(current.id);
$('d-open').onclick = () => api.openPack(current.id);
$('detail-back').onclick = () => page('catalog');
$('cancel').onclick = () => api.cancel();

// ---------- login ----------
/** Live nick check; reveals the password field for staff-protected nicks. */
function nickField(input, pw, errEl) {
  input.addEventListener('input', async () => {
    const n = input.value.trim();
    errEl.textContent = n ? (await api.validateNick(n)) || '' : '';
    pw.classList.toggle('hidden', !(n && (await api.nickLocked(n))));
  });
}
nickField($('nick'), $('nick-pw'), $('nick-err'));
$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const err = await api.login($('nick').value.trim(), $('nick-pw').value || undefined);
  $('nick-pw').value = '';
  if (err) { $('nick-err').textContent = err; return; }
  document.body.classList.remove('ready');
  show('home');
};
$('logout').onclick = () => openAccounts();

// ---------- accounts (top bar) ----------
let headFor = null;
async function updateHead(force) {
  const nick = st?.nick;
  $('acct').classList.toggle('hidden', !nick);
  if (!nick || (!force && headFor === nick)) return;
  headFor = nick;
  $('acct-name').textContent = nick;
  const act = (await api.skin.list()).find((s) => s.active);
  const c = $('acct-head');
  if (act) return drawSkin(c, act, 1, true);
  const g = c.getContext('2d'); // no skin yet: a plain face in the brand colour
  g.fillStyle = '#6C606A'; g.fillRect(0, 0, 8, 8); g.fillStyle = '#2E1F2C'; g.fillRect(1, 4, 2, 1); g.fillRect(5, 4, 2, 1);
}
let renaming = null;
function setRenaming(n) {
  renaming = n;
  $('ma-label').textContent = n ? `Nuevo nombre para ${n}` : 'Agregar cuenta';
  $('ma-go').textContent = n ? 'Cambiar nombre' : 'Agregar';
  $('ma-cancel-rename').classList.toggle('hidden', !n);
  $('ma-nick').value = n || ''; $('ma-pw').value = ''; $('ma-pw').classList.add('hidden'); $('ma-err').textContent = '';
  if (n) $('ma-nick').focus();
}
async function accountsLoad() {
  const { accounts, active } = await api.accounts.list();
  const list = $('ma-list'); list.replaceChildren();
  for (const a of accounts) {
    const row = el('div', 'acct-row' + (a === active ? ' active' : ''));
    const pick = el('button', 'acct-pick', a); pick.title = a === active ? 'Cuenta en uso' : 'Usar esta cuenta';
    pick.onclick = async () => { await api.accounts.use(a); accountsLoad(); };
    const ren = el('button', 'btn ghost icon', ''); ren.title = 'Cambiar nombre'; ren.onclick = () => setRenaming(a);
    const del = el('button', 'btn ghost icon', ''); del.title = 'Quitar cuenta';
    del.onclick = async () => {
      if (!confirm(`¿Quitar la cuenta "${a}" de este launcher? Sus mundos y modpacks no se borran.`)) return;
      await api.accounts.remove(a);
      const s = await api.state();
      if (!s.nick) { closeModal('m-acct'); document.body.classList.remove('ready'); $('nick').value = ''; show('login'); } else accountsLoad();
    };
    row.append(pick, ren, del); list.append(row);
  }
}
function openAccounts() { setRenaming(null); accountsLoad(); openModal('m-acct'); }
$('acct').onclick = openAccounts;
$('ma-close').onclick = () => closeModal('m-acct');
$('ma-cancel-rename').onclick = () => setRenaming(null);
nickField($('ma-nick'), $('ma-pw'), $('ma-err'));
$('ma-form').onsubmit = async (e) => {
  e.preventDefault();
  const err = await api.login($('ma-nick').value.trim(), $('ma-pw').value || undefined, renaming || undefined);
  $('ma-pw').value = '';
  if (err) { $('ma-err').textContent = err; return; }
  setRenaming(null); accountsLoad();
};

// ---------- settings ----------
async function refreshInfo() {
  info = await api.info();
  $('set-nick').textContent = st?.nick || '—';
  $('set-root').textContent = info.root;
  $('set-java').textContent = info.java;
  $('set-ver').textContent = 'v' + info.launcherVersion;
  const r = $('ram'); r.min = info.minRamMb; r.max = info.maxRamMb; r.value = info.ramMb;
  $('ram-val').textContent = (info.ramMb / 1024).toFixed(1) + ' GB';
  $('ram-hint').textContent = `Tu PC tiene ${(info.totalRamMb / 1024).toFixed(1)} GB. Se reservan 2 GB para Windows. Recomendado: 4–8 GB.`;
}
$('ram').oninput = () => ($('ram-val').textContent = ($('ram').value / 1024).toFixed(1) + ' GB');
$('ram').onchange = async () => { const r = await api.setRam(Number($('ram').value)); $('ram').value = r.mb; $('ram-val').textContent = (r.mb / 1024).toFixed(1) + ' GB'; };
document.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => api.open(b.dataset.open)));
$('change-root').onclick = async () => { const err = await api.changeRoot(); if (err) alert(err); };

// ---------- skin ----------
/** Front view: [srcX, srcY, w, h, dstX, dstY] in skin pixels (base layer, then overlay). */
function skinParts(slim) {
  const a = slim ? 3 : 4;
  return [
    [8, 8, 8, 8, 4, 0], [20, 20, 8, 12, 4, 8], [44, 20, a, 12, 4 - a, 8], [36, 52, a, 12, 12, 8], [4, 20, 4, 12, 4, 20], [20, 52, 4, 12, 8, 20],
    [40, 8, 8, 8, 4, 0], [20, 36, 8, 12, 4, 8], [44, 36, a, 12, 4 - a, 8], [52, 52, a, 12, 12, 8], [4, 36, 4, 12, 4, 20], [4, 52, 4, 12, 8, 20],
  ];
}
function drawSkin(canvas, s, k, headOnly) {
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height); g.imageSmoothingEnabled = false;
  if (!s) return;
  const img = new Image();
  img.onload = () => {
    const parts = headOnly ? [[8, 8, 8, 8, 0, 0], [40, 8, 8, 8, 0, 0]] : skinParts(s.slim);
    for (const [sx, sy, w, h, dx, dy] of parts) g.drawImage(img, sx, sy, w, h, dx * k, dy * k, w * k, h * k);
  };
  img.src = s.dataUrl;
}
let skins = []; let dragId = null; let unmount3d = null; let shown3d = null;
function skinErr(e) { $('skin-err').textContent = e ? String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : ''; }
async function skinCall(fn) { try { skinErr(await fn()); } catch (e) { skinErr(e); } await skinLoad(); }
async function skinLoad() {
  skins = await api.skin.list();
  const act = skins.find((s) => s.active);
  const key = act ? act.id + act.slim + act.dataUrl.length : '';
  if (key !== shown3d) { unmount3d?.(); unmount3d = act ? Skin3D.mount($('skin-3d'), act.dataUrl, act.slim) : null; shown3d = key; }
  $('skin-active-name').textContent = act ? act.name : '';
  updateHead(true);
  $('skin-empty').classList.toggle('hidden', !!act);
  $('skin-list-empty').classList.toggle('hidden', skins.length > 0);
  const list = $('skin-list'); list.replaceChildren();
  for (const s of skins) {
    const it = el('div', 'skin-item' + (s.active ? ' active' : ''));
    it.draggable = true;
    it.ondragstart = (e) => { dragId = s.id; it.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; };
    it.ondragend = () => { dragId = null; it.classList.remove('dragging'); };
    it.ondragover = (e) => {
      e.preventDefault();
      const d = list.querySelector('.dragging'); if (!d || d === it) return;
      const r = it.getBoundingClientRect();
      list.insertBefore(d, e.clientY < r.top + r.height / 2 ? it : it.nextSibling);
    };
    it.ondrop = (e) => { e.preventDefault(); skinCall(() => api.skin.reorder([...list.children].map((c) => c.dataset.id))); };
    it.dataset.id = s.id;
    const grip = el('span', 'grip', '\u2807'); grip.title = 'Arrastrar para ordenar';
    const head = el('canvas'); head.width = head.height = 40; drawSkin(head, s, 5, true);
    const name = el('input'); name.value = s.name; name.maxLength = 32; name.setAttribute('aria-label', 'Nombre de la skin');
    name.onchange = () => skinCall(() => api.skin.rename(s.id, name.value));
    name.onkeydown = (e) => { if (e.key === 'Enter') name.blur(); };
    const slim = el('label', 'inline small'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = s.slim;
    cb.onchange = () => skinCall(() => api.skin.slim(s.id, cb.checked)); slim.append(cb, ' Brazos finos');
    const use = el('button', 'btn ' + (s.active ? 'ghost' : 'primary'), s.active ? 'En uso' : 'Usar');
    use.onclick = () => skinCall(() => api.skin.use(s.active ? null : s.id));
    use.title = s.active ? 'Dejar de usarla (vuelve la de Minecraft)' : 'Usar esta skin';
    const del = el('button', 'btn danger', 'Borrar');
    del.onclick = () => { if (confirm(`¿Borrar la skin "${s.name}"?`)) skinCall(() => api.skin.remove(s.id)); };
    it.append(grip, head, name, slim, use, del);
    list.append(it);
  }
}
$('skin-add').onclick = () => skinCall(() => api.skin.add());

// ---------- modals ----------
function openModal(id) { $(id).classList.remove('hidden', 'closing'); }
function closeModal(id) { $(id).classList.add('closing'); setTimeout(() => $(id).classList.add('hidden'), 180); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') for (const m of ['m-login', 'm-create', 'm-acct', 'm-delete']) if (!$(m).classList.contains('hidden')) closeModal(m); });

// admin login
$('admin-open').onclick = () => { $('ml-err').textContent = ''; $('ml-code-box').classList.add('hidden'); $('ml-start').classList.remove('hidden'); openModal('m-login'); };
$('ml-close').onclick = () => { api.cancel(); closeModal('m-login'); };
$('ml-start').onclick = async () => {
  $('ml-err').textContent = '';
  const r = await api.admin.deviceStart();
  if (!r.ok) { $('ml-err').textContent = r.error; return; }
  $('ml-code').textContent = r.code;
  $('ml-start').classList.add('hidden');
  $('ml-code-box').classList.remove('hidden');
  api.admin.openVerify();
};
$('ml-verify').onclick = () => api.admin.openVerify();
$('ml-eye').onclick = () => { $('ml-token').type = $('ml-token').type === 'password' ? 'text' : 'password'; };
$('ml-token-go').onclick = async () => {
  $('ml-err').textContent = 'Comprobando…';
  const r = await api.admin.token($('ml-token').value);
  $('ml-token').value = '';
  adminLoginResult(r);
};
api.admin.onResult(adminLoginResult);
function adminLoginResult(r) {
  if (!r.ok) { $('ml-err').textContent = r.error; $('ml-start').classList.remove('hidden'); $('ml-code-box').classList.add('hidden'); return; }
  closeModal('m-login');
  page('admin');
}

// ---------- admin panel ----------
let admPacks = []; let sel = null; let fileState = { current: null, adds: [], removes: new Set() };
const filesDirty = () => fileState.adds.length > 0 || fileState.removes.size > 0 || (sel && ['f-ver', 'f-loader', 'f-mc', 'f-lv', 'f-java'].some((id) => $(id).value.trim() !== ($(id).dataset.orig || '')));
const res = (r) => { $('adm-err').textContent = r && !r.ok ? r.error : ''; return r && r.ok; };

async function adminLoad() {
  if (!st?.admin) { page('catalog'); return; }
  $('adm-user').textContent = st.admin;
  const r = await api.admin.catalog();
  if (!res(r)) return;
  admPacks = r.value;
  const list = $('adm-list'); list.textContent = '';
  if (!admPacks.length) list.append(el('p', 'small muted', 'No hay modpacks. Crea el primero.'));
  for (const p of admPacks) {
    const it = el('div', 'adm-item' + (sel === p.id ? ' sel' : ''));
    const th = el('div', 'thumb'); th.style.backgroundImage = bg(p.image);
    const t = el('div', 't'); t.append(el('b', null, p.name), el('span', 'small muted', `${p.id} · ${p.tag}`));
    it.append(th, t, el('span', 'tag ' + (p.published ? 'pub' : 'draft'), p.published ? 'Publicado' : 'Borrador'));
    it.onclick = () => { sel = p.id; adminLoad(); };
    list.append(it);
  }
  const p = admPacks.find((x) => x.id === sel);
  $('adm-edit').classList.toggle('hidden', !p);
  if (p) await fillEditor(p);
}
async function fillEditor(p) {
  $('e-cover').style.backgroundImage = bg(p.image);
  $('e-cover').classList.toggle('has', !!p.image);
  $('e-status').textContent = p.published ? 'Publicado' : 'Borrador';
  $('e-status').className = 'tag ' + (p.published ? 'pub' : 'draft');
  $('e-name').value = p.name; $('e-desc').value = p.description; $('e-murl').value = p.manifest_url || '';
  $('e-id').textContent = p.id; $('e-tag').textContent = p.tag;
  $('e-publish').textContent = p.published ? 'Despublicar' : 'PUBLICAR';
  const f = await api.admin.files(p.id);
  fileState = { current: f.current, adds: [], removes: new Set() };
  const set = (id, v) => { $(id).value = v ?? ''; $(id).dataset.orig = v == null ? '' : String(v); };
  set('f-ver', f.current?.version); set('f-java', f.current?.java);
  // a pack with nothing published yet starts on Forge with the newest Minecraft; "orig" stays empty so it counts as a change
  $('f-loader').value = f.current?.loader || 'forge'; $('f-loader').dataset.orig = f.current?.loader || '';
  await loadMc(f.current?.minecraft); $('f-mc').dataset.orig = f.current?.minecraft || '';
  await loadLv(f.current?.loaderVersion); $('f-lv').dataset.orig = f.current?.loaderVersion || '';
  renderFiles();
}
$('adm-new').onclick = () => { $('c-err').textContent = ''; $('mc-form').reset(); openModal('m-create'); };
$('c-cancel').onclick = () => closeModal('m-create');
$('c-name').oninput = () => { if (!$('c-id').dataset.touched) $('c-id').value = $('c-name').value.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32); };
$('c-id').oninput = () => ($('c-id').dataset.touched = '1');
$('mc-form').onsubmit = async (e) => {
  e.preventDefault();
  $('c-err').textContent = 'Creando…';
  const r = await api.admin.create({ id: $('c-id').value.trim(), name: $('c-name').value.trim(), description: $('c-desc').value.trim(), tag: $('c-tag').value.trim() });
  if (!r.ok) { $('c-err').textContent = r.error; return; }
  sel = $('c-id').value.trim(); delete $('c-id').dataset.touched;
  closeModal('m-create'); adminLoad();
};
$('e-save').onclick = async () => { if (res(await api.admin.update(sel, { name: $('e-name').value.trim(), description: $('e-desc').value.trim(), manifest_url: $('e-murl').value.trim() }))) adminLoad(); };
$('e-cover-btn').onclick = async () => { if (res(await api.admin.cover(sel))) adminLoad(); };
$('e-publish').onclick = async () => {
  const p = admPacks.find((x) => x.id === sel);
  if (p.published && !confirm(`¿Despublicar ${p.name}? Los jugadores que ya lo tienen conservan sus mundos.`)) return;
  if (res(await api.admin.publishState(sel, !p.published))) adminLoad();
};
// Electron has no window.prompt(), so the typed-ID confirmation is a modal.
$('e-delete').onclick = () => {
  $('md-id').textContent = sel; $('md-input').value = ''; $('md-err').textContent = ''; $('md-go').disabled = true;
  openModal('m-delete'); $('md-input').focus();
};
$('md-input').oninput = () => ($('md-go').disabled = $('md-input').value.trim() !== sel);
$('md-cancel').onclick = () => closeModal('m-delete');
$('md-form').onsubmit = async (e) => {
  e.preventDefault();
  $('md-go').disabled = true;
  const r = await api.admin.remove(sel, $('md-input').value.trim());
  if (r.ok) { closeModal('m-delete'); res(r); sel = null; adminLoad(); }
  else { $('md-err').textContent = r.error; $('md-go').disabled = false; }
};
$('adm-logout').onclick = async () => { await api.admin.logout(); sel = null; page('catalog'); };

function renderFiles() {
  const list = $('f-list'); list.textContent = '';
  const row = (pathTxt, tag, cls, btnTxt, onBtn) => {
    const d = el('div', 'item ' + (cls || ''));
    d.append(el('span', 'path', pathTxt));
    if (tag) d.append(el('span', 'tag ' + tag[0], tag[1]));
    const b = el('button', null, btnTxt); b.onclick = onBtn; d.append(b);
    list.append(d);
  };
  fileState.adds.forEach((a, i) => row(a.destPath, ['new', 'nuevo'], '', 'Quitar', () => { fileState.adds.splice(i, 1); renderFiles(); }));
  for (const f of fileState.current?.files || []) {
    const rm = fileState.removes.has(f.path);
    row(f.path, rm ? ['del', 'se eliminará'] : null, rm ? 'removed' : '', rm ? 'Deshacer' : 'Eliminar', () => { rm ? fileState.removes.delete(f.path) : fileState.removes.add(f.path); renderFiles(); });
  }
  filesPreview();
}
const meta = () => ({ version: $('f-ver').value.trim() || undefined, minecraft: $('f-mc').value, loader: $('f-loader').value, loaderVersion: $('f-lv').value, java: $('f-java').value.trim() ? Number($('f-java').value) : null });

// ---------- loader / Minecraft / loader-version pickers (lists come from the official APIs) ----------
const LOADER_NAMES = { forge: 'Forge', neoforge: 'NeoForge', fabric: 'Fabric', quilt: 'Quilt', vanilla: 'Vanilla' };
function loaderChip(p) { return p.loader === 'vanilla' ? 'Vanilla' : `${LOADER_NAMES[p.loader] || p.loader} ${p.loaderVersion}`; }
/** Fills a <select>; a saved value missing from the list (e.g. an old version) is kept so nothing changes silently. */
function fillSelect(s, list, value, emptyText) {
  const vals = value && !list.includes(value) ? [value, ...list] : list;
  s.replaceChildren(...(vals.length ? vals : ['']).map((v) => { const o = el('option', null, v || emptyText); o.value = v; return o; }));
  s.value = value && vals.includes(value) ? value : (vals[0] ?? '');
}
let mcList = null;
async function loadMc(value) {
  if (!mcList) { const r = await api.admin.versions('minecraft'); if (r.ok) mcList = r.list; else $('adm-err').textContent = r.error; }
  fillSelect($('f-mc'), mcList || [], value, 'Sin conexión');
}
let lvSeq = 0;
async function loadLv(value) {
  const seq = ++lvSeq; const loader = $('f-loader').value; const mc = $('f-mc').value;
  $('f-lv-wrap').classList.toggle('hidden', loader === 'vanilla');
  $('f-lv-label').textContent = LOADER_NAMES[loader];
  if (loader === 'vanilla') { fillSelect($('f-lv'), [], '', ''); return; }
  $('f-lv').disabled = true; fillSelect($('f-lv'), [], '', 'Cargando…');
  const r = await api.admin.versions(loader, mc);
  if (seq !== lvSeq) return; // a newer loader/MC choice is already loading
  $('f-lv').disabled = false;
  fillSelect($('f-lv'), r.ok ? r.list : [], value, r.ok ? `No hay ${LOADER_NAMES[loader]} para ${mc}` : 'Error al cargar');
}
$('f-loader').onchange = () => loadLv(null).then(filesPreview);
$('f-mc').onchange = () => loadLv(null).then(filesPreview);
$('f-lv').onchange = filesPreview;
let previewSeq = 0;
async function filesPreview() {
  const seq = ++previewSeq;
  $('f-publish').disabled = true;
  if (!filesDirty()) { $('f-summary').textContent = 'Sin cambios.'; return; }
  const r = await api.admin.preview(sel, fileState.adds, [...fileState.removes], meta());
  if (seq !== previewSeq) return;
  if (!r.ok) { $('f-summary').textContent = r.error; return; }
  $('f-summary').textContent = `Versión ${r.version}: ${r.added.length} nuevos · ${r.replaced.length} reemplazados · ${r.removed.length} eliminados`;
  $('f-publish').disabled = st?.phase !== 'idle';
}
['f-ver', 'f-java'].forEach((id) => ($(id).oninput = filesPreview));
const addPaths = (paths) => {
  const folder = $('f-folder').value;
  for (const p of paths) {
    const destPath = `${folder}/${p.split(/[\\/]/).pop()}`;
    const i = fileState.adds.findIndex((a) => a.destPath.toLowerCase() === destPath.toLowerCase());
    if (i >= 0) fileState.adds.splice(i, 1);
    fileState.adds.push({ localPath: p, destPath });
  }
  renderFiles();
};
$('f-add').onclick = async () => addPaths(await api.admin.pick($('f-folder').value));
const drop = $('f-drop');
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); addPaths([...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean)); };
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());
$('f-publish').onclick = async () => {
  if (!confirm(`¿Publicar ahora? Los jugadores que tengan este modpack recibirán la actualización.\n\n${$('f-summary').textContent}`)) return;
  const r = await api.admin.publishFiles(sel, fileState.adds, [...fileState.removes], meta());
  if (res(r)) adminLoad();
};

// ---------- boot (the intro plays in its own window before this one is shown) ----------
(async () => {
  applyTheme(await api.theme.get());
  const s = await api.state();
  render(s);
  $('nick').value = s.nick || '';
  show(s.nick ? 'home' : 'login');
  const { lastPack } = await api.catalog();
  if (lastPack && packs.some((p) => p.id === lastPack)) openDetail(lastPack);
})();

// ---------- launcher self-update popup ----------
let updVersion = null;
function updView(text, { bar = null, actions = true, err = '' } = {}) {
  $('mu-text').textContent = text;
  $('mu-bar-wrap').classList.toggle('hidden', bar === null);
  if (bar !== null) $('mu-bar').style.width = bar.toFixed(1) + '%';
  $('mu-actions').classList.toggle('hidden', !actions);
  $('mu-err').textContent = err;
}
api.update.on(async (u) => {
  if (u.state === 'available') {
    updVersion = u.version;
    info ??= await api.info();
    updView(`Vortex Launcher ${u.version} ya está listo (tienes la ${info.launcherVersion}). Se descarga, se instala y el launcher se vuelve a abrir solo.`);
    openModal('m-update');
  } else if (u.state === 'downloading') updView(`Descargando ${updVersion}… ${Math.floor(u.percent)}%`, { bar: u.percent, actions: false });
  else if (u.state === 'installing') updView('Instalando… el launcher se reiniciará en un momento.', { bar: 100, actions: false });
  else if (u.state === 'error') updView(`Vortex Launcher ${updVersion}`, { err: u.error });
});
$('mu-go').onclick = async () => {
  const err = await api.update.download();
  if (err) updView($('mu-text').textContent, { err }); else updView(`Descargando ${updVersion}…`, { bar: 0, actions: false });
};
$('mu-later').onclick = () => closeModal('m-update');

// ---------- admin: publish a launcher update ----------
let luPath = null;
$('lu-pick').onclick = async () => {
  const r = await api.admin.launcherPick();
  if (!r) return;
  luPath = r.ok ? r.path : null;
  $('lu-publish').disabled = !r.ok;
  $('lu-info').textContent = r.ok ? `Versión ${r.version} (instalada: ${r.current})` : '';
  $('adm-err').textContent = r.ok ? '' : r.error;
};
$('lu-publish').onclick = async () => {
  if (!luPath || !confirm(`¿Publicar ${$('lu-info').textContent.split(' (')[0]} del launcher? Todos los jugadores verán el aviso para actualizar.`)) return;
  $('lu-publish').disabled = true;
  const r = await api.admin.launcherPublish(luPath);
  $('adm-err').textContent = r.ok ? '' : r.error;
  if (r.ok) { $('lu-info').textContent = `Publicada la versión ${r.value} ✓`; luPath = null; } else $('lu-publish').disabled = false;
};
