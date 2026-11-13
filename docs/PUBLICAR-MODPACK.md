# Publicar una nueva versión del modpack

Todo se hace desde el propio launcher. No hace falta subir nada a mano a GitHub.

## 1. Activar el modo administrador (una vez por PC)

1. En GitHub: **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Repository access: **Only select repositories → watussilauncher**.
3. Permissions → Repository permissions → **Contents: Read and write**.
4. Copia el token (`github_pat_…`).
5. En el launcher: **Ajustes → Modo administrador**, pega el token y pulsa **Activar**.
   El launcher comprueba que tenga permiso de escritura y lo guarda cifrado solo en ese PC.

Aparece un icono nuevo en la barra lateral: **Publicar modpack**.

## 2. Preparar los cambios

- **Añadir / actualizar**: elige la carpeta destino (`mods`, `config`, …) y pulsa **Elegir archivos…** o arrastra los archivos. Si ya existe un archivo con la misma ruta, se reemplaza.
- **Quitar**: pulsa **Eliminar** junto al archivo. Los jugadores lo perderán en su próxima actualización.
- **Versiones de Minecraft / Forge**: edítalas arriba si cambian (Forge debe existir para esa versión de Minecraft).

El resumen muestra la nueva versión (se sube automáticamente: `1.0.3 → 1.0.4`) y cuántos archivos se añaden, reemplazan y eliminan.

## 3. Publicar

Pulsa **Publicar** y confirma. El launcher:

1. Crea el release `Deadlock` como pre-release si no existe.
2. Sube los archivos nuevos con nombres únicos por contenido (`<hash>-mods__nombre.jar`), así nunca pisa archivos que un jugador podría estar descargando.
3. Sube `modpack.json` **al final**: hasta ese momento los jugadores siguen viendo la versión anterior completa.
4. Borra del release los archivos que ya no usa ninguna versión.

Los jugadores reciben la actualización la próxima vez que abren el launcher (o con **Buscar actualizaciones**).

## Reglas

- No borres ni edites `modpack.json` a mano en GitHub.
- El release `Deadlock` debe seguir siendo **pre-release**.
- Carpetas permitidas: `mods`, `config`, `defaultconfigs`, `resourcepacks`, `shaderpacks`, `kubejs`. Lo demás (mundos, `options.txt`) no se distribuye para no pisar archivos personales.
- Los configs del modpack sobrescriben los del jugador cuando cambian.
- Nombres de archivo: letras, números y `. _ - +`; otros caracteres se convierten en `.`.

## Formato de `modpack.json`

Ver [modpack.example.json](modpack.example.json). Lo genera el launcher; no hace falta escribirlo.
