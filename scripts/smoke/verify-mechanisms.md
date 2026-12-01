# Verificación experimental de mecanismos nativos (Claude Code y Codex)

Procedimiento reproducible y 100 % aislado (HOME sandbox, sin credenciales reales ni tráfico externo) para comprobar las suposiciones de [docs/research/harness-formats.md](../../docs/research/harness-formats.md) antes de implementar o actualizar adaptadores.

> **Última verificación:** 2026-11-30 · `claude` **2.1.332 (Claude Code)** · `codex` **codex-cli 0.166.0** · macOS.

## Prueba de humo automática

Ejecuta estos comandos desde la raíz del repositorio:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm smoke
```

La prueba usa los adaptadores compilados y `ApplyEngine` en un HOME temporal. Comprueba con los binarios reales la instalación, desactivación y reactivación de una skill, y la carga de configuraciones MCP stdio y HTTP. Codex también valida la desactivación de los dos servidores y la carga con `--strict-config`. La prueba requiere acceso a `127.0.0.1` para el stub HTTP local y se ejecuta bajo demanda, fuera de CI.

El informe indica qué binarios se ejecutaron y sus versiones. Omite los que falten en `PATH` y devuelve un código distinto de cero si falla una comprobación. Al terminar compara los `mtime` de los dos ficheros de configuración del HOME real y elimina el sandbox.

## Requisitos y reglas de seguridad

- **Nunca** ejecutar estos comandos sin aislar `HOME`, `CLAUDE_CONFIG_DIR` y `CODEX_HOME`.
- **Nunca** copiar `auth.json`, `.credentials.json`, tokens ni leer entradas reales del llavero del SO.
- Todas las pruebas de Claude Code que requieren invocar `-p` usan una clave ficticia (`ANTHROPIC_API_KEY="sk-ant-dummy-offline-test"`) apuntando a un servidor HTTP local temporal (`127.0.0.1`) que responde HTTP 400 de inmediato, sin llamadas externas.
- Todas las pruebas de Codex usan `codex mcp`, `codex app-server --stdio` (`skills/list`) y `codex debug prompt-input` completamente offline.

### Comprobación previa y posterior de integridad del HOME real

Anota los `mtime` antes de empezar y compáralos al terminar (no imprime contenidos):

```bash
# macOS
stat -f '%m' ~/.claude.json ~/.codex/config.toml
# Linux
# stat -c '%Y' ~/.claude.json ~/.codex/config.toml
```

Comprueba también las versiones exactas instaladas:

```bash
claude --version
codex --version
```

---

## Preparación del sandbox

```bash
SB=$(mktemp -d /tmp/ah-verify.XXXXXX)
mkdir -p "$SB/home/.codex" "$SB/claude" "$SB/work"
echo "Sandbox: $SB"
```

Al terminar todas las pruebas, limpia el sandbox:

```bash
rm -rf "$SB"
```

---

## Checks 1 y 3 — Claude Code: `skillOverrides` y symlinks en `skills/`

Crea una skill directa (`direct-skill`), una skill enlazada por symlink externo (`linked-skill`) y una tercera cuyo nombre de directorio difiere del frontmatter `name`:

```bash
mkdir -p "$SB/claude/skills/direct-skill" "$SB/ext-skills/linked-skill" "$SB/claude/skills/dir-name-only"

cat > "$SB/claude/skills/direct-skill/SKILL.md" << 'EOF'
---
name: direct-skill
description: Unique description for direct-skill test marker ALPHA123.
---
Body of direct-skill.
EOF

cat > "$SB/ext-skills/linked-skill/SKILL.md" << 'EOF'
---
name: linked-skill
description: Unique description for linked-skill test marker BETA456.
---
Body of linked-skill.
EOF
ln -s "$SB/ext-skills/linked-skill" "$SB/claude/skills/linked-skill"

cat > "$SB/claude/skills/dir-name-only/SKILL.md" << 'EOF'
---
name: frontmatter-name
description: Skill whose dir name differs from frontmatter name.
---
Body.
EOF
```

Ejecuta el comprobador offline (arranca un stub HTTP 400 en `127.0.0.1` y valida tanto el evento `system:init` de `--output-format=stream-json --verbose` como el payload enviado a `/v1/messages`):

```bash
python3 - "$SB" << 'PY'
import http.server, json, os, subprocess, sys, threading

sb = sys.argv[1]
captured = []

class Handler(http.server.BaseHTTPRequestHandler):
    def _handle(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8", errors="replace") if length else ""
        captured.append(body)
        resp = b'{"type":"error","error":{"type":"invalid_request_error","message":"offline stub"}}'
        self.send_response(400)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(resp)))
        self.end_headers()
        self.wfile.write(resp)
    do_POST = do_GET = _handle
    def log_message(self, *args): pass

srv = http.server.HTTPServer(("127.0.0.1", 0), Handler)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

def run_case(label, settings_obj):
    captured.clear()
    settings_path = os.path.join(sb, "claude", "settings.json")
    if settings_obj is None:
        if os.path.exists(settings_path):
            os.remove(settings_path)
    else:
        with open(settings_path, "w") as f:
            json.dump(settings_obj, f, indent=2)

    env = os.environ.copy()
    env["HOME"] = os.path.join(sb, "home")
    env["CLAUDE_CONFIG_DIR"] = os.path.join(sb, "claude")
    env["ANTHROPIC_API_KEY"] = "sk-ant-dummy-offline-test"
    env["ANTHROPIC_BASE_URL"] = f"http://127.0.0.1:{port}"
    env["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"] = "1"

    proc = subprocess.run(
        [
            "claude", "-p", "ping",
            "--output-format=stream-json", "--verbose",
            "--no-session-persistence",
            "--setting-sources", "user",
        ],
        cwd=os.path.join(sb, "work"),
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=15,
    )
    init_ev = next(
        (json.loads(l) for l in proc.stdout.splitlines()
         if l.startswith("{") and json.loads(l).get("subtype") == "init"),
        {},
    )
    skills = set(init_ev.get("skills", []))
    slash = set(init_ev.get("slash_commands", []))
    body = "\n".join(captured)
    print(f"=== {label} ===")
    print("  apiKeySource:", init_ev.get("apiKeySource"))
    for s in ("direct-skill", "linked-skill", "dir-name-only", "frontmatter-name"):
        print(f"  {s}: init.skills={s in skills}, slash={s in slash}, in_prompt={s in body}")
    print(f"  ALPHA123 in_prompt={'ALPHA123' in body}, BETA456 in_prompt={'BETA456' in body}")

run_case("Baseline (sin settings.json)", None)
run_case("skillOverrides: direct-skill=off", {"skillOverrides": {"direct-skill": "off"}})
run_case("skillOverrides: direct-skill=off, linked-skill=off", {"skillOverrides": {"direct-skill": "off", "linked-skill": "off"}})
run_case("skillOverrides: name-only + user-invocable-only", {"skillOverrides": {"direct-skill": "name-only", "linked-skill": "user-invocable-only"}})
run_case("skillOverrides: dir-name-only=off vs frontmatter-name", {"skillOverrides": {"dir-name-only": "off"}})
srv.shutdown()
PY
```

**Resultado esperado:**
- Baseline: `direct-skill`, `linked-skill` (symlink externo) y `dir-name-only` aparecen en `init.skills`, `slash_commands` y en el payload del prompt (`ALPHA123` y `BETA456` presentes). `frontmatter-name` es `False` (identificador = nombre de directorio).
- `off`: desaparece de `init.skills`, `slash_commands` y del payload del prompt (tanto directa como symlink).
- `name-only`: sigue en `init.skills` y su nombre en el prompt, pero `ALPHA123` desaparece del prompt.
- `user-invocable-only`: sigue en `init.skills`/`slash_commands`, pero ni `linked-skill` ni `BETA456` aparecen en el prompt.

---

## Check 2 — Claude Code: ruta de MCP de ámbito `user` con `CLAUDE_CONFIG_DIR`

```bash
mkdir -p "$SB/c2-home" "$SB/c2-claude"

# 1) Añadir MCP con CLAUDE_CONFIG_DIR definido
HOME="$SB/c2-home" CLAUDE_CONFIG_DIR="$SB/c2-claude" \
  claude mcp add --scope user demo-stdio -- /bin/echo hello

# Comprobar qué fichero cambió
ls -la "$SB/c2-claude/.claude.json"
ls -la "$SB/c2-home/.claude.json" 2>&1 || true

# 2) Confirmar que CLAUDE_CONFIG_DIR ignora $HOME/.claude.json
cat > "$SB/c2-home/.claude.json" << 'EOF'
{
  "mcpServers": {
    "only-in-home": { "type": "stdio", "command": "/bin/echo", "args": ["from-home"] }
  }
}
EOF

# Con CLAUDE_CONFIG_DIR: debe fallar (no ve only-in-home)
HOME="$SB/c2-home" CLAUDE_CONFIG_DIR="$SB/c2-claude" claude mcp get only-in-home || true
# Sin CLAUDE_CONFIG_DIR: debe encontrar only-in-home en User config
HOME="$SB/c2-home" claude mcp get only-in-home || true
```

**Resultado esperado:**
- Con `CLAUDE_CONFIG_DIR`: `claude mcp add --scope user` escribe en `$CLAUDE_CONFIG_DIR/.claude.json` (permisos `0600`) e ignora `$HOME/.claude.json`.
- Sin `CLAUDE_CONFIG_DIR`: lee y escribe `$HOME/.claude.json`.

---

## Checks 4 y 5 — Codex: `[[skills.config]]`, `$CODEX_HOME/skills` y symlinks en `~/.agents/skills`

Prepara las tres skills (directa en `~/.agents/skills`, symlink externo en `~/.agents/skills` y heredada en `$CODEX_HOME/skills`):

```bash
mkdir -p "$SB/c4-home/.agents/skills/direct-skill" \
         "$SB/c4-ext/linked-skill" \
         "$SB/c4-codex/skills/legacy-skill"

cat > "$SB/c4-home/.agents/skills/direct-skill/SKILL.md" << 'EOF'
---
name: direct-skill
description: Direct skill in ~/.agents/skills.
---
Body.
EOF

cat > "$SB/c4-ext/linked-skill/SKILL.md" << 'EOF'
---
name: linked-skill
description: Symlinked skill in ~/.agents/skills.
---
Body.
EOF
ln -s "$SB/c4-ext/linked-skill" "$SB/c4-home/.agents/skills/linked-skill"

cat > "$SB/c4-codex/skills/legacy-skill/SKILL.md" << 'EOF'
---
name: legacy-skill
description: Legacy skill in $CODEX_HOME/skills.
---
Body.
EOF
```

Función auxiliar para consultar `codex app-server --stdio` (`skills/list`), `codex debug prompt-input` y `--strict-config`:

```bash
check_codex_skills() {
  local label="$1"
  echo "=== $label ==="
  HOME="$SB/c4-home" CODEX_HOME="$SB/c4-codex" \
    codex app-server --strict-config --print-startup-config >/dev/null && echo "  strict-config: OK"
  python3 - "$SB" << 'PY'
import json, os, subprocess, sys
sb = sys.argv[1]
env = os.environ.copy()
env["HOME"] = f"{sb}/c4-home"
env["CODEX_HOME"] = f"{sb}/c4-codex"
p = subprocess.Popen(
    ["codex", "app-server", "--stdio"],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    text=True, env=env, cwd=f"{sb}/work",
)
for m in [
    {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": {"name": "smoke", "version": "0.1"}}},
    {"jsonrpc": "2.0", "method": "initialized"},
    {"jsonrpc": "2.0", "id": 2, "method": "skills/list", "params": {"cwds": [f"{sb}/work"], "forceReload": True}},
]:
    p.stdin.write(json.dumps(m) + "\n")
p.stdin.flush()
for _ in range(20):
    line = p.stdout.readline()
    if not line: break
    obj = json.loads(line)
    if obj.get("id") == 2:
        for s in obj["result"]["data"][0]["skills"]:
            if s["scope"] == "user":
                print(f"  {s['name']}: enabled={s['enabled']} path={s['path']}")
        break
p.terminate(); p.wait(timeout=5)
PY
  local prompt_json
  prompt_json=$(HOME="$SB/c4-home" CODEX_HOME="$SB/c4-codex" codex debug prompt-input)
  for s in direct-skill linked-skill legacy-skill; do
    printf '%s' "$prompt_json" | grep -q "$s" && echo "  prompt-input $s: YES" || echo "  prompt-input $s: NO"
  done
}

# Baseline (Check 5: directa + symlink + $CODEX_HOME/skills)
rm -f "$SB/c4-codex/config.toml"
check_codex_skills "Baseline (Check 5)"

# Check 4a: path a SKILL.md directo
cat > "$SB/c4-codex/config.toml" << EOF
[[skills.config]]
path = "$SB/c4-home/.agents/skills/direct-skill/SKILL.md"
enabled = false
EOF
check_codex_skills "path = direct-skill/SKILL.md"

# Check 4b: path a SKILL.md vía symlink
cat > "$SB/c4-codex/config.toml" << EOF
[[skills.config]]
path = "$SB/c4-home/.agents/skills/linked-skill/SKILL.md"
enabled = false
EOF
check_codex_skills "path = symlink linked-skill/SKILL.md"

# Check 4c: selector por name
cat > "$SB/c4-codex/config.toml" << 'EOF'
[[skills.config]]
name = "direct-skill"
enabled = false
EOF
check_codex_skills "name = direct-skill"

# Check 4d: precedencia (última regla gana)
cat > "$SB/c4-codex/config.toml" << EOF
[[skills.config]]
path = "$SB/c4-home/.agents/skills/direct-skill/SKILL.md"
enabled = false

[[skills.config]]
name = "direct-skill"
enabled = true
EOF
check_codex_skills "precedencia: path=false luego name=true"

# Check 4e: path al directorio (sin /SKILL.md) NO hace match
cat > "$SB/c4-codex/config.toml" << EOF
[[skills.config]]
path = "$SB/c4-home/.agents/skills/direct-skill"
enabled = false
EOF
check_codex_skills "path = directorio (sin SKILL.md)"
```

**Resultado esperado:**
- Baseline: `direct-skill`, `linked-skill` (con ruta resuelta `realpath`) y `legacy-skill` (`$CODEX_HOME/skills`) aparecen con `scope: "user"`, `enabled=True` y en `prompt-input`.
- 4a, 4b y 4c: la skill seleccionada pasa a `enabled=False` y desaparece de `prompt-input`.
- 4d: gana la última regla (`direct-skill` vuelve a `enabled=True`).
- 4e: `direct-skill` permanece `enabled=True` (`path` debe incluir `/SKILL.md`).

---

## Check 6 — Codex: `[mcp_servers.<id>]` `enabled = false` y `env_vars`

```bash
mkdir -p "$SB/c6-codex"
cat > "$SB/c6-codex/config.toml" << 'EOF'
[mcp_servers.active_srv]
command = "/bin/echo"
args = ["active"]
env_vars = ["MY_TEST_VAR"]

[mcp_servers.disabled_srv]
command = "/bin/echo"
args = ["disabled"]
enabled = false
env_vars = ["OTHER_VAR"]

[mcp_servers.http_srv]
url = "https://example.com/mcp"
bearer_token_env_var = "MY_TOKEN"
enabled = false
EOF

HOME="$SB/home" CODEX_HOME="$SB/c6-codex" codex mcp list
HOME="$SB/home" CODEX_HOME="$SB/c6-codex" codex mcp list --json
HOME="$SB/home" CODEX_HOME="$SB/c6-codex" codex mcp get disabled_srv
HOME="$SB/home" CODEX_HOME="$SB/c6-codex" codex mcp get disabled_srv --json
HOME="$SB/home" CODEX_HOME="$SB/c6-codex" codex app-server --strict-config --print-startup-config
```

**Resultado esperado:**
- `codex mcp list` muestra `Status: enabled` / `disabled` y `MY_TEST_VAR=*****` / `OTHER_VAR=*****`.
- `codex mcp list --json` incluye `"enabled": false` y `"env_vars": ["..."]`.
- `codex mcp get disabled_srv` imprime `disabled_srv (disabled)`; con `--json` imprime la definición completa con `"enabled": false`.
- `--strict-config` valida sin errores.

---

## Check 7 — Restricciones reales de nombres de servidor MCP

```bash
mkdir -p "$SB/c7-codex" "$SB/c7-claude"

echo "--- Codex mcp add ---"
for name in "valid-name" "valid_name" "ValidUpper" "123start" "a.b" "a b" "a/b" "a:b" "a@b"; do
  out=$(HOME="$SB/home" CODEX_HOME="$SB/c7-codex" codex mcp add "$name" -- /bin/echo hi 2>&1)
  echo "codex [$name] rc=$? -> $out"
done
cat "$SB/c7-codex/config.toml"

echo "--- Claude mcp add ---"
for name in "valid-name" "valid_name" "ValidUpper" "123start" "a.b" "a b" "a/b" "a:b" "a@b"; do
  out=$(HOME="$SB/home" CLAUDE_CONFIG_DIR="$SB/c7-claude" claude mcp add --scope user "$name" -- /bin/echo hi 2>&1)
  echo "claude [$name] rc=$? -> $out"
done
```

**Resultado esperado:**
- **Codex (`codex mcp add`)**: acepta `^[a-zA-Z0-9_:@/.-]+$` (incluidos `.`, `/`, `:`, `@`; cita claves como `[mcp_servers."a.b"]`); rechaza `"a b"` con `invalid server name 'a b' (use letters, numbers, '-', '_', ':', '@', '/', '.')`. El mismo regex se exige al iniciar servidores en `codex-rs/codex-mcp/src/rmcp_client.rs`.
- **Claude Code (`claude mcp add`)**: solo acepta `^[A-Za-z0-9_-]+$` (rechaza `.`, espacios, `/`, `:`, `@`).
- **Intersección segura para nombres nuevos en Agent Hub**: `^[A-Za-z0-9_-]+$`.

---

## Limpieza y verificación final

```bash
rm -rf "$SB"
stat -f '%m' ~/.claude.json ~/.codex/config.toml
```

Los `mtime` deben coincidir exactamente con los registrados al inicio.
