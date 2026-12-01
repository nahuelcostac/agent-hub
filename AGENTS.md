# AGENTS.md — Instrucciones para agentes y colaboradores

Agent Hub es una app local (Node + React) que gestiona skills y servidores MCP de varios harnesses de IA (MVP: Claude Code y Codex) desde una interfaz visual.

**Lee antes de empezar:** [docs/PRD.md](docs/PRD.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/INTERFACES.md](docs/INTERFACES.md) (normativo) · [docs/ORCHESTRATION.md](docs/ORCHESTRATION.md) (flujo de trabajo) · [docs/research/harness-formats.md](docs/research/harness-formats.md).

## Flujo de trabajo (resumen)

1. Trabaja **solo** en una issue de GitHub en estado *Ready*, libre y reclamada por ti (ver ORCHESTRATION §3).
2. Rama `<type>/<N>-<slug>` en una worktree propia en `../agent-hub-wt/<N>-<slug>`. Nunca en `main`.
3. Toca **solo** los ficheros/directorios que lista la issue en "Interfaces y archivos relevantes". ¿Necesitas más? Comenta en la issue o abre una nueva (`needs-triage`); no amplíes el alcance.
4. Antes de abrir la PR: `pnpm check` en verde y los tests que pida la issue.
5. PR con `Closes #N`, plantilla completa y el checklist de criterios de aceptación.

## Stack y comandos

- Node.js ≥ 22, pnpm 10 (workspaces), TypeScript estricto, ESM.
- `pnpm install` · `pnpm check` (lint + typecheck + test) · `pnpm test` · `pnpm lint` · `pnpm typecheck` · `pnpm dev` (server + web con HOME sandbox) · `pnpm -F <paquete> test`.
- Lint/format: Biome. Tests: Vitest (+ Testing Library y MSW en `apps/web`, Playwright en `e2e/`).

## Mapa del repositorio

| Ruta | Contenido |
|---|---|
| `packages/contracts` | Tipos y esquemas zod del dominio y del API; cliente HTTP tipado. Apto para navegador. |
| `packages/config-io` | Edición JSON/TOML preservando formato, escritura atómica. |
| `packages/core` | Entorno, `PathGuard`, `PlanningFs`, `ApplyEngine`, almacén de planes, backups, registro, fuentes de skills, servicios, suite de contrato de adaptadores. |
| `packages/adapter-claude-code`, `packages/adapter-codex` | Adaptadores por harness (planificadores puros). |
| `packages/testkit` | Sandbox de HOME y fixtures. |
| `apps/server` | API Hono + ejecutable `agent-hub`. |
| `apps/web` | SPA React. |
| `docs/` | PRD, arquitectura, interfaces, protocolo, plan, investigación, ADRs. |

Dependencias permitidas: `contracts ← config-io ← core ← adapter-* ← server`; `web → contracts` únicamente. Sin ciclos.

## Reglas de código

- **Nunca** leas `os.homedir()` ni `process.env` fuera de `packages/core/src/environment/`. Recibe un `Environment`.
- **Nunca** escribas en disco desde un adaptador o servicio: planifica sobre `PlanningFs`; sólo `ApplyEngine` escribe.
- **Nunca** reserialices un fichero de configuración entero: usa `editJson`/`editToml` de `config-io`. Preserva claves desconocidas, orden, indentación y comentarios.
- **Nunca** toques ficheros `neverTouch` (credenciales, historiales, sesiones, `~/.claude/skills/synced/`).
- Errores esperables → `Diagnostic` o `AgentHubError` con `code` de `ErrorCode`.
- Secretos: nunca en logs, DTOs, diffs, fixtures ni mensajes de commit. Usa las utilidades de redacción del core.
- Interfaces públicas: las de `docs/INTERFACES.md`. Cambiarlas requiere issue `type:contract-change`.
- Identificadores, comentarios de código y **textos de la interfaz en inglés** (idioma por defecto de la UI; cadenas siempre externalizadas). Documentación de proyecto en español.
- Sin dependencias nuevas sin justificarlas en la PR. Añádelas solo al `package.json` de tu paquete.
- Si importas otro paquete del workspace (también en tests), declara la dependencia en `package.json` **y** la referencia en el `tsconfig.json` de tu paquete; verifica `pnpm check` en una worktree limpia (sin `dist/` previos).

## Tests

- Ningún test toca el HOME real: usa `createSandbox()` de `@agent-hub/testkit` o `createMemoryPlanningFs()`.
- Todo adaptador pasa `runAdapterContractSuite`.
- Cambios en traducción de configuraciones → tests *golden* con fixtures realistas, incluidos casos con comentarios y claves desconocidas.
- UI: tests de componentes con Testing Library + MSW (handlers en `apps/web/src/mocks/`).

## Ficheros compartidos (riesgo de conflicto)

- `pnpm-lock.yaml`: no lo edites a mano; si hay conflicto, haz rebase sobre `main` y ejecuta `pnpm install`. **Si añades o cambias dependencias, incluye `pnpm-lock.yaml` en tu PR y verifica que `pnpm install --frozen-lockfile` funciona.**
- `packages/core/src/index.ts` ya reexporta todos los módulos (`export * from "./<módulo>/index.js"`): **no lo edites**; exporta desde el `index.ts` de tu módulo.
- **UI (`apps/web`)**: cada pantalla vive en `src/features/<feature>/` y pone sus textos en su propio `messages.ts` (claves con el prefijo de la feature), que `src/i18n/en.ts` ya incorpora. Las rutas de las pantallas del MVP ya están registradas en `src/routes.tsx` con páginas provisionales: sustitúyelas en tu carpeta, no edites `en.ts` ni `routes.tsx` salvo para algo nuevo.
- Otros barrels (`src/index.ts`) y puntos de registro (`apps/server/src/adapters.ts`, `apps/server/src/routes/index.ts`, `apps/web/src/routes.tsx`): solo **añadir** líneas, nunca reordenar ni reformatear.
- `docs/INTERFACES.md` y `packages/contracts`: ver regla de contratos.

## Git y PRs

- Commits convencionales: `feat(core): …`, `fix(adapter-codex): …`, `test(…)`, `docs(…)`, `chore(…)`.
- Título de PR: `<type>(<scope>): <resumen> (#N)`. Cuerpo: `Closes #N`.
- Squash merge tras CI verde y revisión aprobada. Nunca force-push en ramas ajenas. Nunca merge propio sin revisión.

## Probar con harnesses reales

Solo en sandbox: `pnpm dev` (usa `.sandbox/` como HOME) o `node apps/server/dist/cli.js --home /tmp/ah-sandbox`. Para verificar que un harness acepta la salida: `CLAUDE_CONFIG_DIR=<sandbox>/.claude claude mcp list`, `CODEX_HOME=<sandbox>/.codex codex mcp list` (ver `scripts/smoke/`).
