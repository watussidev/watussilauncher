import fs from 'fs';
import path from 'path';

let logDir: string | null = null;

export function initLog(dir: string): void {
  logDir = dir;
  fs.mkdirSync(dir, { recursive: true });
  // keep the 10 newest log files
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('launcher-')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - 10))) fs.rmSync(path.join(dir, f), { force: true });
}

function write(level: string, scope: string, msg: string, err?: unknown): void {
  const detail = err instanceof Error ? ` | ${err.stack ?? err.message}` : err ? ` | ${String(err)}` : '';
  const line = `${new Date().toISOString()} [${level}] [${scope}] ${msg}${detail}\n`;
  if (level === 'ERROR') process.stderr.write(line); else process.stdout.write(line);
  if (!logDir) return;
  try { fs.appendFileSync(path.join(logDir, `launcher-${new Date().toISOString().slice(0, 10)}.log`), line); } catch { /* disk issue: still printed */ }
}

export const log = {
  info: (scope: string, msg: string) => write('INFO', scope, msg),
  warn: (scope: string, msg: string, err?: unknown) => write('WARN', scope, msg, err),
  error: (scope: string, msg: string, err?: unknown) => write('ERROR', scope, msg, err),
};
