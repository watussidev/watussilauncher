import { describe, it, expect } from 'vitest';
import { canUseNick, isReserved } from '../src/main/auth/accounts';

describe('reserved nicknames', () => {
  it('matches reserved names case-insensitively', () => {
    expect(isReserved('DamiPro')).toBe(true);
    expect(isReserved('watussidev')).toBe(true);
    expect(isReserved('Steve')).toBe(false);
  });
  it('free nicks need no password', () => expect(canUseNick('Steve', undefined)).toBeNull());
  it('reserved nicks need the right password', () => {
    expect(canUseNick('ddamilol', undefined)).toMatch(/protegido/);
    expect(canUseNick('ddamilol', 'nope', 0)).toMatch(/incorrecta/);
    expect(canUseNick('WatussiDEV', 'damiprojeje', 0)).toBeNull();
  });
  it('locks out after 5 wrong tries in a minute', () => {
    const t = 10_000_000;
    for (let i = 0; i < 5; i++) canUseNick('damipro', 'x', t);
    expect(canUseNick('damipro', 'damiprojeje', t + 1)).toMatch(/Demasiados/);
    expect(canUseNick('damipro', 'damiprojeje', t + 61_000)).toBeNull();
  });
});
