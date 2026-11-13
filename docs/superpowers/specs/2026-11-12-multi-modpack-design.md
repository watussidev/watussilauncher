# Multi-modpack + acceso admin con GitHub — Diseño (aprobado 2026-11-12)

## Intención
Varios modpacks, cada uno con su propia instancia independiente. Solo el administrador puede crearlos, editarlos, publicarlos o eliminarlos, y lo hace desde el launcher sin sacar una versión nueva. Los jugadores ven el catálogo, instalan, actualizan y juegan.

## Decisiones del usuario
- Cada modpack corresponde a un **release/tag de GitHub** del repo `watussidev/watussilauncher` (por ejemplo `Deadlock`).
- **Autorización opción C:** el admin entra con su cuenta de GitHub (OAuth Device Flow). GitHub es quien aplica los permisos: hace falta permiso de escritura en el repo. No hay usuario ni contraseña propios, ni Argon2id ni servidor propio. Esto sustituye al punto 9 del pedido.

## Catálogo
- Está en `catalog/catalog.json` en la rama por defecto del repo. Cada cambio es un commit con el usuario del admin, y ese historial es la auditoría.
- Formato: `{ "catalog_version": 1, "modpacks": [ { id, name, description, tag, image, published, manifest_url? } ] }`.
- `id`: `^[a-z0-9][a-z0-9-]{1,31}$`. `tag`: `^[A-Za-z0-9._-]{1,64}$`. `image`: URL https de GitHub (asset `cover-<hash>.<ext>` del release del modpack).
- Lectura: GitHub Contents API (dato fresco), con raw.githubusercontent.com como alternativa. Se guarda una copia en `launcher/cache/catalog.json` para poder usar el launcher sin conexión.
- Los jugadores solo ven las entradas con `published: true`. El admin las ve todas.

## Manifiesto por modpack
- Es el `modpack.json` actual del release, con un campo opcional `java` (versión mayor) que fuerza la versión de Java. Si no está, se usa la de Mojang.
- `manifest_url` es opcional y debe ser https. Si existe, los archivos se descargan relativos a esa URL; si no, de `releases/download/<tag>/`.

## Instancias
- Cada modpack vive en `instances/<id>/` (mods, config, resourcepacks, shaderpacks, saves, `instance.json` y `.watussi-modpack.json`).
- Se comparten `shared/` (versiones, librerías, recursos) y `runtime/java`. Nunca se comparten mods, configs ni mundos.
- `instance.json`: `{ id, tag, createdAt, lastPlayed }`.
- Al arrancar, solo se buscan actualizaciones de los modpacks instalados. Los no instalados no descargan nada.
- Los ajustes recuerdan `lastPack`.
- **Migración:** si existe `instances/Watussi`, se renombra a `instances/<id>` usando la entrada del catálogo con `tag == "Deadlock"`. No se pierden datos.

## Admin
- Botón **ADMINISTRADOR**: abre un modal con el código del Device Flow y un enlace a github.com/login/device. Necesita `githubClientId` en `config/launcher.json`. Si falta, se puede pegar un token fine-grained como alternativa.
- Se comprueba `permissions.push` en el repo. El token se guarda con `safeStorage`. **CERRAR SESIÓN** borra el token local.
- Operaciones:
  - **Crear:** se valida id/tag únicos, se crea el release como pre-release y la entrada en borrador.
  - **Editar** nombre, descripción, `manifest_url` y portada (subir asset y borrar el anterior).
  - **Archivos y versiones:** se usa la publicación actual (assets por contenido, `modpack.json.new` y luego renombrar), ahora también con la versión del modpack y Java.
  - **Publicar:** se valida la entrada, que `modpack.json` sea accesible y válido, que la versión de Minecraft exista en Mojang y que exista el `.sha1` del instalador de Forge en Maven. Después `published = true`.
  - **Despublicar:** `published = false`. No se toca nada en los PCs de los jugadores.
  - **Eliminar:** se quita del catálogo y se borran el release y el tag. Hay que confirmar escribiendo el id. Las instancias locales de los jugadores se quedan.

## UI
- **Inicio:** cuadrícula de tarjetas (portada, nombre, descripción, versión del modpack, Minecraft y Forge, número de mods, estado y botón).
- **Detalle:** portada como fondo, info y botón INSTALAR, ACTUALIZAR o JUGAR. El inicio se adapta al último modpack jugado.
- **Panel admin:** lista de todos los modpacks con sus estados, editor, gestor de archivos y CERRAR SESIÓN.

## Fuera de alcance
Usuario y contraseña propios, servidor propio, loaders que no sean Forge.
