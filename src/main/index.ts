import { app, BrowserWindow, ipcMain, shell, dialog, safeStorage, screen } from 'electron';
import fs from 'fs';
import path from 'path';
import { autoUpdater } from 'electron-updater';
import { listSkins, addSkin, renameSkin, setSkinSlim, useSkin, removeSkin, reorderSkins, copySkinTo } from './skin';
import { P, Paths, ensureTree, resolveRoot, DATA_DIR, writeRootPointer, instanceDir, ensureInstance, migrateLegacyInstance, readInstanceMeta, writeInstanceMeta, localInstances } from './paths';
import { initLog, log } from './log';
import { loadSettings, saveSettings, Settings } from './config';
import { validateNick, offlineUuid } from './auth/offline';
import { canUseNick, isReserved } from './auth/accounts';
import { LAUNCHER_TAG, readInstallerBundle, publishLauncherUpdate } from './admin/launcherRelease';
import { DiscordPresence, Activity } from './discord';
import { clampRam, totalRamMb, MIN_RAM_MB } from './system';
import { syncModpack, prepareGame, gameArgv, friendly, javaSummary } from './pipeline';
import { readInstalled, fetchRemote, packSource, Modpack } from './modpack/manifest';
import { Catalog, CatalogEntry, fetchCatalog, emptyCatalog, validateCatalog } from './catalog/catalog';
import { loaderVersionId, listVersions, isLoader, LOADER_LABEL } from './loaders/loaders';
import { versionJsonPath } from './minecraft/install';
import { launchGame } from './launch/launch';
import { GitHub, buildPublish, publish, AddFile, PackMeta } from './admin/publish';
import { startDeviceFlow, pollDeviceFlow } from './admin/auth';
import { loadCatalog, createPack, updatePack, setCover, setPublished, deletePack } from './admin/catalogAdmin';
import { isAbort } from './net/download';

const CFG: { repo: string; githubClientId: string; legacyTag: string; discordClientId?: string } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'launcher.json'), 'utf8'));

interface State {
  phase: 'idle' | 'busy' | 'playing';
  activePack: string | null; // pack the current busy/playing operation belongs to
  label: string;
  done: number;
  total: number;
  error: string | null;
  nick: string | null;
  admin: string | null; // GitHub login of the signed-in admin
  catalogOffline: boolean;
  revision: number; // bumps when catalog/pack info changes so the UI refetches
}

let win: BrowserWindow | null = null;
let p: Paths;
let settings: Settings;
let pointerFile: string;
let busy: AbortController | null = null;
let catalog: Catalog = emptyCatalog();
const remote = new Map<string, Modpack | null>(); // last fetched manifest per pack id (null = unreachable)
const state: State = { phase: 'idle', activePack: null, label: '', done: 0, total: 0, error: null, nick: null, admin: null, catalogOffline: false, revision: 0 };

function push(patch: Partial<State> = {}): void {
  Object.assign(state, patch);
  win?.webContents.send('state', state);
  presence();
}

// ---------- Discord Rich Presence ----------
const discord = CFG.discordClientId ? new DiscordPresence(CFG.discordClientId) : null;
let playingSince = 0; let lastPresence = '';
/** Only coarse changes reach Discord (it rate-limits updates), so per-file progress labels are left out. */
function presence(): void {
  if (!discord) return;
  const pack = state.activePack ? allEntries().find((e) => e.id === state.activePack) : undefined;
  let a: Activity;
  if (state.phase === 'playing' && pack) {
    if (!playingSince) playingSince = Date.now();
    const m = remote.get(pack.id) ?? readInstalled(instanceDir(p.root, pack.id));
    const loader = m && m.loader !== 'vanilla' ? ` · ${LOADER_LABEL[m.loader]}` : '';
    a = { details: `Jugando ${pack.name}`, state: m ? `Minecraft ${m.minecraft}${loader}` : undefined, startTimestamp: playingSince };
  } else {
    playingSince = 0;
    a = state.phase === 'busy' && pack
      ? { details: `Preparando ${pack.name}`, state: 'Instalando y actualizando' }
      : { details: 'En el launcher', state: state.nick ? 'Eligiendo modpack' : 'Iniciando sesión' };
  }
  a = { ...a, largeImage: 'vortex', largeText: `Vortex Launcher ${app.getVersion()}` };
  const key = JSON.stringify(a);
  if (key !== lastPresence) { lastPresence = key; discord.set(a); }
}
const bump = () => push({ revision: state.revision + 1 });
const progress = (label: string, done: number, total: number) => push({ label, done, total });

/** Serializes long operations; buttons stay disabled while one is running. */
async function run<T>(name: string, packId: string | null, fn: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
  if (busy || state.phase !== 'idle') return;
  busy = new AbortController();
  push({ phase: 'busy', activePack: packId, error: null, label: name, done: 0, total: 0 });
  try {
    return await fn(busy.signal);
  } catch (e) {
    log.error('launcher', `${name} falló`, e);
    push({ error: isAbort(e) ? null : friendly(e, 'modpack'), label: isAbort(e) ? 'Cancelado' : '' });
  } finally {
    busy = null;
    if ((state.phase as State['phase']) === 'busy') push({ phase: 'idle', activePack: null, ...(state.label === name || state.label.startsWith('Buscando') ? { label: '' } : {}) });
    bump();
  }
}

// ---------- catalog ----------
/** Catalog entries plus installed instances the catalog doesn't list (offline, or pack removed): those stay playable. */
function allEntries(): CatalogEntry[] {
  const ids = new Set(catalog.modpacks.map((m) => m.id));
  const orphans: CatalogEntry[] = localInstances(p.root).filter((l) => !ids.has(l.id))
    .map((l) => ({ id: l.id, name: l.name, description: '', tag: l.tag, image: '', published: false }));
  return [...catalog.modpacks, ...orphans];
}
const entry = (id: string): CatalogEntry => {
  const e = allEntries().find((m) => m.id === id);
  if (!e) throw new Error('Ese modpack ya no está en el catálogo.');
  return e;
};
const isInstalled = (id: string) => !!readInstalled(instanceDir(p.root, id));

/** Players see published packs plus any pack they already installed (unpublishing never hides their worlds). */
function playerEntries(): CatalogEntry[] {
  return allEntries().filter((m) => m.published || state.admin || isInstalled(m.id));
}

async function refreshCatalog(): Promise<void> {
  try {
    // dev/test only: WATUSSI_DEV_CATALOG loads a local catalog file instead of GitHub
    const devFile = !app.isPackaged && process.env.WATUSSI_DEV_CATALOG;
    const r = devFile
      ? { catalog: validateCatalog(JSON.parse(fs.readFileSync(devFile, 'utf8'))), offline: false }
      : await fetchCatalog(CFG.repo, p.cache, state.admin ? readToken() : null);
    catalog = r.catalog;
    state.catalogOffline = r.offline;
  } catch (e) {
    log.warn('catalog', 'Catálogo no disponible', e);
    state.catalogOffline = true;
  }
  const legacy = catalog.modpacks.find((m) => m.tag === CFG.legacyTag);
  try {
    if (legacy && (await migrateLegacyInstance(p.root, legacy.id, legacy.tag))) log.info('launcher', `Instancia antigua movida a instances/${legacy.id}`);
  } catch (e) { log.warn('launcher', 'No se pudo mover instances/Watussi (¿archivo bloqueado?); se reintentará', e); }
  // only manifests (small JSON): packs never installed are not downloaded
  await Promise.all(playerEntries().map(async (m) => {
    try { remote.set(m.id, await fetchRemote(packSource(CFG.repo, m))); }
    catch { remote.set(m.id, null); }
  }));
  bump();
}

function cardFor(m: CatalogEntry) {
  const dir = instanceDir(p.root, m.id);
  const local = readInstalled(dir);
  const r = remote.get(m.id) ?? null;
  const pack = r ?? local;
  return {
    ...m,
    version: pack?.version ?? null,
    minecraft: pack?.minecraft ?? null,
    loader: pack?.loader ?? null,
    loaderVersion: pack?.loaderVersion ?? null,
    mods: pack ? pack.files.filter((f) => f.path.startsWith('mods/')).length : null,
    installedVersion: local?.version ?? null,
    available: !!r,
    updateAvailable: !!(local && r && r.version !== local.version),
    lastPlayed: readInstanceMeta(dir)?.lastPlayed ?? null,
    inCatalog: catalog.modpacks.some((c) => c.id === m.id),
  };
}

// ---------- install / play ----------
/** Updates one pack's instance; offline with something installed → play the local version. */
async function syncPack(m: CatalogEntry, dir: string, signal: AbortSignal): Promise<Modpack> {
  try {
    const { pack } = await syncModpack(dir, packSource(CFG.repo, m), signal, progress);
    remote.set(m.id, pack);
    return pack;
  } catch (e) {
    const local = readInstalled(dir);
    if (isAbort(e) || !local) throw e;
    log.warn('updater', `[${m.id}] sin conexión; usando versión instalada ${local.version}`, e);
    return local;
  }
}

async function installPack(id: string, signal: AbortSignal) {
  const m = entry(id);
  const dir = await ensureInstance(p.root, m.id, m.tag);
  const pack = await syncPack(m, dir, signal);
  const r = await prepareGame(p, pack, signal, progress);
  settings.lastPack = id; saveSettings(p.launcherConfig, settings);
  push({ label: `${m.name} listo`, done: 1, total: 1 });
  return { ...r, dir, m };
}

async function play(id: string): Promise<void> {
  if (!settings.nick) { push({ error: 'Inicia sesión con un nickname primero.' }); return; }
  const nick = settings.nick;
  const r = await run('Preparando Minecraft', id, (s) => installPack(id, s));
  if (!r) return;
  try {
    const ram = clampRam(settings.ramMb, totalRamMb()).mb;
    const argv = gameArgv(p, r.dir, r.versionId, nick, offlineUuid(nick), ram, app.getVersion());
    try { copySkinTo(p.launcherConfig, r.dir); } catch (e) { log.warn('skin', 'No se pudo copiar la skin', e); }
    const meta = readInstanceMeta(r.dir);
    if (meta) writeInstanceMeta(r.dir, { ...meta, lastPlayed: new Date().toISOString() });
    push({ phase: 'playing', activePack: id, label: `Jugando ${r.m.name}` });
    launchGame(r.javaExe, argv, r.dir, p.logs, (code) => {
      if (state.phase !== 'playing') return; // exit already handled (error + exit can both fire)
      const crashed = code !== 0 && code !== null;
      push({ phase: 'idle', activePack: null, label: '', error: crashed ? `Minecraft se cerró inesperadamente (código ${code}). Revisa los logs.` : null });
      bump();
      win?.restore();
    });
    win?.minimize();
  } catch (e) {
    log.error('launch', 'Error preparando el lanzamiento', e);
    push({ phase: 'idle', activePack: null, error: friendly(e, 'launch') });
  }
}

async function repair(id: string): Promise<void> {
  await run('Reparando instalación', id, async (signal) => {
    const m = entry(id);
    const pack = readInstalled(instanceDir(p.root, id)) ?? (await fetchRemote(packSource(CFG.repo, m), signal));
    // force the loader re-install; libraries, assets and modpack files get re-hashed by the normal path
    if (pack.loader !== 'vanilla') fs.rmSync(versionJsonPath(p, loaderVersionId(pack.loader, pack.minecraft, pack.loaderVersion)), { force: true });
    await installPack(id, signal);
    push({ label: 'Instalación reparada' });
  });
}

// ---------- admin session (token encrypted with Windows DPAPI via safeStorage) ----------
const tokenFile = () => path.join(p.launcherConfig, 'admin.token');
function readToken(): string | null {
  try { return safeStorage.decryptString(fs.readFileSync(tokenFile())); } catch { return null; }
}
function gh(): GitHub {
  const t = readToken();
  if (!t || !state.admin) throw new Error('Inicia sesión como administrador.');
  return new GitHub(t, CFG.repo);
}
/** GitHub decides: only accounts with push access to the repo become admin. */
async function acceptToken(token: string): Promise<string> {
  const g = new GitHub(token, CFG.repo);
  await g.checkAccess();
  const login = await g.user();
  if (!safeStorage.isEncryptionAvailable()) throw new Error('El cifrado de Windows no está disponible.');
  fs.writeFileSync(tokenFile(), safeStorage.encryptString(token));
  log.info('admin', `Sesión de administrador: ${login}`);
  push({ admin: login });
  await refreshCatalog();
  return login;
}
let deviceAbort: AbortController | null = null;

/** Every admin call is re-authorized by GitHub server-side; on 401 the local session is dropped. */
async function adminCall<T>(label: string, fn: (g: GitHub) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  if (busy || state.phase !== 'idle') return { ok: false, error: 'Espera a que termine la operación en curso.' };
  busy = new AbortController();
  push({ phase: 'busy', activePack: null, label, done: 0, total: 0, error: null });
  try {
    const value = await fn(gh());
    await refreshCatalog();
    return { ok: true, value };
  } catch (e: any) {
    log.error('admin', `${label} falló`, e);
    if (e?.status === 401) { fs.rmSync(tokenFile(), { force: true }); push({ admin: null }); }
    if (e?.status === 409) return { ok: false, error: 'Otro administrador cambió el catálogo a la vez. Recarga y repite.' };
    return { ok: false, error: friendly(e, 'admin') };
  } finally { busy = null; push({ phase: 'idle', label: '' }); }
}

function registerIpc(): void {
  ipcMain.handle('state:get', () => state);
  ipcMain.handle('info', async () => ({
    launcherVersion: app.getVersion(), repo: CFG.repo, root: p.root,
    ramMb: settings.ramMb, totalRamMb: totalRamMb(), minRamMb: MIN_RAM_MB, maxRamMb: clampRam(1e9, totalRamMb()).mb,
    java: await javaSummary(p), deviceFlow: !!CFG.githubClientId,
  }));
  ipcMain.handle('catalog', () => ({ packs: playerEntries().map(cardFor), lastPack: settings.lastPack ?? null }));
  ipcMain.handle('catalog:refresh', () => run('Actualizando catálogo', null, () => refreshCatalog()));
  ipcMain.handle('nick:validate', (_e, n: string) => validateNick(String(n)));
  ipcMain.handle('update:download', async () => {
    if (busy || state.phase !== 'idle') return 'Espera a que termine la operación en curso.';
    if (!app.isPackaged) return 'Solo disponible en el launcher instalado.';
    updDownloading = true;
    autoUpdater.downloadUpdate().catch(() => { /* reported via 'error' */ });
    return null;
  });
  const verCache = new Map<string, { at: number; list: string[] }>();
  ipcMain.handle('admin:versions', async (_e, kind: string, mc: string) => {
    if (kind !== 'minecraft' && !isLoader(kind)) return { ok: false, error: 'Tipo desconocido' };
    const key = `${kind}|${mc ?? ''}`;
    const hit = verCache.get(key);
    if (hit && Date.now() - hit.at < 600_000) return { ok: true, list: hit.list };
    try { const list = await listVersions(kind, String(mc ?? '')); verCache.set(key, { at: Date.now(), list }); return { ok: true, list }; }
    catch (e) { return { ok: false, error: friendly(e, 'admin') }; }
  });
  ipcMain.handle('admin:launcherPick', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Instalador del launcher (carpeta dist)', filters: [{ name: 'Instalador', extensions: ['exe'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    try { const b = await readInstallerBundle(r.filePaths[0]); return { ok: true, path: b.exe, version: b.version, current: app.getVersion() }; }
    catch (e) { return { ok: false, error: friendly(e, 'admin') }; }
  });
  ipcMain.handle('admin:launcherPublish', (_e, exe: string) => adminCall('Publicando actualización del launcher', async (g) =>
    publishLauncherUpdate(g, await readInstallerBundle(String(exe)), progress)));
  ipcMain.handle('theme:get', () => theme());
  ipcMain.handle('theme:set', (_e, t: string) => {
    settings.theme = t === 'dark' ? 'dark' : 'light'; saveSettings(p.launcherConfig, settings);
    win?.setBackgroundColor(BG[theme()]);
    return theme();
  });
  ipcMain.handle('nick:locked', (_e, n: string) => isReserved(String(n)));
  const accounts = () => (settings.accounts ??= []);
  const setActive = (n: string | undefined) => {
    if (n) settings.nick = n; else delete settings.nick;
    saveSettings(p.launcherConfig, settings); push({ nick: n ?? null });
  };
  // Adds (or, with `replace`, renames) an account and makes it active.
  ipcMain.handle('login', (_e, n: string, pw?: string, replace?: string) => {
    n = String(n).trim();
    const err = canUseNick(n, pw == null ? undefined : String(pw));
    if (err) { log.warn('auth', `Nick rechazado (${n}): ${err}`); return err; }
    const list = accounts().filter((a) => a.toLowerCase() !== n.toLowerCase() && a !== replace);
    list.push(n); settings.accounts = list;
    setActive(n);
    log.info('auth', `Sesión offline: ${n}`);
    return null;
  });
  ipcMain.handle('account:list', () => ({ accounts: accounts(), active: settings.nick ?? null }));
  ipcMain.handle('account:use', (_e, n: string) => { if (accounts().includes(String(n))) setActive(String(n)); });
  ipcMain.handle('account:remove', (_e, n: string) => {
    settings.accounts = accounts().filter((a) => a !== String(n));
    setActive(settings.nick === String(n) ? settings.accounts[0] : settings.nick);
  });
  ipcMain.handle('logout', () => setActive(undefined));
  ipcMain.handle('pack:install', (_e, id: string) => run('Instalando modpack', String(id), (s) => installPack(String(id), s)));
  ipcMain.handle('pack:play', (_e, id: string) => play(String(id)));
  ipcMain.handle('pack:repair', (_e, id: string) => repair(String(id)));
  ipcMain.handle('pack:open', (_e, id: string) => shell.openPath(instanceDir(p.root, String(id))));
  ipcMain.handle('pack:select', (_e, id: string) => { settings.lastPack = String(id); saveSettings(p.launcherConfig, settings); });
  ipcMain.handle('cancel', () => { busy?.abort(); deviceAbort?.abort(); });
  ipcMain.handle('ram:set', (_e, mb: number) => {
    const r = clampRam(Number(mb), totalRamMb()); settings.ramMb = r.mb; saveSettings(p.launcherConfig, settings); return r;
  });
  ipcMain.handle('open', (_e, which: 'launcher' | 'logs') => shell.openPath(which === 'logs' ? p.logs : p.root));
  ipcMain.handle('root:change', async () => {
    if (busy || state.phase !== 'idle') return 'Espera a que termine la operación en curso.';
    const r = await dialog.showOpenDialog(win!, { title: `Elige dónde guardar ${DATA_DIR}`, properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const next = path.join(r.filePaths[0], DATA_DIR);
    if (path.resolve(next) === path.resolve(p.root)) return null;
    if (path.resolve(next).startsWith(path.resolve(p.root) + path.sep)) return 'No puedes elegir una carpeta dentro de la actual.';
    if (fs.existsSync(next) && fs.readdirSync(next).length && !fs.existsSync(path.join(next, 'instances'))) return `Esa carpeta ${DATA_DIR} ya existe y no es del launcher.`;
    busy = new AbortController(); // blocks play/repair during the copy
    push({ phase: 'busy', label: 'Copiando datos a la nueva ubicación…', done: 0, total: 0 });
    try {
      if (!fs.existsSync(next)) await fs.promises.cp(p.root, next, { recursive: true, errorOnExist: false });
      writeRootPointer(pointerFile, next);
      log.info('launcher', `Ubicación cambiada a ${next}. La anterior (${p.root}) no se borró.`);
    } catch (e) { busy = null; push({ phase: 'idle' }); return friendly(e, 'fs'); }
    app.relaunch(); app.exit(0);
    return null;
  });
  ipcMain.handle('skin:list', () => listSkins(p.launcherConfig));
  ipcMain.handle('skin:add', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Agregar skins', filters: [{ name: 'Skin PNG', extensions: ['png'] }], properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return null;
    const errs = r.filePaths.map((f) => { const e = addSkin(p.launcherConfig, f); return e ? `${path.basename(f)}: ${e}` : null; }).filter(Boolean);
    return errs.length ? errs.join('\n') : null;
  });
  ipcMain.handle('skin:rename', (_e, id: string, name: string) => renameSkin(p.launcherConfig, String(id), String(name)));
  ipcMain.handle('skin:slim', (_e, id: string, slim: boolean) => setSkinSlim(p.launcherConfig, String(id), !!slim));
  ipcMain.handle('skin:use', (_e, id: string | null) => useSkin(p.launcherConfig, id === null ? null : String(id)));
  ipcMain.handle('skin:remove', (_e, id: string) => removeSkin(p.launcherConfig, String(id)));
  ipcMain.handle('skin:reorder', (_e, ids: unknown) => reorderSkins(p.launcherConfig, Array.isArray(ids) ? ids.map(String) : []));
  ipcMain.handle('win', (_e, a: 'min' | 'close') => (a === 'min' ? win?.minimize() : win?.close()));

  // ----- admin auth -----
  ipcMain.handle('admin:deviceStart', async () => {
    if (!CFG.githubClientId) return { ok: false, error: 'Falta configurar el Client ID de GitHub. Usa un token mientras tanto.' };
    try {
      const dc = await startDeviceFlow(CFG.githubClientId);
      deviceAbort?.abort();
      const ac = (deviceAbort = new AbortController());
      pollDeviceFlow(CFG.githubClientId, dc, ac.signal)
        .then((t) => acceptToken(t))
        .then((login) => win?.webContents.send('admin:result', { ok: true, login }))
        .catch((e) => { if (!isAbort(e)) win?.webContents.send('admin:result', { ok: false, error: e?.status ? 'Tu cuenta de GitHub no tiene permiso de escritura en el repositorio.' : friendly(e, 'admin') }); });
      return { ok: true, code: dc.user_code, url: dc.verification_uri };
    } catch (e) { return { ok: false, error: friendly(e, 'admin') }; }
  });
  ipcMain.handle('admin:openVerify', () => shell.openExternal('https://github.com/login/device'));
  ipcMain.handle('admin:token', async (_e, t: string) => {
    deviceAbort?.abort(); // one login path at a time
    try { return { ok: true, login: await acceptToken(String(t).trim()) }; }
    catch (e) { log.warn('admin', 'Token rechazado', e instanceof Error ? e.message.slice(0, 80) : e); return { ok: false, error: 'Token inválido o sin permiso de escritura en el repositorio.' }; }
  });
  ipcMain.handle('admin:logout', async () => {
    deviceAbort?.abort();
    fs.rmSync(tokenFile(), { force: true });
    log.info('admin', `Sesión de administrador cerrada (${state.admin})`);
    push({ admin: null });
    await refreshCatalog();
  });

  // ----- admin catalog -----
  ipcMain.handle('admin:catalog', async () => {
    try { const { catalog: c } = await loadCatalog(gh()); return { ok: true, value: c.modpacks.map((m) => ({ ...m, remote: remote.get(m.id) ?? null })) }; }
    catch (e) { return { ok: false, error: friendly(e, 'admin') }; }
  });
  ipcMain.handle('admin:create', (_e, input) => adminCall('Creando modpack', (g) => createPack(g, input)));
  ipcMain.handle('admin:update', (_e, id: string, patch) => adminCall('Guardando cambios', (g) => updatePack(g, String(id), patch)));
  ipcMain.handle('admin:cover', async (_e, id: string) => {
    const r = await dialog.showOpenDialog(win!, { title: 'Imagen de portada', properties: ['openFile'], filters: [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
    if (r.canceled || !r.filePaths[0]) return { ok: true, value: null };
    return adminCall('Subiendo portada', (g) => setCover(g, CFG.repo, String(id), r.filePaths[0]));
  });
  ipcMain.handle('admin:publishState', (_e, id: string, published: boolean) => adminCall(published ? 'Validando y publicando' : 'Despublicando', (g) => setPublished(g, CFG.repo, String(id), !!published)));
  ipcMain.handle('admin:delete', (_e, id: string, confirmId: string) => {
    if (id !== confirmId) return { ok: false, error: 'El ID de confirmación no coincide.' };
    return adminCall('Eliminando modpack', (g) => deletePack(g, String(id)));
  });

  // ----- admin files per pack -----
  ipcMain.handle('admin:pick', async (_e, folder: string) => {
    const r = await dialog.showOpenDialog(win!, { title: `Archivos para ${folder}/`, properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
  });
  const currentManifest = async (id: string) => { try { return await fetchRemote(packSource(CFG.repo, entry(id))); } catch { return null; } };
  ipcMain.handle('admin:files', async (_e, id: string) => ({ current: await currentManifest(String(id)) }));
  ipcMain.handle('admin:preview', async (_e, id: string, adds: AddFile[], removes: string[], meta: PackMeta) => {
    try { const pl = await buildPublish(await currentManifest(id), adds, removes, { ...meta, name: entry(id).name }); return { ok: true, version: pl.next.version, added: pl.added, replaced: pl.replaced, removed: pl.removed }; }
    catch (e) { return { ok: false, error: friendly(e, 'admin') }; }
  });
  ipcMain.handle('admin:publishFiles', (_e, id: string, adds: AddFile[], removes: string[], meta: PackMeta) => adminCall('Publicando archivos', async (g) => {
    const m = entry(id);
    if (m.manifest_url) throw new Error('Este modpack usa un manifiesto externo; sus archivos se gestionan en ese servidor.');
    if (meta.version && !/^\d+\.\d+\.\d+$/.test(meta.version.trim())) throw new Error('La versión debe tener formato 1.2.3');
    const pl = await buildPublish(await currentManifest(id), adds, removes, { ...meta, name: m.name });
    await publish(g, m.tag, pl, progress);
    return pl.next.version;
  }));
}

// ---------- launcher self-update (feed: the Launcherupdate release, published from the Admin Panel) ----------
let updDownloading = false;
const sendUpdate = (u: Record<string, unknown>) => win?.webContents.send('update', u);
function setupSelfUpdate(): void {
  autoUpdater.setFeedURL({ provider: 'generic', url: `https://github.com/${CFG.repo}/releases/download/${LAUNCHER_TAG}` });
  autoUpdater.autoDownload = false; // the player confirms in the popup
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('update-available', (i) => { log.info('selfupdate', `Actualización disponible: ${i.version}`); sendUpdate({ state: 'available', version: i.version }); });
  autoUpdater.on('download-progress', (pr) => sendUpdate({ state: 'downloading', percent: pr.percent }));
  autoUpdater.on('update-downloaded', () => {
    sendUpdate({ state: 'installing' });
    setTimeout(() => autoUpdater.quitAndInstall(true, true), 900); // silent install, then reopen
  });
  autoUpdater.on('error', (e) => {
    log.warn('selfupdate', 'Autoactualización del launcher falló', e);
    // a failed background check stays silent; only a download the player started reports back
    if (updDownloading) { updDownloading = false; sendUpdate({ state: 'error', error: 'No se pudo descargar la actualización. Revisa tu conexión e inténtalo otra vez.' }); }
  });
  const check = () => autoUpdater.checkForUpdates().catch(() => { /* logged above */ });
  check();
  setInterval(check, 4 * 3600_000);
}

/** Transparent window, same bounds as the launcher, that plays the intro; the launcher appears once it ends. */
const BG = { light: '#F3E7C9', dark: '#2E1F2C' } as const;
const theme = (): 'light' | 'dark' => (settings.theme === 'dark' ? 'dark' : 'light');

function createIntro(bounds: Electron.Rectangle, onDone: () => void): void {
  const intro = new BrowserWindow({
    ...bounds, frame: false, transparent: true, resizable: false, show: false, hasShadow: false,
    backgroundColor: '#00000000', title: 'Vortex Launcher',
    icon: path.join(__dirname, '..', '..', 'assets', 'logos', 'vortex-512.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  let fired = false;
  const done = () => { if (fired) return; fired = true; onDone(); setTimeout(() => intro.isDestroyed() || intro.destroy(), 80); };
  intro.setMenu(null);
  intro.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  intro.webContents.on('will-navigate', (e) => e.preventDefault());
  intro.once('ready-to-show', () => intro.show());
  intro.on('page-title-updated', (_e, t) => { if (t === 'done') done(); }); // intro.js signals the end via the title, no preload needed
  intro.webContents.on('did-fail-load', done);
  setTimeout(done, 8000); // never keep the launcher hidden behind a stuck intro
  intro.loadFile(path.join(__dirname, '..', '..', 'src', 'renderer', 'intro.html'), { query: { theme: theme() } });
}

function createWindow(): void {
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1180, wa.width); const height = Math.min(720, wa.height);
  const bounds = { width, height, x: wa.x + Math.round((wa.width - width) / 2), y: wa.y + Math.round((wa.height - height) / 2) };
  let introDone = false; let mainReady = false;
  const reveal = () => { if (introDone && mainReady) { win!.show(); win!.focus(); } };
  createIntro(bounds, () => { introDone = true; reveal(); });
  win = new BrowserWindow({
    ...bounds, minWidth: 960, minHeight: 620, frame: false, show: false,
    backgroundColor: BG[theme()], title: 'Vortex Launcher',
    icon: path.join(__dirname, '..', '..', 'assets', 'logos', 'vortex-512.png'),
    webPreferences: { preload: path.join(__dirname, '..', 'preload', 'index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => { mainReady = true; reveal(); });
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 2) log.warn('ui', message); });
  win.webContents.on('render-process-gone', (_e, d) => log.error('ui', `Renderer cerrado: ${d.reason}`));
  win.loadFile(path.join(__dirname, '..', '..', 'src', 'renderer', 'index.html'));
}

// Renamed to Vortex: keep the old userData folder so the admin token and custom data location survive the update.
if (app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'Watussi Launcher'));
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { win?.restore(); win?.focus(); });
  app.whenReady().then(async () => {
    pointerFile = path.join(app.getPath('userData'), 'location.json');
    // dev/test only: WATUSSI_ROOT points the launcher at a throwaway folder
    const root = (!app.isPackaged && process.env.WATUSSI_ROOT) || resolveRoot(app.getPath('appData'), pointerFile);
    p = P(root);
    await ensureTree(root);
    initLog(p.logs);
    log.info('launcher', `Vortex Launcher ${app.getVersion()} · datos en ${root}`);
    settings = loadSettings(p.launcherConfig);
    // v1.1 kept a single nick; reserved ones must be re-added with the password.
    if (!settings.accounts) settings.accounts = settings.nick && !isReserved(settings.nick) ? [settings.nick] : [];
    if (settings.nick && !settings.accounts.includes(settings.nick)) delete settings.nick;
    state.nick = settings.nick ?? null;
    registerIpc();
    createWindow();
    discord?.start(); presence();
    win!.webContents.once('did-finish-load', async () => {
      const t = readToken();
      if (t) {
        try { push({ admin: await new GitHub(t, CFG.repo).user() }); }
        catch (e: any) { if (e?.status === 401) fs.rmSync(tokenFile(), { force: true }); }
      }
      await run('Cargando catálogo', null, () => refreshCatalog());
    });
    if (!app.isPackaged && process.env.WATUSSI_SHOT) {
      // dev only: screenshot after the intro so UI can be checked headlessly
      setTimeout(async () => {
        if (process.env.WATUSSI_SHOT_EVAL) { await win!.webContents.executeJavaScript(process.env.WATUSSI_SHOT_EVAL); await new Promise((r) => setTimeout(r, 4000)); }
        const click = process.env.WATUSSI_SHOT_CLICK; // comma-separated element ids to click first
        for (const id of click ? click.split(',') : []) {
          await win!.webContents.executeJavaScript(`document.getElementById(${JSON.stringify(id)})?.click()`);
          await new Promise((r) => setTimeout(r, 700));
        }
        fs.writeFileSync(process.env.WATUSSI_SHOT!, (await win!.webContents.capturePage()).toPNG());
      }, Number(process.env.WATUSSI_SHOT_MS ?? 3500));
    }
    if (app.isPackaged) setupSelfUpdate();
    // dev only: show the update popup without a real release
    if (!app.isPackaged && process.env.WATUSSI_FAKE_UPDATE) win!.webContents.once('did-finish-load', () => sendUpdate({ state: 'available', version: process.env.WATUSSI_FAKE_UPDATE }));
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => discord?.stop());
}
