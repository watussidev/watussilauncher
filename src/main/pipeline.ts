import fs from 'fs';
import path from 'path';
import { Paths } from './paths';
import { ensureJava, javaHome, javaInfo } from './java/java';
import { installVanilla, readVersion, nativesDir } from './minecraft/install';
import { ensureForge } from './forge/forge';
import { fetchRemote, planUpdate, applyUpdate, readInstalled, releaseBaseUrl, Modpack } from './modpack/manifest';
import { buildArgs } from './launch/args';
import { isAbort } from './net/download';
import { log } from './log';

export type Progress = (label: string, done: number, total: number) => void;

export interface PackSource { repo: string; tag: string; }

/** Turns low-level failures into something a player can act on. Details stay in the log. */
export function friendly(e: unknown, scope: string): string {
  const m = e instanceof Error ? e.message : String(e);
  if (isAbort(e)) return 'Operación cancelada.';
  if (/ENOTFOUND|ECONNRESET|ETIMEDOUT|fetch failed|EAI_AGAIN|ECONNREFUSED/i.test(m) || /fetch failed/.test(String((e as any)?.cause ?? ''))) return 'No hay conexión con el servidor de descargas. Revisa tu internet y vuelve a intentarlo.';
  if (/HTTP 404/.test(m) && scope === 'modpack') return 'No se encontró el modpack publicado. Puede que todavía no haya ninguna versión.';
  if (/ENOSPC/.test(m)) return 'No queda espacio en el disco.';
  if (/EPERM|EACCES|EBUSY/.test(m)) return 'Un archivo está bloqueado. Cierra Minecraft y vuelve a intentarlo.';
  if (/corrupto/i.test(m)) return 'Un archivo se descargó dañado. Vuelve a intentarlo o usa "Reparar instalación".';
  return m;
}

/** Fetches the remote manifest and syncs the instance. Returns the manifest in effect. */
export async function syncModpack(p: Paths, src: PackSource, signal: AbortSignal, onProgress: Progress): Promise<{ pack: Modpack; changed: number }> {
  onProgress('Buscando actualizaciones', 0, 0);
  const remote = await fetchRemote(src.repo, src.tag, signal);
  const installed = readInstalled(p.instance);
  onProgress('Verificando archivos del modpack', 0, 0);
  const plan = await planUpdate(p.instance, remote, installed);
  const changed = plan.download.length + plan.remove.length;
  if (changed > 0 || installed?.version !== remote.version) {
    log.info('updater', `Actualizando ${installed?.version ?? '(nada)'} → ${remote.version}: ${plan.download.length} descargas, ${plan.remove.length} borrados`);
    await applyUpdate(p.instance, remote, plan, { baseUrl: releaseBaseUrl(src.repo, src.tag), signal, onProgress: (d, t) => onProgress('Actualizando modpack', d, t) });
  }
  return { pack: remote, changed };
}

/** Java + Minecraft + Forge for the given pack; idempotent. Returns what is needed to launch. */
export async function prepareGame(p: Paths, pack: Modpack, signal: AbortSignal, onProgress: Progress): Promise<{ javaExe: string; versionId: string }> {
  const vanilla = await installVanilla(pack.minecraft, p, { signal, onProgress });
  const major = vanilla.javaVersion?.majorVersion ?? 17;
  const javaExe = await ensureJava(major, p.runtimeJava, p.downloads, { signal, onProgress: (d, t) => onProgress(`Descargando Java ${major}`, d, t) });
  onProgress('Instalando Forge', 0, 0);
  const versionId = await ensureForge(pack.minecraft, pack.forge, p, javaExe, { signal, onLog: (l) => onProgress(`Instalando Forge: ${l.slice(0, 60)}`, 0, 0) });
  return { javaExe, versionId };
}

export function gameArgv(p: Paths, versionId: string, nick: string, uuid: string, ramMb: number, launcherVersion: string): string[] {
  const child = readVersion(p, versionId);
  const parent = readVersion(p, child.inheritsFrom ?? versionId);
  const childJar = path.join(p.versions, child.id, `${child.id}.jar`);
  const parentJar = path.join(p.versions, parent.id, `${parent.id}.jar`);
  if (child.id !== parent.id && (!fs.existsSync(childJar) || fs.statSync(childJar).size !== fs.statSync(parentJar).size)) fs.copyFileSync(parentJar, childJar);
  const a = buildArgs(child, parent, {
    librariesDir: p.libraries, versionsDir: p.versions, assetsDir: p.assets, instanceDir: p.instance,
    nativesDir: nativesDir(p, parent.id), nick, uuid, ramMb, launcherVersion,
  });
  return [...a.jvm, a.mainClass, ...a.game];
}

export async function javaSummary(p: Paths): Promise<string> {
  try {
    const dirs = fs.readdirSync(p.runtimeJava).filter((d) => fs.existsSync(path.join(p.runtimeJava, d, 'bin', 'java.exe')));
    if (!dirs.length) return 'No instalado todavía (se instalará al jugar)';
    return (await javaInfo(javaHome(p.runtimeJava, Number(dirs[0])))).split('\n').slice(0, 2).join(' · ');
  } catch { return 'No instalado todavía (se instalará al jugar)'; }
}
