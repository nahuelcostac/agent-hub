# Agent Hub

[![CI](https://github.com/nahuelcostac/agent-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/nahuelcostac/agent-hub/actions/workflows/ci.yml)

Panel de control local y visual para gestionar **skills** y **servidores MCP** de tus herramientas de programación con IA (**Claude Code** y **Codex** en el MVP; más herramientas en el futuro) sin editar ficheros JSON o TOML a mano.

> **MVP (0.x):** funcional en macOS y Linux para el ámbito de usuario de Claude Code y Codex. La interfaz está en inglés.

![Panel principal de Agent Hub](docs/images/dashboard.png)

## Qué hace Agent Hub

- **Panel unificado:** detecta qué harnesses tienes instalados, su versión, dónde guardan su configuración y cuántas skills y servidores MCP tiene cada uno.
- **Gestión de skills:** explora todas tus skills (gestionadas y externas), instala nuevas desde GitHub o una carpeta local (modo copia o enlace simbólico) y actívalas o desactívalas por herramienta usando sus mecanismos nativos.
- **Gestión de servidores MCP:** lista, importa, crea, edita y activa/desactiva servidores `stdio` y `http` en ambos harnesses desde un único formulario, con manejo seguro de secretos.
- **Revisión antes de escribir:** cada acción genera un plan con el diff exacto de cada fichero afectado (con secretos enmascarados). Nada se modifica hasta que pulsas **`Apply`**.
- **Copias de seguridad automáticas:** antes de aplicar cualquier cambio se guarda un snapshot en local que puedes inspeccionar y restaurar con un clic.
- **Edición respetuosa:** preserva comentarios TOML, claves desconocidas, orden e indentación, y nunca toca credenciales, sesiones ni historiales.

## Requisitos

- **Node.js ≥ 22** (macOS o Linux).
- **Git** (opcional; necesario para instalar skills desde repositorios de GitHub).

## Instalación y primer uso

### A partir de la versión `0.1.0` (npx)

Una vez publicada la versión `0.1.0` en npm (seguimiento en [#44](https://github.com/nahuelcostac/agent-hub/issues/44)), podrás arrancar Agent Hub directamente sin instalar nada globalmente:

```bash
npx harness-panel
```

Para probarlo sin tocar tu configuración real, arranca en **modo sandbox** apuntando a una carpeta temporal:

```bash
npx harness-panel --home /tmp/agent-hub-sandbox
```

### Desde el código fuente (ahora mismo)

Requiere `pnpm` 10 (`corepack enable` o `npm i -g pnpm@10`):

```bash
git clone https://github.com/nahuelcostac/agent-hub.git
cd agent-hub
pnpm install
pnpm build
pnpm start
```

Para arrancarlo en modo sandbox sobre una carpeta temporal (sin tocar tu `HOME` real):

```bash
pnpm start -- --home /tmp/agent-hub-sandbox
```

Al arrancar, Agent Hub:
1. Inicia un servidor HTTP local exclusivamente en `http://127.0.0.1:4519` (o el siguiente puerto libre) protegido con un token aleatorio de sesión.
2. Imprime la URL en la terminal y abre el navegador automáticamente (usa `--no-open` para desactivarlo).
3. Muestra en la cabecera el indicador **`Sandbox mode`** (**`On`** si usaste `--home`, **`Off`** si opera sobre tu `HOME` real).

## Documentación para usuarios

- **[Guía de usuario](docs/user-guide.md):** primer arranque, modo sandbox, dashboard, instalación y gestión de skills, servidores MCP, revisión de cambios, backups y solución de problemas.
- **[Seguridad y FAQ](docs/security.md):** qué ficheros puede modificar Agent Hub y cuáles nunca toca, cómo protege tus secretos, modelo del servidor local, backups/rollback y preguntas frecuentes.

## Desarrollo

Si quieres contribuir o trabajar sobre el código fuente:

```bash
pnpm install
pnpm dev            # servidor + SPA en vivo contra un HOME sandbox (.sandbox/)
pnpm check          # lint (Biome + check-env-access), typecheck y tests
```

- Producto (PRD): [docs/PRD.md](docs/PRD.md)
- Arquitectura: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Interfaces (contratos normativos): [docs/INTERFACES.md](docs/INTERFACES.md)
- Plan y grafo de dependencias: [docs/PLAN.md](docs/PLAN.md)
- Formatos nativos de harnesses: [docs/research/harness-formats.md](docs/research/harness-formats.md)
- Cómo colaborar: [CONTRIBUTING.md](CONTRIBUTING.md) · [AGENTS.md](AGENTS.md) · [docs/ORCHESTRATION.md](docs/ORCHESTRATION.md)
- Regenerar capturas de documentación (en sandbox): [docs/images/capture.mjs](docs/images/capture.mjs)

## Licencia

[MIT](LICENSE)
