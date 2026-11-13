import { app, BrowserWindow, ipcMain, shell, dialog, safeStorage } from 'electron';
import fs from 'fs';
import path from 'path';
import { autoUpdater } from 'electron-updater';
import { P, Paths, ensureTree, resolveRoot, writeRootPointer } from './paths';
import { initLog, log } from './log';
import { loadSettings, saveSettings, Settings } from './config';
import { validateNick, offlineUuid } from './auth/offline';
import { clampRam, totalRamMb, MIN_RAM_MB } from './system';
import { syncModpack, prepareGame, gameArgv, friendly, javaSummary } from './pipeline';
import { readInstalled, fetchRemote, Modpack } from './modpack/manifest';
import { forgeVersionId } from './forge/forge';
import { versionJsonPath } from './minecraft/install';
import { launchGame } from './launch/launch';
import { GitHub, buildPublish, publish, AddFile } from './admin/publish';
import { isAbort } from './net/download';

const PACK: { name: string; repo: string; tag: string } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'modpack.json'), 'utf8'));

interface State {
  phase: 'idle' | 'busy' | 'playing';
  label: string;
  done: number;
  total: number;
  mcStatus: string;
  updateStatus: string;
  error: string | null;
  installedVersion: string | null;
  nick: string | null;
}

let win: BrowserWindow | null = null;
let p: Paths;
let settings: Settings;
let pointerFile: string;
let busy: AbortController | null = null;
const state: State = { phase: 'idle', label: '', done: 0, total: 0, mcStatus: 'Comprobando…', updateStatus: 'Comprobando…', error: null, installedVersion: null, nick: null };

function push(patch: Partial<State> = {}): void {
  Object.assign(state, patch);
  win?.webContents.send('state', state);
}

const progress = (label: string, done: number, total: number) => push({ label, done, total });

/** Serializes long operations; PLAY stays disabled while one is running. */
async function run<T>(name: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
  if (busy || state.phase !== 'idle') return;
  busy = new AbortController();
  push({ phase: 'busy', error: null, label: name, done: 0, total: 0 });
  try {
    return await fn(busy.signal);
  } catch (e) {
    log.error('launcher', `${name} falló`, e);
    push({
      error: isAbort(e) ? null : friendly(e, 'modpack'), label: isAbort(e) ? 'Cancelado' : '',
      mcStatus: state.mcStatus.endsWith('…') ? 'Pendiente' : state.mcStatus,
      updateStatus: state.updateStatus.endsWith('…') ? 'No se pudo comprobar' : state.updateStatus,
    });
  } finally {
    busy = null;
    if ((state.phase as State['phase']) === 'busy') push({ phase: 'idle' });
  }
}

/** Updates the modpack; if offline but something is installed, the player can still play. */
async function syncOrOffline(signal: AbortSignal): Promise<Modpack> {
  try {
    const { pack, changed } = await syncModpack(p, PACK, signal, progress);
    push({ installedVersion: pack.version, updateStatus: changed ? `Actualizado a ${pack.version}` : 'Al día' });
    return pack;
  } catch (e) {
    const local = readInstalled(p.instance);
    if (isAbort(e) || !local) throw e;
    log.warn('updater', 'No se pudo comprobar actualizaciones; usando versión instalada', e);
    push({ updateStatus: `Sin conexión: usando ${local.version}` });
    return local;
  }
}

async function prepareAll(signal: AbortSignal): Promise<{ javaExe: string; versionId: string }> {
  const pack = await syncOrOffline(signal);
  push({ mcStatus: 'Preparando…' });
  const r = await prepareGame(p, pack, signal, progress);
  push({ mcStatus: `Listo · Minecraft ${pack.minecraft} · Forge ${pack.forge}`, label: 'Listo para jugar', done: 1, total: 1 });
  return r;
}

async function play(): Promise<void> {
  if (!settings.nick) { push({ error: 'Inicia sesión con un nickname primero.' }); return; }
  const nick = settings.nick;
  const r = await run('Preparando Minecraft', prepareAll);
  if (!r) return;
  try {
    const ram = clampRam(settings.ramMb, totalRamMb()).mb;
    const argv = gameArgv(p, r.versionId, nick, offlineUuid(nick), ram, app.getVersion());
    push({ phase: 'playing', label: 'Minecraft en ejecución', mcStatus: 'Jugando' });
    launchGame(r.javaExe, argv, p.instance, p.logs, (code) => {
      const crashed = code !== 0 && code !== null;
      push({ phase: 'idle', label: '', mcStatus: crashed ? 'Minecraft se cerró con un error' : 'Listo', error: crashed ? `Minecraft se cerró inesperadamente (código ${code}). Revisa los logs.` : null });
      win?.restore();
    });
    win?.minimize();
  } catch (e) {
    log.error('launch', 'Error preparando el lanzamiento', e);
    push({ phase: 'idle', error: friendly(e, 'launch') });
  }
}

async function repair(): Promise<void> {
  await run('Reparando instalación', async (signal) => {
    const pack = readInstalled(p.instance) ?? (await fetchRemote(PACK.repo, PACK.tag, signal));
    // force Forge re-install; libraries, assets and modpack files get re-hashed by the normal path
    fs.rmSync(versionJsonPath(p, forgeVersionId(pack.minecraft, pack.forge)), { force: true });
    await prepareAll(signal);
    push({ label: 'Instalación reparada' });
  });
}

// ---------- admin token (encrypted with Windows DPAPI via safeStorage) ----------
const tokenFile = () => path.join(p.launcherConfig, 'admin.token');
function readToken(): string | null {
  try { return safeStorage.decryptString(fs.readFileSync(tokenFile())); } catch { return null; }
}
const gh = () => { const t = readToken(); if (!t) throw new Error('Modo administrador no activado.'); return new GitHub(t, PACK.repo); };

function registerIpc(): void {
  ipcMain.handle('state:get', () => state);
  ipcMain.handle('info', async () => ({
    launcherVersion: app.getVersion(), packName: PACK.name, repo: PACK.repo, tag: PACK.tag, root: p.root,
    ramMb: settings.ramMb, totalRamMb: totalRamMb(), minRamMb: MIN_RAM_MB, maxRamMb: clampRam(1e9, totalRamMb()).mb,
    java: await javaSummary(p), installed: readInstalled(p.instance), admin: !!readToken(),
  }));
  ipcMain.handle('nick:validate', (_e, n: string) => validateNick(String(n)));
  ipcMain.handle('login', (_e, n: string) => {
    const err = validateNick(String(n));
    if (err) { log.warn('auth', `Nick rechazado: ${err}`); return err; }
    settings.nick = n; saveSettings(p.launcherConfig, settings); push({ nick: n });
    log.info('auth', `Sesión offline: ${n}`);
    return null;
  });
  ipcMain.handle('logout', () => { delete settings.nick; saveSettings(p.launcherConfig, settings); push({ nick: null }); });
  ipcMain.handle('play', () => play());
  ipcMain.handle('cancel', () => busy?.abort());
  ipcMain.handle('repair', () => repair());
  ipcMain.handle('check', () => run('Buscando actualizaciones', prepareAll));
  ipcMain.handle('ram:set', (_e, mb: number) => {
    const r = clampRam(Number(mb), totalRamMb()); settings.ramMb = r.mb; saveSettings(p.launcherConfig, settings); return r;
  });
  ipcMain.handle('open', (_e, which: 'launcher' | 'instance' | 'logs') => shell.openPath(which === 'instance' ? p.instance : which === 'logs' ? p.logs : p.root));
  ipcMain.handle('root:change', async () => {
    if (busy || state.phase === 'playing') return 'Espera a que termine la operación en curso.';
    const r = await dialog.showOpenDialog(win!, { title: 'Elige dónde guardar .watussi', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const next = path.join(r.filePaths[0], '.watussi');
    if (path.resolve(next) === path.resolve(p.root)) return null;
    if (path.resolve(next).startsWith(path.resolve(p.root) + path.sep)) return 'No puedes elegir una carpeta dentro de la actual.';
    if (fs.existsSync(next) && fs.readdirSync(next).length && !fs.existsSync(path.join(next, 'instances'))) return 'Esa carpeta .watussi ya existe y no es del launcher.';
    busy = new AbortController(); // blocks play/repair/check during the copy
    push({ phase: 'busy', label: 'Copiando datos a la nueva ubicación…', done: 0, total: 0 });
    try {
      if (!fs.existsSync(next)) await fs.promises.cp(p.root, next, { recursive: true, errorOnExist: false });
      writeRootPointer(pointerFile, next);
      log.info('launcher', `Ubicación cambiada a ${next}. La anterior (${p.root}) no se borró.`);
    } catch (e) { busy = null; push({ phase: 'idle' }); return friendly(e, 'fs'); }
    app.relaunch(); app.exit(0);
    return null;
  });
  ipcMain.handle('win', (_e, a: 'min' | 'close') => (a === 'min' ? win?.minimize() : win?.close()));

  // admin
  ipcMain.handle('admin:setToken', async (_e, t: string) => {
    if (!safeStorage.isEncryptionAvailable()) return 'El cifrado de Windows no está disponible.';
    try { await new GitHub(String(t).trim(), PACK.repo).checkAccess(); }
    catch (e) { log.warn('admin', 'Token rechazado', e instanceof Error ? e.message.slice(0, 80) : e); return 'Token inválido o sin permiso de escritura en el repositorio.'; }
    fs.writeFileSync(tokenFile(), safeStorage.encryptString(String(t).trim()));
    return null;
  });
  ipcMain.handle('admin:clearToken', () => fs.rmSync(tokenFile(), { force: true }));
  ipcMain.handle('admin:load', async () => {
    const rel = await gh().getRelease(PACK.tag);
    let current: Modpack | null = null;
    try { current = await fetchRemote(PACK.repo, PACK.tag); } catch { /* first publish */ }
    return { current, releaseExists: !!rel };
  });
  ipcMain.handle('admin:pick', async (_e, folder: string) => {
    const r = await dialog.showOpenDialog(win!, { title: `Archivos para ${folder}/`, properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
  });
  const plan = async (adds: AddFile[], removes: string[], meta: { minecraft: string; forge: string }) => {
    let current: Modpack | null = null;
    try { current = await fetchRemote(PACK.repo, PACK.tag); } catch { /* first publish */ }
    return buildPublish(current, adds, removes, { ...meta, name: PACK.name });
  };
  ipcMain.handle('admin:preview', async (_e, adds: AddFile[], removes: string[], meta) => {
    try { const pl = await plan(adds, removes, meta); return { ok: true, version: pl.next.version, added: pl.added, replaced: pl.replaced, removed: pl.removed }; }
    catch (e) { return { ok: false, error: friendly(e, 'admin') }; }
  });
  ipcMain.handle('admin:publish', async (_e, adds: AddFile[], removes: string[], meta) => {
    if (busy) return 'Espera a que termine la operación en curso.';
    busy = new AbortController();
    push({ phase: 'busy', label: 'Publicando modpack', error: null });
    try {
      const pl = await plan(adds, removes, meta);
      await publish(gh(), PACK.tag, pl, progress);
      return null;
    } catch (e) {
      log.error('admin', 'Publicación fallida', e);
      return friendly(e, 'admin');
    } finally { busy = null; push({ phase: 'idle' }); }
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1080, height: 680, minWidth: 900, minHeight: 600, frame: false, show: false,
    backgroundColor: '#0b0d12', title: 'Watussi Launcher',
    icon: path.join(__dirname, '..', '..', 'assets', 'logos', 'logo-512.png'),
    webPreferences: { preload: path.join(__dirname, '..', 'preload', 'index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => win!.show());
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 2) log.warn('ui', message); });
  win.webContents.on('render-process-gone', (_e, d) => log.error('ui', `Renderer cerrado: ${d.reason}`));
  win.loadFile(path.join(__dirname, '..', '..', 'src', 'renderer', 'index.html'));
}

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
    log.info('launcher', `Watussi Launcher ${app.getVersion()} · datos en ${root}`);
    settings = loadSettings(p.launcherConfig);
    state.nick = settings.nick ?? null;
    state.installedVersion = readInstalled(p.instance)?.version ?? null;
    registerIpc();
    createWindow();
    win!.webContents.once('did-finish-load', () => { void run('Comprobando actualizaciones', prepareAll); });
    if (!app.isPackaged && process.env.WATUSSI_SHOT) {
      // dev only: screenshot after the intro so UI can be checked headlessly
      setTimeout(async () => fs.writeFileSync(process.env.WATUSSI_SHOT!, (await win!.webContents.capturePage()).toPNG()), Number(process.env.WATUSSI_SHOT_MS ?? 3500));
    }
    if (app.isPackaged) {
      autoUpdater.allowPrerelease = false; // the modpack lives in a pre-release; launcher versions are v* releases
      autoUpdater.on('error', (e) => log.warn('selfupdate', 'Autoactualización del launcher falló', e));
      autoUpdater.checkForUpdatesAndNotify().catch(() => { /* logged above */ });
    }
  });
  app.on('window-all-closed', () => app.quit());
}
