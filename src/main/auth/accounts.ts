import crypto from 'crypto';
import { validateNick } from './offline';

/** Staff nicknames on the server; compared case-insensitively. */
const RESERVED = new Set(['damipro', 'ddamilol', 'watussidev']);
// Only a salted scrypt hash ships, never the password itself.
const SALT = Buffer.from('3071309bd76e7f7d5402a2c787d9fc9b', 'hex');
const HASH = Buffer.from('d6af9912ab83ea24fd03ab5a72a89df7116b39a690f51ae26f8aa3169a9312d3', 'hex');

export const isReserved = (nick: string) => RESERVED.has(nick.toLowerCase());

const fails: number[] = [];
const WINDOW_MS = 60_000; const MAX_FAILS = 5;

/** Null when the password unlocks reserved nicks; otherwise a Spanish error. Throttles to 5 wrong tries per minute. */
export function checkReservedPassword(pw: string, now = Date.now()): string | null {
  while (fails.length && now - fails[0] > WINDOW_MS) fails.shift();
  if (fails.length >= MAX_FAILS) return 'Demasiados intentos. Espera un minuto.';
  const ok = crypto.timingSafeEqual(crypto.scryptSync(String(pw), SALT, 32, { N: 16384 }), HASH);
  if (ok) return null;
  fails.push(now);
  return 'Contraseña incorrecta.';
}

/** Validates a nick to add as an account; reserved nicks need the staff password. */
export function canUseNick(nick: string, pw: string | undefined, now?: number): string | null {
  const err = validateNick(nick);
  if (err) return err;
  if (!isReserved(nick)) return null;
  if (!pw) return 'Este nickname está protegido. Escribe la contraseña.';
  return checkReservedPassword(pw, now);
}
