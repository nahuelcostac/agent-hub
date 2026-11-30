# Formatos de configuración de los harnesses (ámbito de usuario)

> Investigado el 2026-11-30 contra la documentación oficial y contra una instalación real (Claude Code **2.1.332**, Codex CLI **0.166.0**, macOS).
> **Verificación 2026-11-30 (#18):** comprobación experimental en HOME sandbox contra `claude` **2.1.332 (Claude Code)** y `codex` **codex-cli 0.166.0** (más inspección de código fuente en `openai/codex@rust-v0.166.0`, commit `593389380740`). Procedimiento reproducible en [scripts/smoke/verify-mechanisms.md](../../scripts/smoke/verify-mechanisms.md).
> Leyenda de confianza: **[V]** verificado (texto literal de la documentación, código fuente o comprobado en una instalación real) · **[R]** resumen de la documentación, pendiente de verificar · **[?]** no documentado o ambiguo.
> Cualquier afirmación [R]/[?] que use un adaptador **debe** verificarse en la issue de verificación con harnesses reales (ver [PLAN.md](../PLAN.md)) y la tabla debe actualizarse.

Fuentes:
- Claude Code: https://code.claude.com/docs/en/skills · https://code.claude.com/docs/en/mcp · https://code.claude.com/docs/en/settings · https://code.claude.com/docs/en/plugins
- Codex: https://developers.openai.com/codex/skills · https://developers.openai.com/codex/mcp · https://developers.openai.com/codex/config-reference (redirigen a `learn.chatgpt.com/docs/...`) · https://github.com/openai/codex/blob/main/docs/config.md

---

## 1. Claude Code

### 1.1 Raíz de configuración
- `~/.claude/` por defecto; la variable `CLAUDE_CONFIG_DIR` la reubica **[V]** ("stores your settings, session history, and plugins there").
- `~/.claude.json` es un fichero distinto, que Claude Code reescribe constantemente (estado de cuenta, proyectos, cachés, MCP de usuario) **[V]**. Con `CLAUDE_CONFIG_DIR` definido se reubica a `$CLAUDE_CONFIG_DIR/.claude.json` (permisos `0600`, backup en `$CLAUDE_CONFIG_DIR/backups/`) y **se ignora** `~/.claude.json` **[V]** *(Claude Code 2.1.332)*.
- Nunca tocar: `.credentials.json`, `projects/`, `sessions/`, `history.jsonl`, `file-history/`, `cache/`, `plugins/`.

### 1.2 Skills
- Ubicación personal: `~/.claude/skills/<skill-name>/SKILL.md` **[V]**. Otros ámbitos (fuera del MVP): proyecto `.claude/skills/`, empresa (directorio gestionado), plugins `<plugin>/skills/` (con espacio de nombres `plugin:skill`).
- `~/.claude/skills/synced/` está **reservado** (sincronizado desde claude.ai): no escribir allí **[V]**.
- Precedencia ante nombres iguales: empresa > personal > proyecto **[V]**.
- **Symlinks soportados**: una entrada `<skill-name>` puede ser un enlace simbólico a un directorio externo **[V]** *(Claude Code 2.1.332: detectada en `system:init`, en el prompt del modelo y controlable con `skillOverrides`)*.
- Frontmatter (claves desconocidas se ignoran) **[R]**: `name`, `description`, `when_to_use`, `argument-hint`, `arguments`, `disable-model-invocation`, `user-invocable`, `allowed-tools`, `disallowed-tools`, `model`, `effort`, `context`, `agent`, `background`, `hooks`, `paths`, `shell`, `metadata`, `license`, `compatibility`. **Nota verificada [V]** *(2.1.332)*: para skills personales en `<config>/skills/<dir>/SKILL.md`, el identificador efectivo de la skill (y la clave de `skillOverrides`) es el **nombre del directorio** `<dir>`, aunque el frontmatter declare otro `name`.
- Restricciones **[R]**: nombres sin caracteres de control ni `<`/`>`; nombres reservados `synced`, `anthropic-skills`; `description` + `when_to_use` truncados a 1536 caracteres en el listado; recomendado < 500 líneas.
- **Desactivar sin borrar** **[V]** *(Claude Code 2.1.332)* — mecanismo elegido para el MVP:
  ```jsonc
  // ~/.claude/settings.json (o $CLAUDE_CONFIG_DIR/settings.json)
  { "skillOverrides": { "deploy": "off" } }   // valores verificados: "on" | "name-only" | "user-invocable-only" | "off"
  ```
  Verificado offline en 2.1.332 (evento `system:init` y payload `/v1/messages`): `"off"` oculta la skill (directa o symlink) de `init.skills`, `slash_commands` y del prompt del modelo; `"name-only"` mantiene el nombre sin la descripción en el prompt; `"user-invocable-only"` mantiene el slash command pero la retira del prompt del modelo; `"on"` restaura la visibilidad completa. La clave debe ser el nombre del directorio. No afecta a skills de plugins. Alternativas documentadas: reglas de permiso `Skill(name)` en `deny`, o frontmatter `disable-model-invocation`.

### 1.3 Servidores MCP
- Ámbitos **[V]**: `local` (por defecto) → `~/.claude.json` → `projects["<ruta>"].mcpServers`; `project` → `.mcp.json`; `user` → `~/.claude.json` → `mcpServers` de primer nivel (confirmado en la instalación real: la clave existe en el nivel superior).
- **El MVP solo gestiona el ámbito `user`** (`mcpServers` de primer nivel de `~/.claude.json`).
- Esquema de entrada **[V/R]**:
  ```jsonc
  // stdio (sin "type" se interpreta como stdio)
  { "type": "stdio", "command": "npx", "args": ["-y", "pkg"], "env": { "KEY": "${KEY}" } }
  // HTTP ("streamable-http" es alias); "sse" está obsoleto; "ws" existe
  { "type": "http", "url": "https://…", "headers": { "Authorization": "Bearer ${TOKEN}" } }
  ```
  Campos adicionales **[R]**: `timeout` (ms), `headersHelper`, `alwaysLoad`, `oauth: { clientId, callbackPort, authServerMetadataUrl, scopes }`. El *client secret* de OAuth no se guarda en el fichero.
- Expansión de variables **[V]**: `${VAR}` y `${VAR:-default}` en `command`, `args`, `env`, `url`, `headers`.
- **Desactivar sin borrar**: no existe un flag `enabled` en ámbito `user`. `/mcp` escribe `disabledMcpServers` **por proyecto** en `~/.claude.json` **[R]**. → **Decisión MVP**: "desactivar en Claude Code" = retirar la entrada de `mcpServers`; Agent Hub conserva la definición canónica para reactivarla.
- Restricciones de nombre **[V]** *(Claude Code 2.1.332)*: `claude mcp add` solo acepta `^[A-Za-z0-9_-]+$` (rechaza `.`, espacios, `/`, `:`, `@` con *"Names can only contain letters, numbers, hyphens, and underscores"*). Sin embargo, entradas preexistentes en `.claude.json` con esos caracteres sí son leídas por `claude mcp get`.
- CLI **[V]** (`claude mcp --help`): `add`, `add-json`, `add-from-claude-desktop`, `get`, `list`, `remove`, `login`, `logout`, `reset-project-choices`. Útil para verificación de humo, **no** para escribir (escribimos directamente para poder previsualizar el diff).

### 1.4 Settings
- `~/.claude/settings.json` (usuario), `.claude/settings.json` y `.claude/settings.local.json` (proyecto), gestionado (`managed-settings.json`) **[V]**. JSON estricto (sin comentarios). Las claves array se fusionan entre ficheros.

---

## 2. Codex

### 2.1 Raíz de configuración
- `CODEX_HOME`, por defecto `~/.codex`; "must already exist" si se define **[V]**. Contiene config, auth, logs, sesiones y skills.
- Config de usuario `~/.codex/config.toml`; sistema `/etc/codex/config.toml`; proyecto `.codex/config.toml` (solo en proyectos *trusted*) **[V/R]**.
- Perfiles: ficheros `$CODEX_HOME/<name>.config.toml` (`codex -p <name>` **[V]** en `--help` 0.166.0); desde 0.134 `[profiles.<name>]` ya no se admite **[R]**. Fuera del MVP.
- JSON Schema publicado para `config.toml` **[V]** *(Codex 0.166.0)*: existe `codex-rs/core/config.schema.json` en `openai/codex@rust-v0.166.0` (generado vía `schemars`) y el CLI ofrece `--strict-config` para rechazar claves desconocidas. Aun así validamos en el adaptador para emitir diagnósticos propios.
- Nunca tocar: `auth.json`, `history.jsonl`, `log/`, `sessions/`, `*.sqlite*`, `rules/`, `memories*`.
- La instalación real contiene muchas tablas `[projects."<ruta>"]`, `[plugins."…"]`, `[marketplaces.…]`: el editor TOML debe preservarlas byte a byte.

### 2.2 Skills
- Ubicaciones **[V]** *(Codex 0.166.0, `codex-rs/ext/skills/src/host_roots.rs:124-159`)*: usuario `$HOME/.agents/skills` (y heredada `$CODEX_HOME/skills`); repo `.agents/skills` (ancestros) y `.codex/skills`; admin `/etc/codex/skills`; sistema (`$CODEX_HOME/skills/.system`).
- `$CODEX_HOME/skills` **se sigue leyendo** con ámbito `user` **[V]** *(Codex 0.166.0)* — comprobado incluso cuando `CODEX_HOME` apunta a un directorio distinto de `~/.codex`, y explícito en código fuente (`codex-rs/ext/skills/src/host_roots.rs:134-147`: *"Deprecated user skills location (`$CODEX_HOME/skills`), kept for backward compatibility"*). La instalación real tiene `~/.codex/skills/` con 39 entradas (incluido `.system/`) **y** `~/.agents/skills/` con 58. → **Decisión MVP**: escribir en `~/.agents/skills`; leer también `~/.codex/skills` como ubicación heredada (solo lectura, con aviso).
- ⚠️ `~/.agents/skills` es un directorio **compartido** con otros agentes "universales" (convención de `vercel-labs/skills`). Instalar ahí afecta a cualquier harness que lo lea.
- Symlinks soportados (Codex sigue symlinks de directorio y canonicaliza la ruta resuelta) **[V]** *(Codex 0.166.0; `DirectorySymlinkPolicy::Follow` para ámbitos `User`/`Repo`/`Admin` en `codex-rs/ext/skills/src/loader/host.rs:164-167,194-196`)*.
- Frontmatter: `name` y `description` obligatorios **[R]**. Metadatos opcionales en `agents/openai.yaml` (`interface.display_name`, `short_description`, `icon_small`, `icon_large`, `brand_color`, `default_prompt`, `policy.allow_implicit_invocation`, `dependencies.tools[]`) **[R]**.
- **Desactivar sin borrar** **[V]** *(Codex 0.166.0; `codex-rs/config/src/skills_config.rs:19-29,103-164,197-230`)* — mecanismo elegido para el MVP:
  ```toml
  [[skills.config]]
  path = "/Users/me/.agents/skills/deploy/SKILL.md"   # ruta absoluta al SKILL.md (un directorio NO hace match)
  enabled = false
  # …o bien: name = "deploy"  (afecta a todas las skills con ese nombre). Gana la última entrada que coincida.
  ```
  Verificado offline en 0.166.0 (`codex app-server` `skills/list`, `codex debug prompt-input` y `--strict-config`):
  - `path` **debe apuntar al fichero `SKILL.md`** (apuntar solo al directorio de la skill no desactiva nada).
  - Codex canonicaliza `path` antes de comparar (`path.canonicalize()`): funciona tanto con la ruta del symlink (`~/.agents/skills/<name>/SKILL.md`) como con la ruta real del destino. El adaptador debe canonicalizar al leer `config.toml` para reconocer ambas formas.
  - `name` funciona y desactiva todas las skills con ese nombre. Si una misma entrada define **a la vez** `path` y `name`, Codex la ignora con aviso (`skills_config.rs:221-224`).
  - Precedencia: gana la **última** regla coincidente en orden de aparición, con independencia de si usa `path` o `name`.
  - Hace falta reiniciar Codex (o `forceReload: true` en `app-server`). Preferimos `path` (preciso) frente a `name`.

### 2.3 Servidores MCP
- Tabla `[mcp_servers.<id>]` en `config.toml` **[V]** (confirmado en la instalación real, incluida la subtabla `[mcp_servers.<id>.env]`).
- stdio **[V]** *(Codex 0.166.0; `codex-rs/config/src/mcp_types.rs:393-401,527-537,655-664`)*: `command` (obligatorio), `args`, `env` (mapa), `env_vars` (lista de nombres de variables a reenviar, o `{ name, source = "local"|"remote" }`), `cwd`. Verificado con `codex mcp list --json` y `--strict-config`.
- HTTP *streamable* **[V]** *(Codex 0.166.0; `codex-rs/config/src/mcp_types.rs:402-405,538-547,665-680`)*: `url` (obligatorio), `bearer_token_env_var`, `http_headers`, `env_http_headers` (cabecera → nombre de variable), `http_headers_helper`, `auth`.
- Comunes **[V]** *(Codex 0.166.0; `codex-rs/config/src/mcp_types.rs:231-299,420-451`)*: **`enabled`** (desactivar sin borrar; en `codex mcp list` aparece como `disabled`, en `codex mcp get <id>` como `<id> (disabled)` y en `--json` como `"enabled": false`), `required`, `startup_timeout_sec` (10), `tool_timeout_sec` (60), `enabled_tools`, `disabled_tools`, y claves avanzadas (`default_tools_approval_mode`, `tools.<tool>.*`, OAuth `scopes`, `oauth.*`…).
- Restricciones de nombre **[V]** *(Codex 0.166.0)*: `codex mcp add`/`remove` (`codex-rs/cli/src/mcp_cmd.rs:1144-1155`) y el cliente MCP en tiempo de ejecución (`codex-rs/codex-mcp/src/rmcp_client.rs:342-344,1099-1108`) exigen `^[a-zA-Z0-9_:@/.-]+$` (rechazan espacios y otros caracteres; el CLI cita automáticamente claves con `.` como `[mcp_servers."a.b"]`). Aunque `config.toml` y `codex mcp list` parsean `[mcp_servers."a b"]`, falla al iniciar el servidor. Como intersección segura con Claude Code (`^[A-Za-z0-9_-]+$`), usamos `^[A-Za-z0-9_-]+$` para nombres nuevos y aceptamos cualquier clave existente (citada si hace falta).
- Sin `sse`: Canonfig traduce `sse` a HTTP; nosotros lo marcamos como no soportado en Codex.
- CLI **[V]** (`codex mcp --help`): `list`, `get`, `add`, `remove`, `login`, `logout`. Útil para verificación de humo.

---

## 3. Traducción canónica ↔ nativa (MCP)

| Canónico (`McpServer`) | Claude Code (`~/.claude.json`) | Codex (`config.toml`) |
|---|---|---|
| `transport.type = "stdio"` | `type: "stdio"` | (implícito por `command`) |
| `command`, `args`, `cwd` | `command`, `args`, *(cwd no soportado → diagnóstico)* | `command`, `args`, `cwd` |
| `env[K] = "literal"` | `env.K = "literal"` | `env.K = "literal"` |
| `env[K] = { fromEnv: K }` (mismo nombre) | `env.K = "${K}"` | `env_vars = ["K"]` |
| `env[K] = { fromEnv: OTRO }` | `env.K = "${OTRO}"` | *(no expresable)* → diagnóstico; se ofrece literal o renombrar |
| `transport.type = "http"`, `url` | `type: "http"`, `url` | `url` |
| `headers[H] = "literal"` | `headers.H` | `http_headers.H` |
| `headers[H] = { fromEnv: V }` | `headers.H = "${V}"` | `env_http_headers.H = "V"` |
| `headers.Authorization = Bearer {fromEnv: V}` | `headers.Authorization = "Bearer ${V}"` | `bearer_token_env_var = "V"` |
| activado / desactivado | presente / ausente | `enabled = true/false` |
| campos nativos no modelados | preservados tal cual en la entrada | preservados tal cual en la tabla |

Regla: **los campos nativos que el modelo canónico no conoce se preservan** al editar una entrada existente (merge, no reemplazo), y se muestran como "opciones avanzadas de <harness>".
