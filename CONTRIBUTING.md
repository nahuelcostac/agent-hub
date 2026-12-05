# Contribuir a Agent Hub

¡Bienvenido! Este proyecto lo construyen juntos desarrolladores humanos y agentes de IA, con el mismo flujo de trabajo.

1. Lee [AGENTS.md](AGENTS.md) (reglas comunes) y [docs/ORCHESTRATION.md](docs/ORCHESTRATION.md) (flujo completo).
2. Busca una issue en la columna **Ready** del Project. Las marcadas `good first issue` y `reserved:human` están pensadas para personas.
   ```bash
   gh issue list --label "status:ready" --search "no:assignee -label:claimed"
   ```
3. Asígnatela (`gh issue edit N --add-assignee @me`) y deja el comentario de reclamación.
4. Crea tu worktree: `git worktree add -b feat/N-slug ../agent-hub-wt/N-slug origin/main`.
5. Implementa sólo el alcance de la issue (puedes usar tu propio agente de programación: pásale la issue y `AGENTS.md`).
6. `pnpm check` en verde → abre la PR con `Closes #N` y la plantilla completa.

¿Dudas o trabajo fuera de alcance? Comenta en la issue o abre una nueva con la etiqueta `needs-triage`.

## Publicar una versión

1. Actualiza la versión en `scripts/release/package.json` y añade su sección a [CHANGELOG.md](CHANGELOG.md). Integra los cambios en `main` tras la revisión y las pruebas de CI.
2. El responsable de producto añade un token de npm con permiso de publicación como secreto del repositorio `NPM_TOKEN` en **Settings → Secrets and variables → Actions**.
3. En **Actions → Release → Run workflow**, selecciona `main` e introduce la versión del manifiesto. El flujo comprueba e instala el tarball en un entorno limpio, lo publica en npm con procedencia y crea el tag y la release en GitHub con las notas del registro de cambios.
