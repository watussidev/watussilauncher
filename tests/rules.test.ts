import { describe, it, expect } from 'vitest';
import { ruleAllows } from '../src/main/minecraft/rules';

describe('ruleAllows', () => {
  it('sin reglas permite', () => expect(ruleAllows(undefined)).toBe(true));
  it('solo osx: no permite en windows', () => expect(ruleAllows([{ action: 'allow', os: { name: 'osx' } }])).toBe(false));
  it('allow + disallow windows', () => expect(ruleAllows([{ action: 'allow' }, { action: 'disallow', os: { name: 'windows' } }])).toBe(false));
  it('feature desactivada', () => expect(ruleAllows([{ action: 'allow', features: { is_demo_user: true } }])).toBe(false));
});
