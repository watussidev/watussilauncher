'use strict';
/* global api -- exposed by the preload via contextBridge */
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const bg = (url) => (url ? `url("${String(url).replace(/["\\\n]/g, '')}")` : '');
let st = null; let info = null; let packs = []; let current = null; let lastRev = -1;

// ---------- window ----------
$('tb-min').onclick = () => api.win('min');
$('tb-close').onclick = () => api.win('close');

// ---------- views ----------
function show(view) {
  for (const v of ['login', 'home']) $(v).classList.toggle('hidden', v !== view);
  requestAnimationFrame(() => document.body.classList.add('ready'));
}
function page(name) {
  for (const p of ['catalog', 'detail', 'settings', 'admin']) $('page-' + p).classList.toggle('hidden', p !== name);
  document.querySelectorAll('.nav').forEach((b) => b.classList.toggle('active', b.dataset.go === name || (name === 'detail' && b.dataset.go === 'catalog')));
  $('hero-bg').classList.toggle('on', name === 'detail' && !!current?.image);
  if (name === 'settings') refreshInfo();
  if (name === 'admin') adminLoad();
}
document.querySelectorAll('.nav').forEach((b) => (b.onclick = () => page(b.dataset.go)));

// ---------- state ----------
function render(s) {
  st = s;
  $('nav-admin').classList.toggle('hidden', !s.admin);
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
    if (p.image) cover.style.backgroundImage = bg(p.image); else { const im = el('img'); im.src = '../../assets/logos/logo-512.png'; im.alt = ''; cover.append(im); }
    const body = el('div', 'body');
    body.append(el('h3', null, p.name), el('p', 'desc', p.description || ''));
    const chips = el('div', 'chips');
    if (!p.inCatalog) chips.append(el('span', 'chip', 'Guardado en este PC'));
    else if (!p.published) chips.append(el('span', 'chip draft', 'Borrador'));
    if (p.version) chips.append(el('span', 'chip', `v${p.version}`));
    if (p.minecraft) chips.append(el('span', 'chip', `MC ${p.minecraft}`));
    if (p.forge) chips.append(el('span', 'chip', `Forge ${p.forge}`));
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
  for (const [k, v] of [['Versión', p.version], ['Minecraft', p.minecraft], ['Forge', p.forge], ['Mods', p.mods]]) if (v != null) chips.append(el('span', 'chip', `${k} ${v}`));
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
$('nick').addEventListener('input', async () => { $('nick-err').textContent = $('nick').value ? (await api.validateNick($('nick').value)) || '' : ''; });
$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const err = await api.login($('nick').value.trim());
  if (err) { $('nick-err').textContent = err; return; }
  document.body.classList.remove('ready');
  show('home');
};
$('logout').onclick = async () => { await api.logout(); $('nick').value = st?.nick || ''; document.body.classList.remove('ready'); show('login'); };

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

// ---------- modals ----------
function openModal(id) { $(id).classList.remove('hidden', 'closing'); }
function closeModal(id) { $(id).classList.add('closing'); setTimeout(() => $(id).classList.add('hidden'), 180); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') for (const m of ['m-login', 'm-create']) if (!$(m).classList.contains('hidden')) closeModal(m); });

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
const filesDirty = () => fileState.adds.length > 0 || fileState.removes.size > 0 || (sel && ['f-ver', 'f-mc', 'f-forge', 'f-java'].some((id) => $(id).value.trim() !== ($(id).dataset.orig || '')));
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
  set('f-ver', f.current?.version); set('f-mc', f.current?.minecraft || '1.20.1'); set('f-forge', f.current?.forge || '47.4.18'); set('f-java', f.current?.java);
  if (!f.current) { $('f-mc').dataset.orig = ''; $('f-forge').dataset.orig = ''; }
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
$('e-delete').onclick = async () => {
  const typed = prompt(`Esto elimina ${sel} del catálogo y borra su release en GitHub. Los jugadores conservan sus carpetas.\n\nEscribe el ID para confirmar:`);
  if (typed == null) return;
  if (res(await api.admin.remove(sel, typed.trim()))) { sel = null; adminLoad(); }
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
const meta = () => ({ version: $('f-ver').value.trim() || undefined, minecraft: $('f-mc').value.trim(), forge: $('f-forge').value.trim(), java: $('f-java').value.trim() ? Number($('f-java').value) : null });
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
['f-ver', 'f-mc', 'f-forge', 'f-java'].forEach((id) => ($(id).oninput = filesPreview));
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

// ---------- boot: splash once, then UI ----------
(async () => {
  await new Promise((r) => setTimeout(r, 1200));
  const s = await api.state(); // read after the splash so pushes that arrived meanwhile aren't overwritten
  render(s);
  $('nick').value = s.nick || '';
  show(s.nick ? 'home' : 'login');
  const { lastPack } = await api.catalog();
  if (lastPack && packs.some((p) => p.id === lastPack)) openDetail(lastPack);
  $('splash').classList.add('out');
  setTimeout(() => $('splash').remove(), 600);
})();
