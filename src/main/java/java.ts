import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import extract from 'extract-zip';
import { download, fetchJson } from '../net/download';
import { log } from '../log';

interface AdoptiumAsset { binary: { package: { link: string; checksum: string; size: number; name: string } }; release_name: string; }

export function javaHome(runtimeJavaDir: string, major: number): string { return path.join(runtimeJavaDir, String(major)); }

/** Runs `java -version` and returns its banner; rejects if the binary can't run. */
export function javaInfo(home: string): Promise<string> {
  return new Promise((res, rej) => {
    execFile(path.join(home, 'bin', 'java.exe'), ['-version'], { timeout: 20000, windowsHide: true }, (err, _out, stderr) => {
      if (err) rej(err); else res(stderr.trim());
    });
  });
}

/** Ensures Temurin JRE `major` x64 lives in runtime/java/<major>; returns path to javaw.exe. */
export async function ensureJava(major: number, runtimeJavaDir: string, downloadsDir: string, o: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<string> {
  const home = javaHome(runtimeJavaDir, major);
  try {
    const banner = await javaInfo(home);
    if (banner.includes(`version "${major}`)) return path.join(home, 'bin', 'javaw.exe');
  } catch { /* not installed or broken */ }

  log.info('java', `Instalando Temurin JRE ${major}`);
  const assets = await fetchJson<AdoptiumAsset[]>(
    `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=x64&image_type=jre&os=windows&vendor=eclipse`, {}, o.signal);
  const pkg = assets.find((a) => a.binary.package.name.endsWith('.zip'))?.binary.package;
  if (!pkg) throw new Error(`No se encontró Java ${major} para Windows x64 en Adoptium`);
  if (!pkg.link.startsWith('https://github.com/adoptium/')) throw new Error('URL de Java no confiable');

  const zip = path.join(downloadsDir, pkg.name);
  let done = 0;
  await download({ url: pkg.link, dest: zip, sha256: pkg.checksum, size: pkg.size, signal: o.signal, onProgress: (d) => o.onProgress?.((done += d), pkg.size) });

  const tmp = home + '.extract';
  await fs.promises.rm(tmp, { recursive: true, force: true });
  await extract(zip, { dir: tmp });
  const inner = fs.readdirSync(tmp).find((d) => fs.existsSync(path.join(tmp, d, 'bin', 'java.exe')));
  if (!inner) throw new Error('El paquete de Java no contiene bin/java.exe');
  await fs.promises.rm(home, { recursive: true, force: true });
  await fs.promises.rename(path.join(tmp, inner), home);
  await fs.promises.rm(tmp, { recursive: true, force: true });
  await fs.promises.rm(zip, { force: true });

  const banner = await javaInfo(home);
  if (!banner.includes(`version "${major}`)) throw new Error(`Java instalado no responde como versión ${major}: ${banner}`);
  log.info('java', banner.split('\n')[0]);
  return path.join(home, 'bin', 'javaw.exe');
}
