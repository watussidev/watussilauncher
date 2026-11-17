import { describe, it, expect } from 'vitest';
import { neoForgeMc, cmpVerDesc, loaderVersionId } from '../src/main/loaders/loaders';
import { validateModpack } from '../src/main/modpack/manifest';
import { buildArgs } from '../src/main/launch/args';
import v1201 from './fixtures/1.20.1.json';

describe('mod loaders', () => {
  it('maps NeoForge versions to Minecraft versions', () => {
    expect(neoForgeMc('21.1.267')).toBe('1.21.1');
    expect(neoForgeMc('20.4.237')).toBe('1.20.4');
    expect(neoForgeMc('21.0.167')).toBe('1.21');
    expect(neoForgeMc('26.3.0.110')).toBe('26.3');
    expect(neoForgeMc('26.1.2.127')).toBe('26.1.2');
    expect(neoForgeMc('21.4.0-beta')).toBe('1.21.4');
  });

  it('sorts versions newest first, releases before betas', () => {
    expect(['47.4.9', '47.4.18', '47.10.0', '0.31.0-beta.6', '0.31.0'].sort(cmpVerDesc)).toEqual(['47.10.0', '47.4.18', '47.4.9', '0.31.0', '0.31.0-beta.6']);
  });

  it('names the version folders like each official installer', () => {
    expect(loaderVersionId('forge', '1.20.1', '47.4.18')).toBe('1.20.1-forge-47.4.18');
    expect(loaderVersionId('neoforge', '1.21.1', '21.1.267')).toBe('neoforge-21.1.267');
    expect(loaderVersionId('fabric', '26.3', '0.20.1')).toBe('fabric-loader-0.20.1-26.3');
    expect(loaderVersionId('quilt', '1.21.1', '0.29.0')).toBe('quilt-loader-0.29.0-1.21.1');
    expect(loaderVersionId('vanilla', '26.3', '')).toBe('26.3');
  });

  it('reads old Forge-only manifests and keeps "forge" for old launchers', () => {
    const old = validateModpack({ modpack: 'W', version: '1.0.0', minecraft: '1.20.1', forge: '47.4.18', files: [] });
    expect(old).toMatchObject({ loader: 'forge', loaderVersion: '47.4.18', forge: '47.4.18' });
    const fab = validateModpack({ modpack: 'W', version: '1.0.0', minecraft: '26.3', loader: 'fabric', loaderVersion: '0.20.1', files: [] });
    expect(fab.forge).toBeUndefined();
    expect(validateModpack({ modpack: 'W', version: '1.0.0', minecraft: '26.3', loader: 'vanilla', files: [] }).loaderVersion).toBe('');
    expect(() => validateModpack({ modpack: 'W', version: '1.0.0', minecraft: '26.3', loader: 'bukkit', loaderVersion: '1', files: [] })).toThrow(/Loader/);
    expect(() => validateModpack({ modpack: 'W', version: '1.0.0', minecraft: '26.3', loader: 'fabric', loaderVersion: '../x', files: [] })).toThrow(/inválida/);
  });

  it('launches vanilla with the plain client jar and no duplicate libraries', () => {
    const v = v1201 as any;
    const a = buildArgs(v, v, { librariesDir: 'L', versionsDir: 'V', assetsDir: 'A', instanceDir: 'I', nativesDir: 'N', nick: 'Steve', uuid: '0-0', ramMb: 4096, launcherVersion: '1' });
    const cp = a.jvm[a.jvm.indexOf('-cp') + 1].split(';');
    expect(cp.at(-1)).toBe(require('path').join('V', '1.20.1', '1.20.1.jar'));
    expect(new Set(cp).size).toBe(cp.length);
    expect(a.game.filter((x) => x === '--version')).toHaveLength(1); // args not duplicated (real crash before)
    expect(a.mainClass).toBe('net.minecraft.client.main.Main');
  });
});
