# Guía de usuario de Agent Hub

Agent Hub te permite ver, instalar, configurar y revertir **skills** y **servidores MCP** de **Claude Code** y **Codex** (en ámbito de usuario) desde el navegador, sin editar ficheros JSON ni TOML a mano.

> **Nota sobre el idioma de la interfaz:** la interfaz de Agent Hub está en inglés. En esta guía citamos entre comillas o en negrita las etiquetas exactas tal como aparecen en pantalla (por ejemplo, **`Install skill`**, **`Review changes`** o **`Apply`**).

## Índice

1. [Primer arranque y modo sandbox](#1-primer-arranque-y-modo-sandbox)
2. [Dashboard](#2-dashboard)
3. [Skills](#3-skills)
4. [Servidores MCP](#4-servidores-mcp)
5. [Revisar cambios](#5-revisar-cambios)
6. [Copias de seguridad y restauración](#6-copias-de-seguridad-y-restauración)
7. [Solución de problemas](#7-solución-de-problemas)

---

## 1. Primer arranque y modo sandbox

### Cómo arrancar Agent Hub

- **A partir de la versión `0.1.0`:**
  ```bash
  npx harness-panel
  ```
- **Desde el código fuente:**
  ```bash
  pnpm install
  pnpm build
  pnpm start
  ```

Al iniciar, Agent Hub arranca un servidor local en `http://127.0.0.1:4519` (si el puerto está ocupado, prueba automáticamente el siguiente disponible), imprime la URL en la terminal y abre tu navegador.

### Opciones de línea de comandos

| Opción | Descripción |
|---|---|
| `--home <dir>` | Usa `<dir>` como un `HOME` simulado (**modo sandbox**). Ninguna lectura de configuración ni escritura sale de esa carpeta. |
| `--port <n>` | Puerto inicial en `127.0.0.1` (por defecto `4519`). Usa `0` para que el sistema operativo asigne un puerto libre automáticamente. |
| `--no-open` | No abre el navegador automáticamente; puedes copiar la URL impresa en consola. |
| `--help` | Muestra la ayuda de uso. |

Si ejecutas desde código fuente con `pnpm start`, añade `--` antes de las opciones:

```bash
pnpm start -- --home /tmp/agent-hub-prueba --port 4600 --no-open
```

### Probar todo sin riesgo con `--home <dir>`

Si quieres explorar Agent Hub antes de conectarlo a tu configuración real de Claude Code y Codex, arráncalo sobre una carpeta temporal vacía:

```bash
mkdir -p /tmp/agent-hub-prueba
npx harness-panel --home /tmp/agent-hub-prueba
```

*(O desde el código fuente: `pnpm start -- --home /tmp/agent-hub-prueba`. Si además quieres precargar datos de ejemplo en una sandbox dentro del repositorio, puedes usar `pnpm dev`.)*

En modo sandbox:
- `HOME`, el almacén de Agent Hub (`~/.agent-hub`), la configuración de Claude Code (`~/.claude`, `~/.claude.json`) y la de Codex (`~/.codex`, `~/.agents/skills`) viven dentro de `<dir>`.
- Cualquier variable `CLAUDE_CONFIG_DIR`, `CODEX_HOME` o `AGENT_HUB_HOME` de tu terminal que apunte fuera de `<dir>` se ignora automáticamente.
- El `PathGuard` interno rechaza cualquier escritura fuera de `<dir>`.

### El indicador `Sandbox mode` y el botón `Refresh`

En la barra superior derecha verás siempre dos elementos:

- **`Sandbox mode` (`On` / `Off`):**
  - **`On`** (en ámbar): arrancaste con `--home <dir>` y estás trabajando sobre un entorno aislado.
  - **`Off`**: estás trabajando sobre tu `HOME` real.
- **`Refresh`:** recarga la vista desde disco. En el MVP, Agent Hub no vigila cambios externos en tiempo real; si editas un fichero a mano o instalas algo desde la terminal mientras la app está abierta, pulsa **`Refresh`** para ver el estado actualizado.

---

## 2. Dashboard

La pantalla inicial (**`Dashboard`**) resume el estado actual de tus herramientas de programación con IA:

![Dashboard de Agent Hub](images/dashboard.png)

Para cada herramienta (**Claude Code** y **Codex**) verás una tarjeta con:

- **Estado de detección:** **`Detected`** si se encontró el binario en tu `PATH` o su carpeta de configuración, o **`Not detected`** junto con un enlace a su documentación oficial (`<harness> documentation`) si no está instalada.
- **`Version`:** versión detectada al consultar el binario (`claude --version` / `codex --version`), o **`Unknown`** si solo existe la configuración.
- **`Configuration path`:** carpeta de configuración que está usando Agent Hub (respetando `CLAUDE_CONFIG_DIR` y `CODEX_HOME` cuando no estás en sandbox).
- **Contadores:** **`Enabled skills`**, **`Disabled skills`** y **`MCP servers`**.
- **`Warnings`:** avisos relevantes, por ejemplo que `~/.agents/skills` se comparte con otros agentes que siguen esa convención, o que existe la carpeta de configuración pero el binario no está en `PATH`.
- Enlaces rápidos a **`Skills`** y **`MCP servers`**.

---

## 3. Skills

### 3.1 Explorar el catálogo

Abre **`Skills`** en la barra lateral para ver todas tus skills en una matriz unificada:

![Catálogo unificado de skills](images/skills-catalog.png)

Puedes acotar la lista usando:
- **`Search skills`**: busca por nombre o descripción.
- **`Harness`**: filtra por herramienta (`All harnesses`, `Claude Code`, `Codex`).
- **`State`**: filtra por estado (`All states`, `Enabled`, `Disabled`, `Not installed`).
- **`Source`**: filtra por origen (`All sources`, `Local`, `GitHub`, `npx skills`, `Unknown`).

Cada skill muestra dos tipos de insignias:
- **Propiedad:** **`Managed`** (instalada y gestionada por Agent Hub) o **`External`** (ya existía en tu equipo o fue instalada con otra herramienta).
- **Origen:** **`GitHub`**, **`Local`**, **`npx skills`** (detectada mediante `~/.agents/.skill-lock.json`) o **`Unknown`**.
- Las skills situadas en ubicaciones heredadas como `~/.codex/skills/` aparecen como **`Read only`**: puedes consultarlas, pero Agent Hub nunca las modifica ni borra.

### 3.2 Ver el detalle de una skill

Haz clic en el nombre de cualquier skill para abrir su página de detalle:

![Detalle de una skill](images/skill-detail.png)

Aquí puedes revisar:
- **`Coding tools`**: estado por herramienta, **`Path on disk`** (ruta exacta) y acciones para activar/desactivar, añadir (`Add`) o quitar (`Remove`) de una herramienta concreta.
- **`Source`**: tipo de origen, repositorio, rama/ref, subruta, commit o ruta local y modo de instalación (`Copy` o `Symbolic link`).
- **`Files`**: listado de archivos contenidos en la carpeta de la skill (hasta 200 entradas).
- **`Frontmatter`**: metadatos YAML extraídos de `SKILL.md`.
- **`SKILL.md`**: el contenido completo de las instrucciones renderizado en Markdown.

### 3.3 Instalar una skill (desde GitHub o carpeta local)

En **`Skills`**, pulsa el botón **`Install skill`** para abrir el asistente de 5 pasos (**`Source`** → **`Inspect`** → **`Harnesses`** → **`Review`** → **`Done`**).

#### Paso 1 — Elegir el origen (`Source`)

Tienes dos pestañas:

- **Pestaña `GitHub`:** escribe en **`Repository or URL`** cualquiera de estos formatos:
  - `owner/repo`
  - `owner/repo@rama-o-tag`
  - `https://github.com/owner/repo`
  - `https://github.com/owner/repo/tree/main/ruta/a/skills`
  - `git@github.com:owner/repo.git`
  *(Requiere tener `git` instalado en tu equipo. Para repositorios privados usa las credenciales de Git o SSH ya configuradas en tu sistema, en modo no interactivo.)*
- **Pestaña `Local folder`:** escribe en **`Folder path`** la ruta absoluta a una carpeta que contenga un `SKILL.md` o a un directorio padre con varias skills (empezando por `/` o `~/`), y elige el **`Install mode`**:
  - **`Copy`** (por defecto): copia la skill al almacén interno de Agent Hub (`~/.agent-hub/skills/<nombre>`) y crea enlaces simbólicos hacia allí en cada harness. La skill queda autocontenida aunque muevas o borres la carpeta original.
  - **`Link — for developing your own skill`**: enlaza los harnesses directamente a tu carpeta local. Ideal si estás desarrollando tu propia skill: cada cambio que guardes en disco se refleja al instante sin reinstalar.

Pulsa **`Inspect source`** para analizar el origen. En este paso todavía no se escribe nada en tus herramientas.

#### Paso 2 — Seleccionar skills (`Inspect`)

![Asistente de instalación de skills, paso Inspect](images/skill-install.png)

Agent Hub muestra las skills descubiertas (`SKILL.md`), sus archivos y un aviso de seguridad recordando que las skills pueden incluir scripts y conviene revisar qué instalas (Agent Hub nunca los ejecuta).

- Marca las skills que quieres instalar (puedes usar **`Select all`** o **`Clear selection`**).
- Si una skill tiene un `SKILL.md` inválido o ya existe otra con el mismo nombre (gestionada o externa), aparece marcada como no seleccionable: **Agent Hub nunca sobrescribe una skill existente**.
- Pulsa **`Continue`**.

#### Paso 3 — Elegir herramientas (`Harnesses`)

Marca en qué herramientas quieres activar las skills seleccionadas (las herramientas detectadas vienen preseleccionadas) y pulsa **`Review changes`**.

#### Pasos 4 y 5 — Revisar (`Review`) y finalizar (`Done`)

Se abre el diálogo **`Review changes`** con todos los archivos y enlaces simbólicos que se van a crear. Revisa los cambios y pulsa **`Apply`**.

Al terminar verás la pantalla **`Skills installed`** con el resumen y accesos a **`View skills catalog`**, **`Install more skills`** y **`View backups`**.

### 3.4 Activar, desactivar y añadir o quitar por herramienta

- **Activar o desactivar:** en la matriz de **`Skills`** (o en el detalle de la skill), haz clic en el interruptor de **`Claude Code`** o **`Codex`**. Se abrirá **`Review changes`** para confirmar antes de aplicar:
  - En **Claude Code**, desactivar añade `"skillOverrides": { "<nombre>": "off" }` en `~/.claude/settings.json` (sin borrar los ficheros). Volver a activarla elimina esa entrada.
  - En **Codex**, desactivar añade un bloque `[[skills.config]]` con `enabled = false` en `~/.codex/config.toml` preservando el resto del fichero y sus comentarios. Volver a activarla retira ese bloque.
- **Añadir a otro harness (`Add`) o quitar de uno concreto (`Remove`):** en skills **`Managed`**, si una skill está instalada solo en una herramienta puedes añadirla a la otra con **`Add`** (o quitarla solo de una con **`Remove`**) sin perderla del registro de Agent Hub.

### 3.5 Desinstalar una skill

Solo las skills **`Managed`** (que no sean `Read only`) pueden desinstalarse desde Agent Hub:

1. En el catálogo de **`Skills`** o en el detalle de la skill, pulsa **`Uninstall`**.
2. Confirma en el diálogo pulsando **`Review uninstall`**.
3. Revisa el plan en **`Review changes`** (eliminación de symlinks, limpieza de overrides/reglas y borrado de la copia gestionada en `~/.agent-hub/skills/` si existía) y pulsa **`Apply`**.

Agent Hub nunca elimina skills **`External`** que instalaste por tu cuenta fuera de la app.

### 3.6 Actualizaciones de skills

El comportamiento depende del origen de cada skill:

- **Skills locales en modo `Link`:** los cambios que hagas en tu carpeta local se ven al instante en tus harnesses; no hace falta actualizarlas.
- **Skills de `GitHub` y copias locales (`Copy`):** el motor de Agent Hub compara el estado guardado (el `treeSha`/commit en GitHub o el hash de contenido de la carpeta local) con el origen a través de los endpoints locales `/api/v1/skills/updates` y `/api/v1/skills/update/plan`. Cuando se detecta una versión más reciente, la interfaz muestra la insignia **`Update available`** en el catálogo y en el detalle de la skill.
  > **Nota del MVP (0.x):** el botón interactivo para comprobar y aplicar actualizaciones con un clic directamente desde la interfaz está previsto para una iteración posterior. Mientras tanto, las actualizaciones gestionadas pueden lanzarse mediante la API local o desinstalando y reinstalando la skill desde **`Install skill`**.
- **Skills instaladas con `npx skills`:** aparecen como externas y solo informan del estado; actualízalas con la CLI de Skills (`npx skills`).

---

## 4. Servidores MCP

### 4.1 Lista de servidores e importación

Abre **`MCP servers`** en la barra lateral para ver todos los servidores MCP de ámbito de usuario definidos en Claude Code, Codex y el registro de Agent Hub:

![Lista de servidores MCP](images/mcp-servers.png)

En cada fila verás:
- Nombre, insignia **`Managed`** o **`External`**, transporte (**`STDIO`** o **`HTTP`**) y un resumen del comando o URL.
- **Conflictos (`Conflict`):** si Claude Code y Codex tienen un servidor con el mismo nombre pero definiciones distintas (por ejemplo, diferentes variables de entorno o `cwd`), Agent Hub señala los campos que difieren en lugar de sobrescribir silenciosamente.
- **Importar servidores externos:** marca las casillas de los servidores **`External`** que quieras centralizar y pulsa **`Import`** para incorporarlos al registro de Agent Hub tras revisar el plan.

### 4.2 Añadir un servidor MCP (stdio o HTTP)

Pulsa **`Add server`** para abrir el formulario **`Add MCP server`**:

![Formulario para añadir un servidor MCP](images/mcp-form.png)

1. **`Name`**: identificador único (de 1 a 64 caracteres: letras, números, `-` o `_`).
2. **`Description`** *(opcional)*: nota breve para recordarte qué hace el servidor.
3. **`Transport`**:
   - **`Local command (stdio)`**:
     - **`Command`**: ejecutable local (por ejemplo `npx`, `node`, `uvx`).
     - **`Arguments`**: añade cada argumento con **`Add argument`** (p. ej. `-y` y `@modelcontextprotocol/server-github`).
     - **`Working directory`** *(opcional)*: directorio de trabajo. Ten en cuenta que **Claude Code no soporta `cwd`** (el formulario muestra un aviso si lo rellenas junto con Claude Code).
     - **`Environment variables`**: añade variables con **`Add variable`**.
   - **`Remote URL (HTTP)`**:
     - **`URL`**: dirección del endpoint HTTP del servidor MCP.
     - **`Bearer token environment variable`** *(opcional)*: nombre de la variable de entorno que contiene el token `Bearer`.
     - **`HTTP headers`**: cabeceras adicionales con **`Add header`** (si defines a la vez un bearer token y una cabecera `Authorization`, Claude Code usará el bearer token).
4. **Secretos en variables y cabeceras (`Value source`):**
   - **`Read from environment variable (recommended)`:** Agent Hub guarda únicamente el *nombre* de la variable de entorno (**`Source environment variable`**), nunca el secreto en claro. Cuando escribes un nombre de variable con aspecto de secreto (por ejemplo `GITHUB_TOKEN` o `API_KEY`), Agent Hub preselecciona automáticamente esta opción.
     - *Nota sobre Codex:* en variables de entorno `stdio`, Codex exige que **`Source environment variable`** tenga exactamente el mismo nombre que **`Variable name`** (el formulario te avisa si no coinciden).
   - **`Value`** *(valor literal)*: úsalo solo si no puedes definir la variable en tu entorno. El campo está oculto tipo contraseña (puedes pulsar **`Show value`** / **`Hide value`**; se vuelve a ocultar al salir del campo). El valor se redacta automáticamente en todos los diffs y respuestas de la API.
5. **`Harnesses`**: marca en qué herramientas quieres habilitar el servidor y pulsa **`Review changes`** → **`Apply`**.

### 4.3 Editar, activar/desactivar y eliminar servidores MCP

- **Editar (`Edit`):** abre **`Edit MCP server`**. Cualquier secreto literal guardado anteriormente aparece en **`Value source`** como **`•••• (keep current)`**, de modo que puedes modificar otros campos sin reintroducir el secreto (o elegir reemplazarlo). Los campos nativos avanzados propios de Claude Code o Codex que Agent Hub no modela se conservan intactos al guardar.
- **Activar o desactivar por herramienta:** usa el interruptor de cada columna y confirma en **`Review changes`**:
  - En **Codex**, alterna `enabled = true` / `enabled = false` dentro de `[mcp_servers.<nombre>]` en `~/.codex/config.toml`.
  - En **Claude Code**, no existe un interruptor global para servidores MCP de usuario: **desactivar retira la entrada de `~/.claude.json`**, pero Agent Hub conserva la definición en `~/.agent-hub/registry.json` para que puedas volver a activarla con un clic (el icono informativo `i` en la cabecera de Claude Code lo recuerda).
- **Eliminar (`Remove`):** abre el diálogo **`Remove <servidor>`** donde puedes elegir el ámbito (**`Removal scope`**):
  - **`Remove from all tools and Agent Hub`** (o **`Remove from all tools`** si es externo): lo elimina de todas las herramientas y del registro.
  - **`Remove from selected tools only`**: lo quita solo de las herramientas que selecciones, manteniendo la definición guardada en Agent Hub.
  Pulsa **`Review removal`** y confirma en **`Review changes`**.

---

## 5. Revisar cambios

Ninguna acción de Agent Hub escribe directamente en tus ficheros. Siempre se abre antes el diálogo **`Review changes`**:

![Diálogo Review changes mostrando un diff unificado](images/change-review.png)

En él verás:
- **`Planned operations`**: resumen legible de qué se va a hacer en cada herramienta.
- **`Files`**: lista de archivos, enlaces simbólicos o carpetas que se crearán, modificarán o eliminarán. Haz clic en cualquier fila para desplegar el diff unificado (con secretos enmascarados como `••••`), el destino de un enlace simbólico (**`Link target`**) o la carpeta origen de una copia (**`Source directory`**).
- **`Diagnostics`**: avisos (`Info`, `Warning`) o errores (`Error`). Si existe algún error bloqueante, el botón **`Apply`** permanece desactivado hasta corregir el problema.

Al pulsar **`Apply`**:
1. Agent Hub comprueba que ninguno de los ficheros haya cambiado en disco desde que se calculó el plan.
2. Crea automáticamente un **backup** de todos los ficheros afectados.
3. Aplica los cambios con escritura atómica (si algo falla, revierte automáticamente desde ese backup).
4. Muestra una notificación con el enlace **`View backup`** para ir directamente a la copia recién creada.

Si un plan lleva abierto más de **10 minutos** (expirado) o algún fichero cambió mientras lo revisabas (por ejemplo, si Claude Code reescribió `~/.claude.json`), Agent Hub detiene la aplicación sin sobrescribir nada y muestra el botón **`Recalculate`** para generar un plan actualizado.

---

## 6. Copias de seguridad y restauración

Abre **`Changes & backups`** en la barra lateral para consultar el historial de snapshots creados automáticamente antes de cada cambio aplicado:

![Pantalla Changes & backups con detalle y botón Restore](images/changes-backups.png)

- **Lista `Backups`:** ordenada del más reciente al más antiguo, mostrando el motivo, la fecha relativa/absoluta y una vista previa de los ficheros afectados.
- **Panel `Backup details`:** muestra el **`Backup ID`**, la fecha (**`Created`**), el identificador del **`Change plan`** y todos los **`Affected files`** indicando si eran copias de un archivo existente (**`Saved snapshot`**) o archivos creados por aquel cambio (**`Created by change`**).
- **Cómo restaurar un backup:**
  1. Selecciona el snapshot al que quieres volver.
  2. Pulsa **`Restore`**.
  3. Agent Hub genera un plan de restauración y abre **`Review changes`** con el diff exacto de lo que va a volver atrás.
  4. Pulsa **`Apply`**. Antes de restaurar también se crea un backup del estado actual, así que incluso una restauración se puede deshacer.

---

## 7. Solución de problemas

### Un harness aparece como `Not detected`
- Comprueba en tu terminal que `claude` o `codex` están en tu `PATH` (`which claude`, `which codex`) o que existe su directorio de configuración (`~/.claude`, `~/.codex`).
- Si usas directorios personalizados, asegúrate de tener exportadas `CLAUDE_CONFIG_DIR` o `CODEX_HOME` en la misma terminal desde la que arrancas Agent Hub (en modo sandbox `--home`, las rutas fuera del sandbox se ignoran a propósito).
- Pulsa **`Refresh`** en la cabecera tras instalar el harness o ajustar la configuración.

### Error al inspeccionar un repositorio de GitHub (`Git is required` o fallo al clonar)
- Asegúrate de que `git` esté instalado y disponible en tu `PATH`.
- Verifica que la URL o el formato `owner/repo` / `owner/repo@ref` exista y sea accesible.
- Agent Hub clona con `GIT_TERMINAL_PROMPT=0` y `ssh -o BatchMode=yes` para no quedarse bloqueado pidiendo contraseñas en segundo plano. Si el repositorio es privado, configura antes tu clave SSH (cargada en `ssh-agent`) o tu credential helper de Git.
- Si aparece un aviso de límite de peticiones de la API de GitHub al comprobar actualizaciones, exporta un token en `GITHUB_TOKEN` o `GH_TOKEN` antes de iniciar Agent Hub.

### `Your configuration changed since this plan was prepared`
Un archivo afectado cambió en disco entre que abriste **`Review changes`** y pulsaste **`Apply`** (es habitual si **Claude Code** está abierto en otra terminal y reescribe `~/.claude.json`). Pulsa **`Recalculate`** para calcular el diff sobre la versión más reciente del fichero y vuelve a aplicar.

### `This change plan has expired` o `Inspected source expired`
- Los planes de cambio caducan tras **10 minutos**: pulsa **`Recalculate`** para generar uno nuevo.
- Un repositorio o carpeta inspeccionados en el asistente de skills se mantienen en staging temporal durante **30 minutos**: vuelve al paso 1 (**`Back to source`**) y pulsa **`Inspect source`** de nuevo.

### Los cambios no aparecen todavía en Claude Code o Codex
Claude Code y Codex cargan sus skills y configuración MCP al iniciar sesión. Reinicia tu sesión de Claude Code o Codex tras aplicar cambios desde Agent Hub.

### El navegador no se abre al arrancar
Copia manualmente la URL `http://127.0.0.1:<puerto>` que Agent Hub imprime en la terminal y ábrela en tu navegador, o arranca directamente con `--no-open`.

### Al arrancar desde el código fuente aparece `Agent Hub interface unavailable` (HTTP 503)
La interfaz web aún no se ha compilado. Ejecuta `pnpm build` en la raíz del repositorio y recarga la página.
