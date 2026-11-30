# Watussi Launcher

Launcher de Minecraft (Windows 10/11 x64) para los modpacks de **Watussi**. Cuentas NoPremium (modo offline), instala solo Java Temurin, Minecraft y Forge, y mantiene cada modpack actualizado desde su propio release de GitHub. El catálogo de modpacks está en `catalog/catalog.json` de este repositorio.

## Qué hace

- **Carpeta propia** `%APPDATA%\.V O R T E X` (cambiable en Ajustes; una `.watussi` antigua se renombra sola). Nunca usa ni toca `.minecraft`.
- **Cuenta offline**: nick de 3–16 caracteres `A-Z a-z 0-9 _`, UUID offline estándar (el mismo que calcula un servidor en `online-mode=false`). No hay login Microsoft ni tokens falsos.
- **Java**: descarga Temurin JRE x64 de Adoptium (versión que pide Minecraft; 17 para 1.20.1) a `runtime/java/<versión>`, verifica SHA-256 y que `java -version` funcione.
- **Minecraft**: versión, librerías, recursos y nativos desde Mojang, cada archivo verificado por SHA-1.
- **Forge**: ejecuta el instalador oficial en modo `--installClient` con el Java propio; no se reinstala si ya está completo.
- **Modpack**: descarga solo lo que cambió, verifica SHA-256, prepara todo en una carpeta temporal antes de tocar la instancia y solo borra archivos que el propio modpack instaló antes. Mundos, capturas, `options.txt` y mods propios del jugador no se tocan.
- **Varios modpacks**: catálogo con tarjetas; cada modpack tiene su instancia `instances/<id>/` independiente (mods, configs y mundos propios) y su propia versión de Minecraft/Forge/Java. Se comparten solo Java, librerías y recursos de Minecraft.
- **Admin Panel** (botón ADMINISTRADOR, login con GitHub): crear, editar, publicar, despublicar y eliminar modpacks, portadas y archivos. Ver [docs/PUBLICAR-MODPACK.md](docs/PUBLICAR-MODPACK.md).
- **Autoactualización del launcher**: aviso dentro del launcher cuando hay versión nueva en el release `Launcherupdate`, que se sube desde el Admin Panel (independiente del modpack).

## Estructura de `.V O R T E X`

```
.V O R T E X/
├── launcher/{config,logs,cache}      ajustes, token admin cifrado, logs
├── instances/<id>/                    una carpeta por modpack (mods, config, saves, …)
│   ├── instance.json                  id, tag, última partida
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

Pruebas reales (descargan ~1 GB y abren Minecraft):

```bash
RUN_NET=1 WATUSSI_TEST_ROOT=D:/prueba/.watussi npx vitest run tests/install.int.test.ts tests/multi.int.test.ts
```

En desarrollo (ignorado en la versión instalada): `WATUSSI_ROOT=<carpeta>` usa otra carpeta de datos y `WATUSSI_DEV_CATALOG=<archivo>` carga un catálogo local.

## Configuración del proyecto

`config/launcher.json`:

```json
{ "repo": "watussidev/watussilauncher", "githubClientId": "", "legacyTag": "Deadlock" }
```

- `githubClientId`: Client ID de la OAuth App (Device Flow) para el login de administrador. Ver docs/PUBLICAR-MODPACK.md.
- `legacyTag`: la instancia de la v1.0 (`instances/Watussi`) se mueve automáticamente al modpack del catálogo con este tag.

Los modpacks, sus versiones de Minecraft/Forge/Java y sus portadas se gestionan desde el Admin Panel, no aquí. Ejemplos: [docs/catalog.example.json](docs/catalog.example.json), [docs/modpack.example.json](docs/modpack.example.json).

## Publicar una nueva versión del launcher

1. Sube `version` en `package.json` (p. ej. `1.0.1`).
2. `npm run dist`.
3. Crea un release **normal** (no pre-release) con tag `v1.0.1` en GitHub y adjunta `dist/Watussi Launcher Setup 1.0.1.exe`, `dist/Watussi Launcher Setup 1.0.1.exe.blockmap` y `dist/latest.yml`.
4. Los launchers instalados lo detectan al abrir, lo descargan y lo instalan al cerrar.

Los releases de modpacks deben seguir marcados como **pre-release** para que no se confundan con versiones del launcher.

## Logs

`.V O R T E X/launcher/logs/`: `launcher-AAAA-MM-DD.log` (descargas, Java, Forge, actualizador, login, inicio), `forge-install-*.log`, `minecraft-latest.log` (salida del juego).

## Seguridad

- Rutas del manifiesto validadas (sin `..`, sin rutas absolutas, solo carpetas `mods config defaultconfigs resourcepacks shaderpacks kubejs`).
- Todo archivo descargado se verifica por hash antes de usarse; el instalador de Forge se verifica por SHA-1 de Maven.
- Procesos lanzados con argumentos separados (sin shell).
- Administración: login con GitHub (Device Flow). Los permisos los aplica GitHub en el servidor (escritura en el repo); el launcher no tiene contraseñas ni claves. El token se guarda cifrado con Windows (DPAPI), nunca en logs. Cada cambio del catálogo es un commit (auditoría).
- Renderer aislado (`contextIsolation`, `sandbox`, sin `nodeIntegration`, CSP estricta).

## Discord Rich Presence

El launcher muestra en Discord el logo de Vortex y lo que está haciendo el jugador: "En el launcher", "Preparando <modpack>" o "Jugando <modpack>" (con versión de Minecraft, loader y tiempo de juego). Habla con Discord por su conexión local (sin librerías extra); si Discord no está abierto, reintenta cada 20 s sin molestar.

Configuración (una vez):
1. En https://discord.com/developers/applications → **New Application** → nombre **Vortex Launcher** (es lo que Discord muestra como "Jugando a …").
2. **Rich Presence → Art Assets**: sube `assets/logos/vortex-discord-1024.png` con el nombre **`vortex`**.
3. Copia el **Application ID** (General Information) en `config/launcher.json` → `"discordClientId"` y compila una versión nueva. Con el campo vacío, la presencia está desactivada.
