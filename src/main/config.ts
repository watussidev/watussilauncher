import fs from 'fs';
import path from 'path';

export interface Settings { nick?: string; accounts?: string[]; ramMb: number; lastPack?: string; theme?: 'light' | 'dark'; }

const DEFAULTS: Settings = { ramMb: 4096 };

export function loadSettings(configDir: string): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8')) };
  } catch { return { ...DEFAULTS }; }
}

export function saveSettings(configDir: string, s: Settings): void {
  fs.mkdirSync(configDir, { recursive: true });
  const f = path.join(configDir, 'settings.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify(s, null, 2));
  fs.renameSync(f + '.tmp', f);
}
