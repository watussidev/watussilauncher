# Administrar modpacks

Todo se hace desde el propio launcher. Cada modpack es un **release de GitHub con su propio tag** en `watussidev/watussilauncher`. El catálogo que ven los jugadores es el archivo `catalog/catalog.json` del repositorio.

## 0. Preparación (una sola vez, antes de distribuir el launcher)

Crea una OAuth App para que el botón **ADMINISTRADOR** permita iniciar sesión con GitHub:

1. Ve a GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Rellena los campos:
   - **Application name**: `Watussi Launcher`
   - **Homepage URL**: `https://github.com/watussidev/watussilauncher`
   - **Authorization callback URL**: la misma URL (no se usa)
3. Crea la app y, en su página, marca **Enable Device Flow** y guarda.
4. Copia el **Client ID** (no es secreto) en `config/launcher.json`, en el campo `"githubClientId"`, y genera de nuevo el instalador (`npm run dist`).

Mientras no hagas esto, la ventana de administrador permite entrar pegando un **token fine-grained**. El token necesita *Contents: Read and write* sobre el repo. Se crea en Settings → Developer settings → Fine-grained tokens.

## 1. Iniciar sesión

Pulsa **ADMINISTRADOR**, luego **INICIAR SESIÓN CON GITHUB**, y escribe en github.com el código que aparece.

- Solo entran las cuentas con permiso de escritura en el repositorio. Lo comprueba GitHub en cada operación, no el launcher.
- El acceso se guarda cifrado con Windows, solo en ese PC.
- **CERRAR SESIÓN** está dentro del panel.

## 2. Crear un modpack

Pulsa **Crear modpack** y rellena el nombre, el ID (por ejemplo `watussi-smp`), el **tag** del release (por ejemplo `Deadlock`) y la descripción.

- El launcher crea el release como pre-release y añade el modpack al catálogo como **borrador**. Los jugadores no lo ven todavía.
- Si el tag ya existe en GitHub (como `Deadlock`), se reutiliza con sus archivos.

## 3. Configurarlo

- **Portada**: pulsa *Cambiar portada…* y elige un PNG, JPG o WEBP de hasta 5 MB. Se sube al release y aparece en las tarjetas.
- **Nombre, descripción y URL del manifiesto**: edítalos y pulsa *Guardar datos*. La URL del manifiesto es opcional; si la dejas vacía, se usa el release del tag.
- **Archivos y versiones**:
  - Elige la versión del modpack (vacío = +1 automático), el **loader** (Forge, NeoForge, Fabric, Quilt o Vanilla), la versión de Minecraft y la del loader (las listas salen de las APIs oficiales), y Java (vacío = automático según Minecraft).
  - Añade o quita archivos de `mods`, `config`, etc.
  - Pulsa **Publicar archivos**. Es el mismo sistema seguro de siempre: `modpack.json` se publica al final.

## 4. Publicar, despublicar y eliminar

- **PUBLICAR**: antes de hacerlo visible para todos, el launcher comprueba que `modpack.json` sea accesible y válido, que la versión de Minecraft exista y que el loader elegido exista para esa versión.
- **Despublicar**: los jugadores dejan de ver el modpack en el catálogo. Quien ya lo tenga instalado lo conserva con sus mundos y puede seguir jugando su versión.
- **Eliminar**: hay que escribir el ID para confirmar. Quita el modpack del catálogo y borra su release y su tag en GitHub. Las carpetas de los jugadores no se tocan.

## Auditoría

Cada cambio del catálogo es un commit en el repositorio, con tu usuario y la fecha (`admin: publicar watussi-smp`, etc.). Puedes verlo en GitHub → *Commits* → `catalog/catalog.json`.

## Reglas

- No edites `modpack.json` ni `catalog/catalog.json` a mano, salvo que sepas lo que haces. Se validan, y un error deja el catálogo sin cargar.
- Los releases de modpacks deben seguir siendo **pre-release**. Las versiones del launcher van en releases normales `v*`.
- Carpetas permitidas: `mods`, `config`, `defaultconfigs`, `resourcepacks`, `shaderpacks`, `kubejs`.
- Formatos de ejemplo: [catalog.example.json](catalog.example.json) y [modpack.example.json](modpack.example.json).
