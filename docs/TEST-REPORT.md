# Informe de pruebas — Watussi Launcher 1.0.0

Fecha: 2026-11-12 · Windows 10 Pro 19045 x64 · Node 24 · Electron 33

Todas las pruebas se ejecutaron de verdad en esta máquina. "Real" significa descargas reales de Mojang, Adoptium y Forge. "Local" significa un servidor HTTP local que simula el release.

| # | Escenario | Cómo | Resultado |
|---|-----------|------|-----------|
| 1 | Primera instalación desde cero | `tests/install.int.test.ts` sobre una carpeta vacía | ✅ Real: Minecraft 1.20.1 + Java + Forge en ~60 s |
| 2 | Instalación de Java | Igual que el 1 | ✅ Real: Temurin JRE 17.0.21 x64 en `runtime/java/17`, SHA-256 verificado y `java -version` correcto |
| 3 | Instalación de Minecraft | Igual que el 1 | ✅ Real: client.jar, librerías (SHA-1), recursos y nativos |
| 4 | Instalación de Forge | Igual que el 1 | ✅ Real: instalador oficial 47.4.18 con `--installClient`; la segunda llamada no reinstala (< 5 s) |
| 5 | Inicio de sesión offline | `tests/auth.test.ts` y la pantalla de login | ✅ Validación de nick; UUID offline de `Notch` = `b50ad385-829d-3141-a216-7e7d7539ba7f` (el valor estándar) |
| 6 | Primer inicio del juego | Arranque real con los argumentos generados | ✅ Real: `Setting user: PepeTest`, `Forge mod loading 47.4.18`, `Sound engine started` en 12 s; `--gameDir` dentro de `.watussi` |
| 7 | Actualización de un mod | `tests/modpack.test.ts` (plan y apply) | ✅ Local: hash distinto, así que se descarga y reemplaza |
| 8 | Descarga de un mod nuevo | Igual que el 7 | ✅ Local |
| 9 | Eliminación de un mod del manifiesto | Igual que el 7 | ✅ Local: se borra solo lo que el launcher instaló; `mods/mio.jar` del jugador se conserva |
| 10 | Fallo de conexión durante la actualización | Servidor que corta la conexión | ✅ Local: los archivos anteriores quedan intactos, la versión instalada no avanza y no quedan `.part` |
| 11 | Reparar la instalación | Librería dañada y JSON de Forge e índice de recursos borrados | ✅ Real: la librería se vuelve a descargar (SHA-1), Forge se reinstala y los recursos se restauran |
| 12 | `.minecraft` sin modificar | `scripts/hash-tree.mjs` antes y después de todo lo anterior | ✅ Hash idéntico `ed2708dc…a0c`, 6292 archivos |
| — | Instalador NSIS | `npm run dist`, luego `Setup.exe /S /D=D:\WatussiInstallTest` | ✅ Instala, crea el acceso directo en el escritorio, la app arranca y crea `%APPDATA%\.watussi` |
| — | Seguridad de rutas | 8 rutas maliciosas en `tests/modpack.test.ts` y 2 en `tests/publish.test.ts` | ✅ Todas rechazadas |

**Suite unitaria:** `npm test` da 34 pruebas superadas y 1 omitida (la de red; se activa con `RUN_NET=1`).

## Pendiente de probar contra GitHub real

Los escenarios 7 a 10 se probaron con un servidor local y no contra el release `Deadlock` real. El panel admin tampoco ha publicado nada todavía. Ambas cosas necesitan un token de GitHub con permiso de escritura en el repositorio, y publicar en un repositorio público requiere el visto bueno del dueño.
