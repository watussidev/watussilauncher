# Watussi Launcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Launcher Electron real para el modpack Forge de Watussi: cuentas offline, instala Java/MC/Forge en `.watussi`, actualiza el modpack desde el release `Deadlock`, panel admin para publicar, instalador NSIS con autoupdate.

**Architecture:** Toda la lógica en el proceso main (Node/TS), expuesta al renderer por un preload IPC tipado. Forge se instala ejecutando su instalador oficial en modo headless (`--installClient <dir>`) con el Java Temurin descargado, lo que cubre las diferencias entre versiones de Forge. El modpack se describe en `modpack.json` subido como asset del release.

**Tech Stack:** Electron 33, TypeScript, electron-vite, vitest, electron-builder (NSIS), electron-updater, extract-zip (único extra; Temurin y natives son .zip).

**Spec:** `docs/superpowers/specs/2026-11-12-watussi-launcher-design.md`

## Global Constraints

- Windows 10/11 x64 únicamente.
- Nada se escribe fuera de la raíz `.watussi` (default `%APPDATA%\.watussi`) salvo `%APPDATA%\WatussiLauncher\location.json` y el directorio de instalación.
- Nick: `^[A-Za-z0-9_]{3,16}$`. UUID offline = UUIDv3 MD5 de `"OfflinePlayer:" + nick` (bits versión 3, variante IETF).
- Repo `watussidev/watussilauncher`, tag modpack `Deadlock` (pre-release), launcher tags `v*`.
- Prefijos de ruta permitidos: `mods/ config/ resourcepacks/ shaderpacks/ defaultconfigs/ kubejs/`. Nombre asset = ruta con `/` → `__`.
- Java major = `javaVersion.majorVersion` del JSON de versión de Mojang. Temurin JRE x64 vía `https://api.adoptium.net/v3/binary/latest/<major>/ga/windows/x64/jre/hotspot/normal/eclipse`.
- Procesos con `spawn(exe, argsArray, {shell:false})`. `contextIsolation: true`, `nodeIntegration: false`.
- Token admin solo cifrado con `safeStorage`; nunca en logs.
- Toda descarga: `.part` en `downloads/`, verificar hash, `rename` al destino.
- UI: fondo `#0f1117`, acento `#a78bfa`, fuente Inter, radio 12px. Logos de `assets/logos/` sin modificar.

## Review Focus

1. Manifiesto con `path` malicioso (`../x`, `C:\x`, `mods/../../x`, prefijo no permitido) → rechazado entero, nada escrito. (Task 4)
2. Corte de red a mitad de actualización → archivos previos intactos, `installed` no avanza, reintento completa. (Task 4)
3. Archivo gestionado borrado/corrompido por el usuario → reparar lo detecta por hash y lo restaura. (Task 4)
4. Archivo del jugador no listado (mod propio, mundo) → nunca borrado al quitar mods del manifiesto. (Task 4)
5. RAM configurada > RAM física − 2 GB → recortada y avisada. (Task 2)

---

### Task 1: Scaffold, rutas, config y logs

**Files:**
- Create: `package.json`, `electron.vite.config.ts`, `tsconfig.json`, `electron-builder.yml`, `config/modpack.json`, `assets/logos/logo-512.png`, `assets/logos/logo-1024.png` (copias de los adjuntos), `src/main/paths.ts`, `src/main/config.ts`, `src/main/log.ts`
- Test: `tests/paths.test.ts`

**Interfaces:**
- Produces: `getRoot(): string`, `ensureTree(root): Promise<void>`, `P(root)` → objeto `{launcherConfig, logs, cache, instance, mods, runtimeJava, shared, versions, libraries, assets, downloads}`; `loadSettings(): Settings`, `saveSettings(s)`, `Settings = {nick?:string, ramMb:number, root:string}`; `log.info|warn|error(scope:string, msg:string, err?)`.

- [ ] Step 1: Test `ensureTree` en dir temporal crea las 13 carpetas de la spec e `instances/Watussi`; segunda llamada no falla ni borra un archivo puesto antes.
- [ ] Step 2: Correr `npx vitest run tests/paths.test.ts` → FAIL.
- [ ] Step 3: Implementar. `config/modpack.json` = `{ "name":"Watussi", "repo":"watussidev/watussilauncher", "tag":"Deadlock" }`. Log a `launcher/logs/launcher-YYYY-MM-DD.log`, mantener 10.
- [ ] Step 4: Test PASS; `npm run dev` abre ventana vacía.
- [ ] Step 5: `git init`, commit.

### Task 2: Auth offline y RAM

**Files:** Create `src/main/auth/offline.ts`, `src/main/system.ts`; Test `tests/auth.test.ts`

**Interfaces:** Produces `validateNick(n): string|null` (mensaje error en español o null), `offlineUuid(n): string` (con guiones), `clampRam(mb, totalMb): {mb:number, clamped:boolean}` (mín 2048, máx total−2048).

- [ ] Step 1: Tests: `offlineUuid("Notch") === "b50ad385-829d-3141-a216-7e7d7539ba7f"`; `validateNick("ab")`, `("a-b")`, `("x".repeat(17))` no null; `clampRam(16000, 8192)` → `{mb:6144, clamped:true}`.
- [ ] Step 2: FAIL. Step 3: Implementar (`crypto.createHash('md5')`). Step 4: PASS. Step 5: Commit.

### Task 3: Descargador

**Files:** Create `src/main/net/download.ts`; Test `tests/download.test.ts` (servidor `http` local)

**Interfaces:** Produces `download(opts:{url, dest, sha1?, sha256?, size?, signal?, onProgress?(bytes)}): Promise<void>`; `downloadMany(items, {concurrency:8, signal, onProgress(done,total)})`; `fileHash(path, 'sha1'|'sha256'): Promise<string>`; `fetchJson<T>(url): Promise<T>`. Reintentos: 3 con backoff 1s/2s/4s. Si dest existe con hash correcto, salta.

- [ ] Step 1: Tests: hash erróneo → rechaza y no existe `dest`; servidor que corta la 1ª conexión → éxito al 2º intento; `AbortSignal` abortado → rechaza `AbortError`, sin `.part` residual.
- [ ] Step 2-4: FAIL → implementar con `fetch` nativo + stream → PASS. Step 5: Commit.

### Task 4: Actualizador del modpack

**Files:** Create `src/main/modpack/manifest.ts`, `src/main/modpack/updater.ts`; Test `tests/modpack.test.ts`

**Interfaces:**
- Produces `type ModFile={path,asset,sha256,size}`, `type Modpack={modpack,version,minecraft,forge,files:ModFile[]}`; `validateModpack(x:unknown): Modpack` (lanza); `assetName(path)`; `planUpdate(instanceDir, remote:Modpack, installed:Modpack|null): Promise<{download:ModFile[], remove:string[]}>`; `applyUpdate(instanceDir, remote, plan, {signal,onProgress})`; `fetchRemote(repo, tag): Promise<Modpack>` (lee release por API, descarga asset `modpack.json`); local en `instances/Watussi/.watussi-modpack.json`.

- [ ] Step 1: Tests:
  - `validateModpack` lanza para paths `../a.jar`, `C:/a.jar`, `mods/../../a.jar`, `saves/x`, `/mods/a.jar`.
  - plan: archivo nuevo → download; hash local distinto → download; archivo gestionado ausente → download; en installed pero no en remote → remove; archivo no listado `mods/mio.jar` → nunca en remove.
  - apply con descarga que falla a la mitad → `.watussi-modpack.json` sin cambios, archivos previos intactos.
- [ ] Step 2: FAIL. Step 3: Implementar; resolver cada ruta con `path.resolve` y comprobar que empieza por `instanceDir + sep`. Escribir installed solo al final. Step 4: PASS. Step 5: Commit.

### Task 5: Java Temurin

**Files:** Create `src/main/java/java.ts`; Test `tests/java.int.test.ts` (integración, `RUN_NET=1`)

**Interfaces:** Produces `ensureJava(major:number, root, {signal,onProgress}): Promise<string>` → ruta a `javaw.exe`; `javaInfo(exe): Promise<string>` (salida `-version`).

- [ ] Step 1: Test integración: `ensureJava(17)` en dir temp → existe `bin/javaw.exe`, `javaInfo` contiene `"17."`; 2ª llamada no descarga (mide tiempo < 2s).
- [ ] Step 2-4: Implementar: si `runtime/java/<major>/bin/java.exe -version` ok, devolver; si no, descargar zip (checksum de `/v3/assets/latest/<major>/hotspot?...` campo `binary.package.checksum`), extraer a temp, mover carpeta interna a `runtime/java/<major>`. PASS. Step 5: Commit.

### Task 6: Minecraft vanilla

**Files:** Create `src/main/minecraft/version.ts`, `src/main/minecraft/install.ts`, `src/main/minecraft/rules.ts`; Test `tests/rules.test.ts`, `tests/mc.int.test.ts`

**Interfaces:** Produces `installVanilla(id, root, opts): Promise<VersionJson>` (client.jar, libraries con sha1, natives extraídos a `versions/<id>/natives`, asset index + objects); `ruleAllows(rules, features): boolean` (os windows, arch x86_64); `VersionJson` tipo del JSON Mojang. Fuente: `https://piston-meta.mojang.com/mc/game/version_manifest_v2.json`.

- [ ] Step 1: Tests: `ruleAllows` con regla `{action:"allow",os:{name:"osx"}}` → false; sin reglas → true; regla disallow windows → false. Integración: `installVanilla("1.20.1")` → `versions/1.20.1/1.20.1.jar` sha1 correcto.
- [ ] Step 2-4: FAIL → implementar → PASS. Step 5: Commit.

### Task 7: Forge

**Files:** Create `src/main/forge/forge.ts`; Test `tests/forge.int.test.ts`

**Interfaces:** Consumes `ensureJava`, `installVanilla`, `download`. Produces `ensureForge(mc, forge, root, javaExe, opts): Promise<string>` → id de versión (`1.20.1-forge-47.4.18`); `isForgeInstalled(root, id): boolean` (json existe y todas sus libraries existen).

- [ ] Step 1: Test integración: tras `ensureForge("1.20.1","47.4.18")` → `isForgeInstalled` true; 2ª llamada no lanza el instalador.
- [ ] Step 3: Descargar `https://maven.minecraftforge.net/net/minecraftforge/forge/<mc>-<forge>/forge-<mc>-<forge>-installer.jar` (+ `.sha1` publicado junto), crear `shared/launcher_profiles.json` = `{"profiles":{}}` si no existe, ejecutar `spawn(javaExe, ['-jar', installer, '--installClient', sharedDir])`, log de salida al archivo, exit≠0 → error claro. Nota: instaladores anteriores a 1.13 no soportan `--installClient`; fuera de alcance (spec: 1.20.1), lanzar error "versión Forge no soportada" si `mc < 1.13`.
- [ ] Step 4: PASS. Step 5: Commit.

### Task 8: Lanzamiento

**Files:** Create `src/main/launch/args.ts`, `src/main/launch/launch.ts`; Test `tests/args.test.ts`

**Interfaces:** Produces `buildArgs(forgeJson, vanillaJson, ctx:{root, instanceDir, nick, uuid, ramMb, nativesDir}): {mainClass, jvm:string[], game:string[]}` (herencia `inheritsFrom`, sustitución `${...}`, classpath sin duplicados con `;`); `launch(ctx, javaExe, onExit(code))`. Valores: `--accessToken 0`, `--userType legacy`, `--gameDir instanceDir`, `--assetsDir shared/assets`, `-Xmx${ramMb}M`.

- [ ] Step 1: Tests con JSONs fixtures en `tests/fixtures/`: game args contienen `--username Pepe`, `--gameDir <instance>`; ningún arg contiene `${`; no aparece ruta `.minecraft`.
- [ ] Step 2-4. Step 5: Commit.

### Task 9: Orquestador + IPC

**Files:** Create `src/main/index.ts`, `src/main/pipeline.ts`, `src/preload/index.ts`

**Interfaces:** Produces canales IPC: `state:get`, `login(nick)`, `logout`, `play`, `cancel`, `repair`, `checkUpdates`, `settings:get|set`, `open:launcher|instance`, `admin:*` (Task 11); evento `progress {phase, label, done, total}` y `status {mc:'ready'|'installing'|'playing'|'error', update:..., message}`. `pipeline.prepare()` = fetchRemote → ensureJava → installVanilla → ensureForge → planUpdate/applyUpdate. Errores se traducen a mensaje español + detalle en log.

- [ ] Step 1: Arrancar app (`npm run dev`), llamar desde devtools `window.api.play()` → log muestra las fases en orden y Minecraft abre. Step 2: Commit.

### Task 10: UI

**Files:** Create `src/renderer/index.html`, `src/renderer/styles.css`, `src/renderer/main.ts`

- [ ] Step 1: Splash (logo, fade/scale 1.2s, solo al arrancar) → login (input nick, validación en vivo con `validateNick` vía IPC) → home (logo, modpack, versión, nick, estado MC, estado update, barra, JUGAR deshabilitado durante preparación, engranaje) → ajustes (slider RAM con máx real, ruta .watussi con selector, nick, versión modpack, info Java, abrir carpetas, reparar, buscar actualizaciones, versión launcher, modo admin).
- [ ] Step 2: Verificar en ventana real: flujo completo, sin bloqueos al cambiar sección. Commit.

### Task 11: Panel admin

**Files:** Create `src/main/admin/github.ts`, `src/main/admin/publish.ts`, `src/renderer/admin.ts`; Test `tests/publish.test.ts`

**Interfaces:** Produces `setToken(t)` (valida `GET /repos/{repo}` → `permissions.push`; guarda con `safeStorage`), `buildPublish(current:Modpack, adds:{localPath,destPath}[], removes:string[], meta:{minecraft,forge}): {next:Modpack, uploads, deletes}` (bump patch), `publish(plan, onProgress)`: crea release prerelease si falta, sube assets (`uploads.github.com`, reemplaza si nombre existe), borra quitados, sube `modpack.json` al final.

- [ ] Step 1: Tests de `buildPublish`: añadir `mods/a.jar` → asset `mods__a.jar`, sha256 calculado, versión 1.0.3→1.0.4; destino `saves/x` → error; quitar → ausente en `next.files`.
- [ ] Step 2-4. Step 5: Prueba real contra release de prueba (tag `Deadlock-test`) con token del usuario. Commit.

### Task 12: Distribución, autoupdate, docs y pruebas E2E

**Files:** Modify `electron-builder.yml` (nsis `oneClick:false`, `allowToChangeInstallationDirectory:true`, accesos directos, publish github), `src/main/index.ts` (`autoUpdater.checkForUpdatesAndNotify()` con `allowPrerelease:false`); Create `README.md`, `docs/PUBLICAR-MODPACK.md`, `docs/modpack.example.json`, `docs/TEST-REPORT.md`

- [ ] Step 1: `npm run dist` → `dist/Watussi Launcher Setup x.y.z.exe`; instalar, abrir.
- [ ] Step 2: Ejecutar los 12 escenarios de la spec y registrar resultados reales en `TEST-REPORT.md`; para `.minecraft`, hash del árbol antes/después (script `scripts/hash-tree.mjs`).
- [ ] Step 3: Commit.
