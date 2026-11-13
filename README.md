# Watussi Launcher

Launcher de Minecraft (Windows 10/11 x64) para el modpack **Watussi**. Cuentas NoPremium (modo offline), instala solo Java Temurin, Minecraft y Forge, y mantiene el modpack actualizado desde el release `Deadlock` de este repositorio.

## Qué hace

- **Carpeta propia** `%APPDATA%\.watussi` (cambiable en Ajustes). Nunca usa ni toca `.minecraft`.
- **Cuenta offline**: nick de 3–16 caracteres `A-Z a-z 0-9 _`, UUID offline estándar (el mismo que calcula un servidor en `online-mode=false`). No hay login Microsoft ni tokens falsos.
- **Java**: descarga Temurin JRE x64 de Adoptium (versión que pide Minecraft; 17 para 1.20.1) a `runtime/java/<versión>`, verifica SHA-256 y que `java -version` funcione.
- **Minecraft**: versión, librerías, recursos y nativos desde Mojang, cada archivo verificado por SHA-1.
- **Forge**: ejecuta el instalador oficial en modo `--installClient` con el Java propio; no se reinstala si ya está completo.
- **Modpack**: descarga solo lo que cambió, verifica SHA-256, prepara todo en una carpeta temporal antes de tocar la instancia y solo borra archivos que el propio modpack instaló antes. Mundos, capturas, `options.txt` y mods propios del jugador no se tocan.
- **Panel admin**: publica mods/configs al release desde el launcher (ver [docs/PUBLICAR-MODPACK.md](docs/PUBLICAR-MODPACK.md)).
- **Autoactualización del launcher**: con `electron-updater` desde los releases `v*` (independiente del modpack).

## Estructura de `.watussi`

```
.watussi/
├── launcher/{config,logs,cache}      ajustes, token admin cifrado, logs
├── instances/Watussi/                 carpeta de juego (mods, config, saves, …)
│   └── .watussi-modpack.json          lo que el launcher instaló (para saber qué puede borrar)
├── runtime/java/<versión>/            Temurin JRE
├── shared/{versions,libraries,assets} Minecraft y Forge
└── downloads/                         temporales
```

## Desarrollo

Requisitos: Node.js 20+.

```bash
npm install
npm start            # compila y abre el launcher
npm test             # pruebas unitarias
npm run dist         # genera dist/Watussi Launcher Setup x.y.z.exe
```

Prueba de instalación real (descarga ~600 MB):

```bash
RUN_NET=1 WATUSSI_TEST_ROOT=D:/prueba/.watussi npx vitest run tests/install.int.test.ts
```

En desarrollo, `WATUSSI_ROOT=<carpeta>` usa otra carpeta de datos (ignorado en la versión instalada).

## Configuración del proyecto

`config/modpack.json`:

```json
{ "name": "Watussi", "repo": "watussidev/watussilauncher", "tag": "Deadlock" }
```

Las versiones de Minecraft y Forge **no** van aquí: van en el `modpack.json` publicado (se cambian desde el panel admin). Ejemplo: [docs/modpack.example.json](docs/modpack.example.json).

## Publicar una nueva versión del launcher

1. Sube `version` en `package.json` (p. ej. `1.0.1`).
2. `npm run dist`.
3. Crea un release **normal** (no pre-release) con tag `v1.0.1` en GitHub y adjunta `dist/Watussi Launcher Setup 1.0.1.exe`, `dist/Watussi Launcher Setup 1.0.1.exe.blockmap` y `dist/latest.yml`.
4. Los launchers instalados lo detectan al abrir, lo descargan y lo instalan al cerrar.

El release `Deadlock` debe seguir marcado como **pre-release** para que no se confunda con una versión del launcher.

## Logs

`.watussi/launcher/logs/`: `launcher-AAAA-MM-DD.log` (descargas, Java, Forge, actualizador, login, inicio), `forge-install-*.log`, `minecraft-latest.log` (salida del juego).

## Seguridad

- Rutas del manifiesto validadas (sin `..`, sin rutas absolutas, solo carpetas `mods config defaultconfigs resourcepacks shaderpacks kubejs`).
- Todo archivo descargado se verifica por hash antes de usarse; el instalador de Forge se verifica por SHA-1 de Maven.
- Procesos lanzados con argumentos separados (sin shell).
- El token admin se guarda cifrado con Windows (DPAPI) y nunca se escribe en logs. El código no contiene credenciales.
- Renderer aislado (`contextIsolation`, `sandbox`, sin `nodeIntegration`, CSP estricta).
