import fs from 'fs';
import path from 'path';
import { Paths } from './paths';
import { ensureJava, javaHome, javaInfo } from './java/java';
import { installVanilla, readVersion, nativesDir } from './minecraft/install';
import { ensureLoader, LOADER_LABEL } from './loaders/loaders';
import { fetchRemote, planUpdate, applyUpdate, readInstalled, Modpack, PackSource } from './modpack/manifest';
import { buildArgs } from './launch/args';
import { isAbort } from './net/download';
import { log } from './log';

export type Progress = (label: string, done: number, total: number) => void;

/** Turns low-level failures into something a player can act on. Details stay in the log. */
export function friendly(e: unknown, scope: string): string {
  const m = e instanceof Error ? e.message : String(e);
  if (isAbort(e)) return 'Operación cancelada.';
  if (/ENOTFOUND|ECONNRESET|ETIMEDOUT|fetch failed|EAI_AGAIN|ECONNREFUSED/i.test(m) || /fetch failed/.test(String((e as any)?.cause ?? ''))) return 'No hay conexión con el servidor de descargas. Revisa tu internet y vuelve a intentarlo.';
  if (/HTTP 404/.test(m) && scope === 'modpack') return 'Este modpack todavía no tiene archivos publicados.';
  if (/ENOSPC/.test(m)) return 'No queda espacio en el disco.';
  if (/EPERM|EACCES|EBUSY/.test(m)) return 'Un archivo está bloqueado. Cierra Minecraft y vuelve a intentarlo.';
  if (/corrupto/i.test(m)) return 'Un archivo se descargó dañado. Vuelve a intentarlo o usa "Reparar".';
  if (/GitHub 401/.test(m)) return 'La sesión de administrador caducó o fue revocada. Inicia sesión otra vez.';
  if (/GitHub 403/.test(m)) return 'Tu cuenta de GitHub no tiene permiso para esta operación.';
  return m;
}

/** Fetches this pack's manifest and syncs only its own instance folder. */
export async function syncModpack(instDir: string, src: PackSource, signal: AbortSignal, onProgress: Progress): Promise<{ pack: Modpack; changed: number }> {
  onProgress('Buscando actualizaciones', 0, 0);
  const remote = await fetchRemote(src, signal);
  const installed = readInstalled(instDir);
  onProgress('Verificando archivos del modpack', 0, 0);
  const plan = await planUpdate(instDir, remote, installed);
  const changed = plan.download.length + plan.remove.length;
  if (changed > 0 || installed?.version !== remote.version) {
    log.info('updater', `[${path.basename(instDir)}] ${installed?.version ?? '(nada)'} → ${remote.version}: ${plan.download.length} descargas, ${plan.remove.length} borrados`);
    await applyUpdate(instDir, remote, plan, { baseUrl: src.baseUrl, signal, onProgress: (d, t) => onProgress('Actualizando modpack', d, t) });
  }
  return { pack: remote, changed };
}

/** Java + Minecraft + mod loader for the given pack; idempotent and shared across instances. */
export async function prepareGame(p: Paths, pack: Pick<Modpack, 'minecraft' | 'loader' | 'loaderVersion' | 'java'>, signal: AbortSignal, onProgress: Progress): Promise<{ javaExe: string; versionId: string }> {
  const vanilla = await installVanilla(pack.minecraft, p, { signal, onProgress });
  const major = pack.java ?? vanilla.javaVersion?.majorVersion ?? 17;
  const javaExe = await ensureJava(major, p.runtimeJava, p.downloads, { signal, onProgress: (d, t) => onProgress(`Descargando Java ${major}`, d, t) });
  const name = LOADER_LABEL[pack.loader];
  onProgress(`Instalando ${name}`, 0, 0);
  const versionId = await ensureLoader(pack.loader, pack.minecraft, pack.loaderVersion, p, javaExe, { signal, onLog: (l) => onProgress(`Instalando ${name}: ${l.slice(0, 60)}`, 0, 0) });
  return { javaExe, versionId };
}

export function gameArgv(p: Paths, instDir: string, versionId: string, nick: string, uuid: string, ramMb: number, launcherVersion: string): string[] {
  const child = readVersion(p, versionId);
  const parent = readVersion(p, child.inheritsFrom ?? versionId);
  const childJar = path.join(p.versions, child.id, `${child.id}.jar`);
  const parentJar = path.join(p.versions, parent.id, `${parent.id}.jar`);
  if (child.id !== parent.id && (!fs.existsSync(childJar) || fs.statSync(childJar).size !== fs.statSync(parentJar).size)) fs.copyFileSync(parentJar, childJar);
  const a = buildArgs(child, parent, {
    librariesDir: p.libraries, versionsDir: p.versions, assetsDir: p.assets, instanceDir: instDir,
    nativesDir: nativesDir(p, parent.id), nick, uuid, ramMb, launcherVersion,
  });
  return [...a.jvm, a.mainClass, ...a.game];
}

export async function javaSummary(p: Paths): Promise<string> {
  try {
    const dirs = fs.readdirSync(p.runtimeJava).filter((d) => fs.existsSync(path.join(p.runtimeJava, d, 'bin', 'java.exe')));
    if (!dirs.length) return 'No instalado todavía (se instalará al jugar)';
    const out: string[] = [];
    for (const d of dirs) out.push((await javaInfo(javaHome(p.runtimeJava, Number(d)))).split('\n')[0]);
    return out.join(' · ');
  } catch { return 'No instalado todavía (se instalará al jugar)'; }
}
