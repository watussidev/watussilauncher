# Watussi Launcher — Diseño

## Intención
Launcher de Minecraft para los jugadores de Watussi: un clic en JUGAR y entra al modpack Forge, siempre actualizado, sin tocar `.minecraft`. El dueño (admin) publica actualizaciones del modpack desde el propio launcher, sin scripts ni herramientas extra.

## Objetivos
- Windows 10/11 x64, instalador NSIS, sin Node/Python/Java previos.
- Cuentas offline (NoPremium) con UUID offline estándar (`OfflinePlayer:<nick>` → UUID v3). Sin tokens Microsoft falsos.
- Instala automáticamente Java Temurin (JRE x64), Minecraft (versión de `modpack.json`) y Forge, todo en `.watussi`.
- Actualizador incremental del modpack desde el release `Deadlock` del repo `watussidev/watussilauncher`.
- Panel admin dentro del launcher para publicar mods/configs al release.
- Autoactualización del launcher independiente (electron-updater, releases `vX.Y.Z`).

## No-objetivos
- Cuentas Microsoft, múltiples instancias, Fabric/Quilt, macOS/Linux, tienda de mods.

## Anti-objetivos (fracaso aunque "funcione")
- Borrar o modificar algo fuera de `.watussi` o archivos personales (saves, screenshots, options.txt, resourcepacks propios).
- Dejar la instalación inservible tras una descarga fallida.
- Credenciales en el código o en el instalador.
- Funciones simuladas presentadas como terminadas.

## Restricciones
- Repo GitHub vacío (solo `xd`): implementación desde cero.
- Logos oficiales (W violeta) usados tal cual: icono app, splash, header.
- MC 1.20.1 + Forge 47.x requiere Java 17; la versión de Java se toma de `javaVersion.majorVersion` del JSON de versión de Mojang, no de un campo fijo.

## Enfoques considerados
1. **Release como fuente + `modpack.json` generado por el panel admin (ELEGIDO).** Assets del release `Deadlock` + `modpack.json` que mapea cada asset a su ruta destino y SHA-256. El admin no corre scripts; el panel genera y sube el manifiesto.
2. Solo assets del release, sin manifiesto: sin carpetas (no sirve para config).
3. Manifiesto por script CLI: paso manual extra, fácil de olvidar.

Tecnología: **Electron + TypeScript** (elección del asistente; el usuario no objetó). Qt descartado: empaquetado, autoupdate y animaciones cuestan más.

## Arquitectura
```
src/main/        proceso principal (Node): toda la lógica
  paths.ts       raíz .watussi, estructura, ubicación configurable
  config.ts      ajustes (RAM, nick, ruta) en launcher/config/settings.json
  log.ts         logs rotados en launcher/logs/
  net/download.ts descargas con reintentos, .part temporal, sha1/sha256, cancelación
  java/          Temurin vía api.adoptium.net, extracción en runtime/java/<major>, prueba `java -version`
  minecraft/     version manifest Mojang, client.jar, libraries, assets, natives
  forge/         instalador Forge: >=1.13 ejecuta processors (modo --installClient headless); 1.12.x usa version.json del jar
  modpack/       lee modpack.json remoto, diff, aplica, estado local installed.json
  admin/         API GitHub con token: listar/subir/borrar assets, publicar modpack.json
  launch/        construye argumentos (array, sin shell), spawn, detecta cierre
  auth/offline.ts validación nick ^[A-Za-z0-9_]{3,16}$, UUID offline
src/preload/     puente IPC tipado (contextIsolation on, nodeIntegration off)
src/renderer/    UI (HTML/CSS/TS), splash, login, home, ajustes, admin
assets/logos/    logos proporcionados
config/modpack.json  defaults del proyecto (repo, tag, nombre)
tests/           vitest: diff, path traversal, uuid offline, download/reintentos
```

## Carpeta .watussi
```
.watussi/launcher/{config,logs,cache}
.watussi/instances/Watussi/{mods,config,resourcepacks,shaderpacks,saves,...}
.watussi/instances/Watussi/.watussi-modpack.json   (archivos gestionados + hashes instalados)
.watussi/runtime/java/<major>/
.watussi/shared/{versions,libraries,assets}        (Minecraft/Forge)
.watussi/downloads/                                 (temporales .part)
```
Ubicación por defecto `%APPDATA%\.watussi`; cambiable en ajustes (puntero en `%APPDATA%\WatussiLauncher\location.json`). Al cambiarla se ofrece mover; nunca se borra la antigua sin confirmar.

## modpack.json (asset del release Deadlock)
```json
{
  "modpack": "Watussi", "version": "1.0.4",
  "minecraft": "1.20.1", "forge": "47.4.18",
  "files": [
    { "path": "mods/create-0.5.1.jar", "asset": "mods__create-0.5.1.jar",
      "sha256": "…", "size": 123456 },
    { "path": "config/create-common.toml", "asset": "config__create-common.toml",
      "sha256": "…", "size": 812 }
  ]
}
```
URL de descarga = `https://github.com/watussidev/watussilauncher/releases/download/Deadlock/<asset>`. Nombre de asset = ruta con `/` → `__`.

## Actualizador del modpack
1. Al abrir: GET `releases/tags/Deadlock` → URL de `modpack.json`; descargarlo.
2. Validar: rutas relativas, sin `..`, sin absolutas, prefijo permitido (`mods/ config/ resourcepacks/ shaderpacks/ defaultconfigs/ kubejs/`), URL solo github.com del repo.
3. Diff contra `.watussi-modpack.json` + hash real en disco: nuevos, modificados, corruptos, eliminados.
4. Descargar a `downloads/*.part`, verificar SHA-256, luego mover atómico (rename) al destino.
5. Eliminar solo archivos que estaban en el manifiesto local anterior y ya no están. Nunca otros.
6. Escribir `.watussi-modpack.json` al final. Fallo/cancelación → instalación previa intacta (lo ya movido es válido; lo pendiente se reintenta).
- `options.txt`, saves, screenshots: nunca gestionados.
- Configs: si el admin cambia un config, se sobrescribe la copia del jugador (son del modpack). Reparar = reverificar todo.

## Panel admin
- Ajustes → "Modo administrador": pegar token fine-grained (Contents: write sobre el repo). Se valida con la API; se guarda cifrado con `safeStorage` (DPAPI).
- Lista contenido actual; arrastrar archivos eligiendo carpeta destino; marcar para quitar; editar versión MC/Forge; versión auto-incrementa patch.
- Vista previa del cambio → Publicar: subir assets nuevos, borrar quitados, subir `modpack.json` AL FINAL (commit point). Si el release no existe, se crea como pre-release.

## Arranque del juego
JUGAR deshabilitado mientras se instala/actualiza. Al pulsar: verificar Java → MC → Forge → modpack, construir args de la versión Forge (heredada de vanilla), `-Xmx` desde ajustes, `--gameDir` instancia, `--username`, `--uuid`, `--accessToken 0`, `--userType legacy`. `spawn` con array de args. Estado "Jugando" hasta que el proceso termina; logs del juego a archivo.

## UI
Splash del logo (~1.2 s, solo al abrir) → fundido a login/home con entrada escalonada. Tema oscuro (#0f1117), acento violeta del logo (#a78bfa), Inter, bordes 12px, blur sutil. Home: logo, nombre modpack, versión, nick, estado MC/actualización, barra de progreso, JUGAR, ajustes. RAM: slider 2 GB – (RAM total − 2 GB).

## Distribución
electron-builder NSIS: elegir carpeta, accesos directos, icono. electron-updater desde releases `v*` del mismo repo (Deadlock es pre-release y se ignora).

## Pruebas
Unitarias (vitest) para diff, path traversal, UUID, reintentos. Pruebas reales en esta máquina: instalación desde cero, Java, MC, Forge, login, primer inicio, actualizar/añadir/quitar mod (con un release de prueba), corte de red, reparar, y hash del árbol `.minecraft` antes/después.

## Decisiones del asistente (revisar)
- Ubicación por defecto `%APPDATA%\.watussi`.
- Prefijos de carpeta permitidos listados arriba.
- Configs del modpack sobrescriben las del jugador.
- Mismo repo para launcher (`v*`) y modpack (`Deadlock`, pre-release).
- Probar publicación admin necesita un token tuyo; sin él solo se prueba con un repo/release de prueba.

## Queda al constructor
Diseño visual fino, estructura interna de módulos, librerías menores (unzip, etc.).
