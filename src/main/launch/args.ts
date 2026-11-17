import path from 'path';
import { VersionJson, Library, libraryArtifacts } from '../minecraft/install';
import { ruleAllows } from '../minecraft/rules';
import { forgeLibraryPaths } from '../forge/forge';

export interface LaunchCtx {
  librariesDir: string;
  versionsDir: string;
  assetsDir: string;
  instanceDir: string;
  nativesDir: string;
  nick: string;
  uuid: string;
  ramMb: number;
  launcherVersion: string;
}

/** group:artifact[:classifier] — lets the child profile override a parent library. */
function libKey(name: string): string { const [g, a, , c] = name.split(':'); return `${g}:${a}${c ? ':' + c : ''}`; }

function flatten(args: any[] | undefined): string[] {
  const out: string[] = [];
  for (const a of args ?? []) {
    if (typeof a === 'string') out.push(a);
    else if (ruleAllows(a.rules)) out.push(...(Array.isArray(a.value) ? a.value : [a.value]));
  }
  return out;
}

export function buildArgs(child: VersionJson, parent: VersionJson, ctx: LaunchCtx): { mainClass: string; jvm: string[]; game: string[] } {
  // classpath: child (Forge) libs first, then parent libs not overridden, then the vanilla client jar
  // vanilla (no loader): child and parent are the same profile, so only the parent's libs and args apply
  const own = child.id === parent.id;
  const childLibs = own ? [] : child.libraries.filter((l) => ruleAllows(l.rules));
  const childKeys = new Set(childLibs.map((l) => libKey(l.name)));
  const parentLibs: Library[] = parent.libraries.filter((l) => !childKeys.has(libKey(l.name)));
  const cp = [
    ...forgeLibraryPaths(childLibs),
    ...libraryArtifacts(parentLibs).map((a) => a.path),
  ].map((rel) => path.join(ctx.librariesDir, ...rel.split('/')));
  // Forge's ignoreList expects the client jar named after the child version (like the official launcher does)
  cp.push(path.join(ctx.versionsDir, child.id, `${child.id}.jar`));
  const classpath = [...new Set(cp)].join(';');

  const vars: Record<string, string> = {
    natives_directory: ctx.nativesDir,
    launcher_name: 'VortexLauncher',
    launcher_version: ctx.launcherVersion,
    classpath,
    classpath_separator: ';',
    library_directory: ctx.librariesDir,
    version_name: child.id,
    auth_player_name: ctx.nick,
    game_directory: ctx.instanceDir,
    assets_root: ctx.assetsDir,
    assets_index_name: parent.assetIndex?.id ?? parent.assets ?? '',
    auth_uuid: ctx.uuid.replace(/-/g, ''),
    auth_access_token: '0',
    clientid: '0',
    auth_xuid: '0',
    user_type: 'legacy',
    version_type: 'release',
    user_properties: '{}',
  };
  const sub = (s: string) => s.replace(/\$\{([a-z_]+)\}/g, (m, k) => (k in vars ? vars[k] : m));

  const jvm = [`-Xmx${ctx.ramMb}M`, `-Xms${Math.min(1024, ctx.ramMb)}M`, ...flatten(parent.arguments?.jvm), ...(own ? [] : flatten(child.arguments?.jvm))].map(sub);
  const logging = parent.logging?.client;
  if (logging) jvm.push(logging.argument.replace('${path}', path.join(ctx.assetsDir, 'log_configs', logging.file.id)));
  const game = [...flatten(parent.arguments?.game), ...(own ? [] : flatten(child.arguments?.game))].map(sub);
  const unresolved = [...jvm, ...game].find((a) => /\$\{/.test(a));
  if (unresolved) throw new Error(`Argumento sin resolver: ${unresolved}`);
  return { mainClass: child.mainClass, jvm, game };
}
