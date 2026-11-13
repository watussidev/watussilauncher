import os from 'os';

export const MIN_RAM_MB = 2048;

export function totalRamMb(): number { return Math.floor(os.totalmem() / 1024 / 1024); }

/** Keeps at least 2 GB for Windows; never below 2 GB for the game. */
export function clampRam(mb: number, totalMb: number): { mb: number; clamped: boolean } {
  if (typeof mb !== 'number' || !Number.isFinite(mb)) return { mb: Math.min(4096, Math.max(MIN_RAM_MB, totalMb - 2048)), clamped: true };
  const max = Math.max(MIN_RAM_MB, totalMb - 2048);
  const v = Math.min(max, Math.max(MIN_RAM_MB, Math.round(mb)));
  return { mb: v, clamped: v !== mb };
}
