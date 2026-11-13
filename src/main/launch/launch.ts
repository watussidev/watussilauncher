import fs from 'fs';
import path from 'path';
import { spawn, ChildProcess } from 'child_process';
import { log } from '../log';

/** Starts the game detached from the launcher UI; argv is passed as an array (no shell). */
export function launchGame(javaExe: string, argv: string[], cwd: string, logsDir: string, onExit: (code: number | null) => void): ChildProcess {
  const out = fs.createWriteStream(path.join(logsDir, 'minecraft-latest.log'));
  const cp = spawn(javaExe, argv, { cwd, shell: false, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] });
  cp.stdout!.pipe(out, { end: false });
  cp.stderr!.pipe(out, { end: false });
  cp.on('error', (e) => { log.error('launch', 'No se pudo iniciar Minecraft', e); out.end(); onExit(-1); });
  cp.on('exit', (code) => { log.info('launch', `Minecraft cerrado (código ${code})`); out.end(); onExit(code); });
  log.info('launch', `Minecraft iniciado (pid ${cp.pid})`);
  return cp;
}
