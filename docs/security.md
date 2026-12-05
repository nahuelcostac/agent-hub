# Seguridad y preguntas frecuentes (FAQ)

Agent Hub gestiona ficheros sensibles de tu entorno de desarrollo local. Este documento describe con precisión qué ficheros puede tocar, cuáles tiene prohibido modificar, cómo trata los secretos, cómo protege su servidor local y cómo funcionan las copias de seguridad.

## Índice

1. [Qué ficheros puede modificar Agent Hub y cuáles nunca toca](#1-qué-ficheros-puede-modificar-agent-hub-y-cuáles-nunca-toca)
2. [Cómo se manejan los secretos](#2-cómo-se-manejan-los-secretos)
3. [Modelo de seguridad del servidor local](#3-modelo-de-seguridad-del-servidor-local)
4. [Backups, escritura atómica y rollback](#4-backups-escritura-atómica-y-rollback)
5. [Preguntas frecuentes (FAQ)](#5-preguntas-frecuentes-faq)

---

## 1. Qué ficheros puede modificar Agent Hub y cuáles nunca toca

Ningún adaptador ni servicio escribe directamente en disco: toda operación se planifica primero sobre un sistema de archivos virtual (`PlanningFs`) y únicamente el motor `ApplyEngine` ejecuta las escrituras tras pasar la validación de **`PathGuard`**.

`PathGuard` combina **raíces permitidas** (lista blanca), una lista explícita de rutas prohibidas (**`neverTouch`**) y resolución de rutas reales (`realpath`) para impedir escapes mediante `..` o enlaces simbólicos. Además rechaza rutas relativas y caracteres nulos (`\0`).

### Tabla de ficheros por componente

| Componente | Rutas que Agent Hub puede modificar | Qué modifica exactamente | Rutas bloqueadas (`neverTouch`) o solo lectura |
|---|---|---|---|
| **Agent Hub** (`$AGENT_HUB_HOME`, por defecto `~/.agent-hub/`, permisos `0700`) | `registry.json` (`0600`)<br>`skills/<name>/`<br>`backups/<id>/` (`0700`, ficheros `0600`) | Metadatos de skills y MCP gestionados, copias canónicas de skills y snapshots de backup. `ApplyEngine` añade una guarda adicional para que ningún plan pueda editar ni reemplazar `backups/`. | `backups/` está protegido contra modificación por cualquier plan de cambio. |
| **Claude Code** (`~/.claude/` o `$CLAUDE_CONFIG_DIR`) | `<config>/skills/<name>`<br>`<config>/settings.json`<br>`~/.claude.json` *(o `$CLAUDE_CONFIG_DIR/.claude.json` si `CLAUDE_CONFIG_DIR` está definida)* | Enlaces simbólicos de skills gestionadas; clave `skillOverrides` en `settings.json`; clave `mcpServers` de primer nivel (ámbito usuario) en `.claude.json`. | **Nunca toca (`neverTouch`):**<br>`.credentials.json`<br>`projects/`<br>`sessions/`<br>`history.jsonl`<br>`file-history/`<br>`cache/`<br>`plugins/`<br>`skills/synced/` |
| **Codex** (`~/.codex/` o `$CODEX_HOME`, y `~/.agents/skills/`) | `<CODEX_HOME>/config.toml`<br>`~/.agents/skills/<name>` | Bloques `[[skills.config]]` y tablas `[mcp_servers.<id>]` en `config.toml`; enlaces simbólicos de skills gestionadas en `~/.agents/skills/`. | **Nunca toca (`neverTouch`):**<br>`auth.json`, `history.jsonl`, `log/`, `sessions/`, `rules/`, `memories`, `state_5.sqlite*`, `logs_1.sqlite*`, `<CODEX_HOME>/skills/` (heredada, solo lectura).<br>Además, al estar la lista blanca limitada estrictamente a `config.toml` y `~/.agents/skills/`, cualquier otro fichero de `$CODEX_HOME` queda fuera de escritura.<br>`~/.agents/.skill-lock.json` es **solo lectura**. |

### Preservación de tus configuraciones

Agent Hub **no reserializa ficheros enteros**:
- Para **JSON** (`settings.json`, `.claude.json`) usa ediciones quirúrgicas con `jsonc-parser`, conservando el orden de claves, la indentación y todas las propiedades ajenas a skills/MCP (como proyectos, preferencias o cachés de Claude Code).
- Para **TOML** (`config.toml`) edita solo las secciones de skills y MCP preservando comentarios, espacios y tablas existentes (`[projects.*]`, `[plugins.*]`, campos avanzados de cada servidor MCP, etc.).

### Aislamiento en modo sandbox (`--home <dir>`)

Cuando arrancas con `--home <dir>`:
- `HOME` pasa a ser `<dir>` y `PathGuard` activa un límite `sandboxRoot = <dir>` que impide escribir fuera de ese directorio.
- Cualquier variable heredada (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `AGENT_HUB_HOME`) que apunte fuera de `<dir>` se descarta automáticamente.

---

## 2. Cómo se manejan los secretos

### Referencias a variables de entorno (opción recomendada)

Al configurar variables de entorno o cabeceras HTTP de un servidor MCP, Agent Hub recomienda **`Read from environment variable (recommended)`** (`{ fromEnv: "NOMBRE_VAR" }`):

- El valor del secreto **nunca se guarda** en `~/.agent-hub/registry.json`, ni en `~/.claude.json`, ni en `~/.codex/config.toml`, ni en los backups.
- Solo se escribe la referencia en el formato nativo de cada harness:
  - En **Claude Code:** `"${VAR}"` (o `"Bearer ${VAR}"` en `Authorization`).
  - En **Codex:** `env_vars = ["VAR"]`, `env_http_headers`, o `bearer_token_env_var = "VAR"`.

### Valores literales y redacción automática

Si decides introducir un secreto como valor literal (**`Value`**), Agent Hub aplica varias capas de protección:

1. **Detección automática:** identifica secretos tanto por el nombre de la clave (`Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie`, `X-Api-Key`, `Api-Key`; nombres que contengan `SECRET`, `PASSWORD`, `PASSWD` o `CREDENTIAL`; o nombres cuyo último segmento sea `TOKEN`, `KEY`, `APIKEY` o `PAT`) como por el contenido del valor (prefijos conocidos como `sk-`, `ghp_`/`github_pat_`, `xox*`/`xapp-`, `AKIA`/`ASIA`, `AIza`, `glpat-`, `npm_`, `hf_`, tokens JWT `eyJ...`, `Bearer`/`Basic`, claves privadas PEM, URLs con usuario/contraseña o parámetros secretos, y cadenas opacas de alta entropía de ≥ 20 caracteres).
2. **Enmascarado en API y diffs:**
   - Al listar servidores MCP por el API (`redactMcpServer`), los secretos literales se reemplazan por `••••` seguido de los últimos 4 caracteres (o solo `••••` si tienen menos de 8 caracteres).
   - Antes de construir los diffs unificados y respuestas de planes (`toPlanDto`), se enmascaran los secretos conocidos (incluidas sus formas escapadas en JSON y TOML) y cualquier valor que coincida con las reglas de detección, sustituyéndolos por `••••` tanto en el texto del diff como en operaciones y diagnósticos. Para `registry.json` y restauraciones de backup, la API solo devuelve el diff redactado y omite los contenidos completos `before`/`after`.
3. **Edición segura en el navegador:**
   - Al editar un servidor existente, un secreto ya guardado aparece como **`•••• (keep current)`** sin enviarse en claro al navegador; puedes mantenerlo o reemplazarlo.
   - Los campos de valor literal usan `<input type="password">` con `autoComplete="new-password"` y vuelven a ocultarse automáticamente al perder el foco si pulsaste **`Show value`**.
4. **Permisos en disco:**
   - El directorio `~/.agent-hub/` y `~/.agent-hub/backups/` se crean con permisos `0700` (solo tu usuario).
   - `~/.agent-hub/registry.json` y cada archivo dentro de un snapshot de backup se escriben con permisos `0600`.
   - Ten en cuenta que, si usas un valor literal, **ese valor sí debe escribirse en el fichero nativo del harness** (`~/.claude.json` o `~/.codex/config.toml`) para que Claude Code o Codex puedan utilizar el servidor MCP, y quedará almacenado en `registry.json` (`0600`) y en los backups (`0600`). Por eso se recomienda siempre usar referencias a variables de entorno.
5. **Logs:** en la versión actual Agent Hub no escribe ficheros de log en disco; en la terminal solo imprime la URL local y errores genéricos sin secretos.

---

## 3. Modelo de seguridad del servidor local

Agent Hub se ejecuta como un servidor HTTP local en tu máquina con medidas específicas contra ataques desde otras pestañas del navegador (CSRF y DNS rebinding) y accesos en red:

- **Solo loopback (`127.0.0.1`):** el servidor se liga exclusivamente a `127.0.0.1`, nunca a `0.0.0.0` ni a interfaces de red externas.
- **Token aleatorio por arranque:** cada vez que inicias Agent Hub se genera un token aleatorio de 256 bits (`crypto.randomBytes(32)`). El servidor lo inyecta en el `index.html` servido mediante `<meta name="agent-hub-token">` con cabecera `Cache-Control: no-store`. Todas las peticiones a `/api/v1/*` deben incluir ese token en la cabecera `X-Agent-Hub-Token`, que se verifica en tiempo constante (`SHA-256` + `crypto.timingSafeEqual`).
- **Comprobación estricta de `Host`:** cualquier petición cuyo encabezado `Host` no sea exactamente `127.0.0.1:<puerto>` o `localhost:<puerto>` se rechaza con HTTP `403` (`PATH_FORBIDDEN`), bloqueando ataques de *DNS rebinding*.
- **Comprobación de `Origin` y sin CORS:** en cualquier método de escritura (todo lo distinto de `GET`, `HEAD` y `OPTIONS`), si la petición incluye un encabezado `Origin` distinto de `http://127.0.0.1:<puerto>` o `http://localhost:<puerto>`, se rechaza con HTTP `403`. El servidor no envía cabeceras CORS (`Access-Control-Allow-Origin`).

### Qué ejecuta Agent Hub (y qué nunca ejecuta)

- **Nunca ejecuta skills ni sus scripts.** Al instalar una skill muestra sus archivos y un aviso para que revises su contenido antes de confirmarla.
- **Nunca arranca ni ejecuta servidores MCP.** Solo lee y actualiza su configuración declarativa.
- **Comandos externos limitados y sin shell (`shell: false`):**
  - `claude --version` y `codex --version` (timeout de 3 segundos) para detectar la versión instalada.
  - `git` cuando inspeccionas un repositorio de GitHub para instalar o actualizar una skill, ejecutado con opciones endurecidas: `core.hooksPath=/dev/null`, `--no-recurse-submodules`, `--template=`, `GIT_TERMINAL_PROMPT=0`, `core.sshCommand=ssh -o BatchMode=yes`, `protocol.allow=never` (permitiendo únicamente `https` y `ssh`), `http.followRedirects=false` y timeout de 30 segundos. La carpeta `.git` se elimina tras la extracción y el directorio temporal se borra automáticamente pasados 30 minutos.
  - `open` (macOS) o `xdg-open` (Linux) para abrir la URL local en tu navegador, salvo que pases `--no-open`.
- **Acceso a red externa:** Agent Hub no envía telemetría ni contacta ningún servidor propio. Solo realiza conexiones salientes cuando tú inspeccionas un repositorio de GitHub (`git clone --depth 1`) o consultas la API de GitHub (`https://api.github.com`) para comprobar si existen actualizaciones de skills.

---

## 4. Backups, escritura atómica y rollback

Cada aplicación de un plan en `ApplyEngine` sigue esta secuencia estricta (serializada de una en una):

1. **Validación del plan:** rechaza planes ya aplicados (`CONFLICT`), caducados tras su TTL de 10 minutos (`PLAN_EXPIRED`) o con diagnósticos de error bloqueantes (`VALIDATION`).
2. **Precondición por hash (`PLAN_STALE`):** calcula el hash actual de cada ruta afectada en disco. Si algún fichero cambió desde que se generó el plan, aborta antes de escribir nada.
3. **Backup automático previo:** guarda un snapshot completo de los archivos, enlaces simbólicos y metadatos afectados en `~/.agent-hub/backups/<timestamp>_<hex>/` (directorio `0700`, `manifest.json` y ficheros `file-N` con permisos `0600` y suma SHA-256 verificada al restaurar).
4. **Segunda comprobación y escritura atómica:** vuelve a verificar las precondiciones y escribe cada fichero mediante archivo temporal + `rename`, preservando los permisos originales del fichero.
5. **Rollback automático ante fallos:** si cualquier operación falla durante la escritura, `ApplyEngine` revierte automáticamente todos los archivos, enlaces y directorios creados usando el snapshot recién tomado.
6. **Restauración revisable:** restaurar cualquier backup desde **`Changes & backups`** genera un plan revisable en **`Review changes`** y crea un nuevo backup del estado previo antes de aplicarlo.

---

## 5. Preguntas frecuentes (FAQ)

### ¿Agent Hub envía telemetría o sube mis configuraciones a internet?
No. Agent Hub se ejecuta completamente en tu máquina (`127.0.0.1`) y no tiene ningún servidor remoto ni telemetría. El único tráfico de red externo ocurre bajo tu acción explícita al inspeccionar un repositorio de GitHub o comprobar actualizaciones de skills en `api.github.com`.

### ¿Puede otra página abierta en mi navegador modificar mi configuración mientras Agent Hub está en marcha?
No. Las rutas del API exigen el token aleatorio generado al arrancar (servido en un HTML con `Cache-Control: no-store` sin cabeceras CORS), y el servidor rechaza peticiones con cabeceras `Host` u `Origin` ajenas a `127.0.0.1:<puerto>` o `localhost:<puerto>`.

### ¿Agent Hub ejecuta las skills que instalo o prueba los servidores MCP arrancándolos?
No, nunca. Agent Hub únicamente gestiona los archivos de configuración y enlaces simbólicos. Aun así, recuerda que **Claude Code y Codex sí pueden leer o ejecutar lo que instales** cuando los utilices: revisa siempre el contenido de `SKILL.md` y los archivos de cualquier skill antes de pulsar **`Apply`**.

### ¿Dónde acaban los secretos si elijo un valor literal en lugar de una variable de entorno?
Se escriben en el fichero de configuración del harness donde activaste ese servidor MCP (`~/.claude.json` o `~/.codex/config.toml`), en `~/.agent-hub/registry.json` (permisos `0600`) y en los backups locales (`0600`) que capturen esos ficheros. Nunca se devuelven en claro en respuestas del API ni en los diffs. Siempre que sea posible, elige **`Read from environment variable (recommended)`**.

### ¿Qué ocurre si Claude Code está abierto y modifica `~/.claude.json` mientras reviso un plan?
Antes de aplicar, `ApplyEngine` vuelve a calcular el hash de `~/.claude.json`. Si el fichero cambió desde la planificación, aborta la escritura con `PLAN_STALE` sin perder los cambios de Claude Code y te ofrece pulsar **`Recalculate`** para regenerar el diff sobre el fichero actual.

### ¿Por qué aparece el aviso de que `~/.agents/skills` se comparte con otros agentes?
Porque `~/.agents/skills/` es una ruta compartida por Codex y otras herramientas que siguen la convención universal de skills. Cualquier skill instalada ahí puede ser detectada por otros agentes que lean esa carpeta. Por el mismo motivo, desactivar una skill en Codex no la borra de `~/.agents/skills/`, sino que añade una regla `enabled = false` en `~/.codex/config.toml`.

### ¿Por qué al desactivar un servidor MCP en Claude Code desaparece su entrada de `~/.claude.json`?
Claude Code no dispone de un atributo `enabled = false` para servidores MCP en ámbito de usuario. Por ello, desactivarlo retira temporalmente la entrada de `~/.claude.json`, mientras Agent Hub mantiene guardada su definición en `~/.agent-hub/registry.json` para que puedas volver a activarlo cuando quieras.

### ¿Cómo pruebo Agent Hub sin ningún riesgo para mi configuración real?
Arranca con `--home /tmp/agent-hub-prueba` y verifica que en la esquina superior derecha aparece **`Sandbox mode: On`**. En ese modo, `PathGuard` impide escribir fuera de ese directorio.

### ¿Cómo elimino todos los datos de Agent Hub si dejo de usarlo?
1. Si instalaste skills gestionadas desde Agent Hub, desinstálalas primero desde la interfaz (o borra sus enlaces simbólicos en `~/.claude/skills/` y `~/.agents/skills/`).
2. Detén Agent Hub y elimina la carpeta `~/.agent-hub/` (contiene `registry.json`, copias de skills y backups). Tus configuraciones nativas de Claude Code y Codex seguirán funcionando con normalidad.
