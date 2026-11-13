'use strict';
/* global api -- exposed by the preload via contextBridge */
const $ = (id) => document.getElementById(id);
let info = null;
let st = null;

// ---------- window ----------
$('tb-min').onclick = () => api.win('min');
$('tb-close').onclick = () => api.win('close');

// ---------- views ----------
function show(view) {
  for (const v of ['login', 'home']) $(v).classList.toggle('hidden', v !== view);
  requestAnimationFrame(() => document.body.classList.add('ready'));
}
function page(name) {
  for (const p of ['home', 'settings', 'admin']) $('page-' + p).classList.toggle('hidden', p !== name);
  document.querySelectorAll('.nav').forEach((b) => b.classList.toggle('active', b.dataset.go === name));
  if (name === 'settings') refreshInfo();
  if (name === 'admin') adminLoad();
}
document.querySelectorAll('.nav').forEach((b) => (b.onclick = () => page(b.dataset.go)));

// ---------- state ----------
function render(s) {
  st = s;
  const busy = s.phase !== 'idle';
  $('play').disabled = busy || !s.nick;
  $('play').textContent = s.phase === 'playing' ? 'JUGANDO' : 'JUGAR';
  $('cancel').classList.toggle('hidden', s.phase !== 'busy');
  $('s-nick').textContent = s.nick || '—';
  $('s-mc').textContent = s.mcStatus;
  $('s-upd').textContent = s.updateStatus;
  $('pack-version').textContent = s.installedVersion || 'sin instalar';
  $('p-label').textContent = s.label || ' ';
  const det = s.total > 0;
  $('p-bar').parentElement.classList.toggle('indeterminate', s.phase === 'busy' && !det);
  $('p-bar').style.width = det ? Math.min(100, (s.done / s.total) * 100).toFixed(1) + '%' : (s.phase === 'busy' ? '' : '0');
  $('p-pct').textContent = det && s.phase === 'busy' ? Math.floor((s.done / s.total) * 100) + '%' : '';
  $('error').textContent = s.error || '';
  for (const id of ['check', 'repair', 'change-root', 'adm-publish']) if ($(id)) $(id).disabled = busy || (id === 'adm-publish' && !adminDirty());
}
api.onState(render);

$('play').onclick = () => api.play();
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
  $('pack-name').textContent = info.packName;
  $('set-nick').textContent = st?.nick || '—';
  $('set-root').textContent = info.root;
  $('set-pack').textContent = info.installed ? `${info.installed.modpack} ${info.installed.version} · MC ${info.installed.minecraft} · Forge ${info.installed.forge}` : 'Sin instalar';
  $('set-java').textContent = 'Java: ' + info.java;
  $('set-ver').textContent = 'v' + info.launcherVersion;
  const r = $('ram'); r.min = info.minRamMb; r.max = info.maxRamMb; r.value = info.ramMb;
  $('ram-val').textContent = (info.ramMb / 1024).toFixed(1) + ' GB';
  $('ram-hint').textContent = `Tu PC tiene ${(info.totalRamMb / 1024).toFixed(1)} GB. Se reservan 2 GB para Windows. Recomendado: 4–8 GB.`;
  $('admin-off').classList.toggle('hidden', info.admin);
  $('admin-on').classList.toggle('hidden', !info.admin);
  $('nav-admin').classList.toggle('hidden', !info.admin);
}
$('ram').oninput = () => ($('ram-val').textContent = ($('ram').value / 1024).toFixed(1) + ' GB');
$('ram').onchange = async () => { const r = await api.setRam(Number($('ram').value)); $('ram').value = r.mb; $('ram-val').textContent = (r.mb / 1024).toFixed(1) + ' GB'; };
document.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => api.open(b.dataset.open)));
$('check').onclick = () => { page('home'); api.check(); };
$('repair').onclick = () => { page('home'); api.repair(); };
$('change-root').onclick = async () => { const err = await api.changeRoot(); if (err) alert(err); };
$('token-save').onclick = async () => {
  $('token-err').textContent = 'Comprobando…';
  const err = await api.admin.setToken($('token').value);
  $('token-err').textContent = err || '';
  $('token').value = '';
  refreshInfo();
};
$('token-clear').onclick = async () => { await api.admin.clearToken(); refreshInfo(); };

// ---------- admin ----------
let current = null; const adds = []; const removes = new Set();
const adminDirty = () => adds.length > 0 || removes.size > 0 || (current && ($('adm-mc').value !== current.minecraft || $('adm-forge').value !== current.forge)) || (!current && adds.length > 0);
async function adminLoad() {
  $('adm-err').textContent = ''; $('adm-tag').textContent = info?.tag || '';
  try {
    const r = await api.admin.load();
    current = r.current;
    $('adm-ver').textContent = current ? current.version : 'nada publicado';
    $('adm-mc').value = current?.minecraft || '1.20.1';
    $('adm-forge').value = current?.forge || '47.4.18';
  } catch (e) { $('adm-err').textContent = String(e.message || e); }
  adds.length = 0; removes.clear(); adminRender();
}
function adminRender() {
  const list = $('adm-list'); list.textContent = '';
  const row = (pathTxt, tag, cls, btnTxt, onBtn) => {
    const d = document.createElement('div'); d.className = 'item ' + (cls || '');
    const s = document.createElement('span'); s.className = 'path'; s.textContent = pathTxt; d.append(s);
    if (tag) { const t = document.createElement('span'); t.className = 'tag ' + tag[0]; t.textContent = tag[1]; d.append(t); }
    const b = document.createElement('button'); b.textContent = btnTxt; b.onclick = onBtn; d.append(b);
    list.append(d);
  };
  adds.forEach((a, i) => row(a.destPath, ['new', 'nuevo'], '', 'Quitar', () => { adds.splice(i, 1); adminRender(); }));
  for (const f of current?.files || []) {
    const rm = removes.has(f.path);
    row(f.path, rm ? ['del', 'se eliminará'] : null, rm ? 'removed' : '', rm ? 'Deshacer' : 'Eliminar', () => { rm ? removes.delete(f.path) : removes.add(f.path); adminRender(); });
  }
  adminPreview();
}
let previewSeq = 0;
async function adminPreview() {
  const seq = ++previewSeq;
  $('adm-publish').disabled = true;
  if (!adminDirty()) { $('adm-summary').textContent = 'Sin cambios.'; return; }
  const r = await api.admin.preview(adds, [...removes], { minecraft: $('adm-mc').value.trim(), forge: $('adm-forge').value.trim() });
  if (seq !== previewSeq) return;
  if (!r.ok) { $('adm-summary').textContent = ''; $('adm-err').textContent = r.error; return; }
  $('adm-err').textContent = '';
  $('adm-summary').textContent = `Nueva versión ${r.version}: ${r.added.length} nuevos · ${r.replaced.length} reemplazados · ${r.removed.length} eliminados`;
  $('adm-publish').disabled = st?.phase !== 'idle';
}
const addPaths = (paths) => {
  const folder = $('adm-folder').value;
  for (const p of paths) {
    const name = p.split(/[\\/]/).pop();
    const destPath = `${folder}/${name}`;
    const i = adds.findIndex((a) => a.destPath.toLowerCase() === destPath.toLowerCase());
    if (i >= 0) adds.splice(i, 1);
    adds.push({ localPath: p, destPath });
  }
  adminRender();
};
$('adm-add').onclick = async () => addPaths(await api.admin.pick($('adm-folder').value));
$('adm-reload').onclick = adminLoad;
$('adm-mc').oninput = $('adm-forge').oninput = adminPreview;
const drop = $('adm-drop');
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); addPaths([...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean)); };
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());
$('adm-publish').onclick = async () => {
  if (!confirm(`¿Publicar ahora? Todos los jugadores recibirán la actualización al abrir el launcher.\n\n${$('adm-summary').textContent}`)) return;
  page('home');
  const err = await api.admin.publish(adds, [...removes], { minecraft: $('adm-mc').value.trim(), forge: $('adm-forge').value.trim() });
  if (err) { page('admin'); $('adm-err').textContent = err; return; }
  alert('Modpack publicado.');
  await adminLoad();
};

// ---------- boot: splash once, then UI ----------
(async () => {
  await new Promise((r) => setTimeout(r, 1200));
  const s = await api.state(); // read after the splash so pushes that arrived meanwhile aren't overwritten
  render(s);
  await refreshInfo();
  $('nick').value = s.nick || '';
  show(s.nick ? 'home' : 'login');
  $('splash').classList.add('out');
  setTimeout(() => $('splash').remove(), 600);
})();
