export interface Rule { action: 'allow' | 'disallow'; os?: { name?: string; arch?: string; version?: string }; features?: Record<string, boolean>; }

/** Mojang rule evaluation for Windows x64 with no optional features enabled. */
export function ruleAllows(rules: Rule[] | undefined, features: Record<string, boolean> = {}): boolean {
  if (!rules || rules.length === 0) return true;
  let allowed = false;
  for (const r of rules) {
    let match = true;
    if (r.os?.name && r.os.name !== 'windows') match = false;
    if (r.os?.arch && r.os.arch !== 'x86_64' && r.os.arch !== 'x64') match = false;
    if (r.features) for (const [k, v] of Object.entries(r.features)) if (!!features[k] !== v) match = false;
    if (match) allowed = r.action === 'allow';
  }
  return allowed;
}
