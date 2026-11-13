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

**Suite unitaria:** `npm test` da 44 pruebas superadas y 1 omitida (la de red; se activa con `RUN_NET=1`).

## Pendiente de probar contra GitHub real

Los escenarios 7 a 10 se probaron con un servidor local y no contra el release `Deadlock` real. El panel admin tampoco ha publicado nada todavía. Ambas cosas necesitan un token de GitHub con permiso de escritura en el repositorio, y publicar en un repositorio público requiere el visto bueno del dueño.

# Multi-modpack (v1.1.0)

| Escenario | Cómo | Resultado |
|-----------|------|-----------|
| Dos modpacks con distinto Minecraft | `tests/multi.int.test.ts`: Watussi SMP (1.20.1, Forge 47.4.18) y Apocalypse (1.19.2, Forge 43.4.0), cada uno en su instancia | ✅ Real: los dos arrancan ("Forge mod loading…" con su versión) y cada uno usa su propio `--gameDir` |
| Actualizar un modpack no toca otro | Se actualiza SMP 1.0.0 → 1.0.1 (1 config cambiada y 1 nueva) | ✅ El hash del árbol de Apocalypse no cambia y su mundo `saves/mundo-apoc.dat` sigue intacto |
| Migración desde v1.0 | Al abrir con un catálogo cuyo tag es `Deadlock` | ✅ `instances/Watussi` pasa a `instances/watussi-smp` sin perder archivos |
| Catálogo | `tests/catalog.test.ts` | ✅ Valida IDs, tags, imágenes solo de GitHub por https, duplicados; los borradores no se muestran a los jugadores |
| Operaciones de administrador | `tests/catalogAdmin.test.ts` con un GitHub simulado en memoria | ✅ Crear borrador, rechazar duplicados, editar, cambiar portada (borra la anterior), publicar bloqueado si el manifiesto no es accesible, despublicar y eliminar (release y tag) |
| Orden seguro de publicación | `tests/publish-order.test.ts` | ✅ Si falla la subida, el `modpack.json` anterior sigue publicado |
| UI | Capturas reales de la app: catálogo, detalle y ventana de ADMINISTRADOR | ✅ |

**Suite:** 62 pruebas superadas; las 2 de red real se activan con `RUN_NET=1` y también se ejecutaron (✅).

**Sin probar contra GitHub real:**
- El login de administrador (Device Flow), porque necesita el Client ID de tu OAuth App.
- Las escrituras reales en el repositorio: crear, publicar, subir portada y eliminar. Necesitan tu cuenta.
- La vista del Admin Panel con sesión iniciada, que solo se ve tras iniciar sesión.
