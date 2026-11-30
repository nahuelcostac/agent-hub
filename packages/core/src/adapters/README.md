# Cómo añadir un adaptador

1. Crea `packages/adapter-<id>` e implementa `HarnessAdapter`. Declara las capacidades reales del harness. Usa el `Environment` recibido para detectar el binario y resolver las rutas. Incluye todas las raíces de escritura en `writableRoots` y las rutas protegidas en `neverTouch`.
2. Usa `ctx.paths` y `ctx.fs` para listar y planificar. Usa `editJson` o `editToml` para conservar el formato y las claves nativas. Devuelve diagnósticos para conflictos esperables. Solo `ApplyEngine` aplica los cambios a disco.
3. Ejecuta `runAdapterContractSuite(makeAdapter, { emptyHome, populatedHome })` desde `@agent-hub/core/testing`. Usa fixtures de `@agent-hub/testkit` con una skill activa y editable si el harness permite alternar su estado. Consulta `createFakeHarnessAdapter` como ejemplo de planificación.
4. Registra el adaptador en `apps/server/src/adapters.ts` y documenta sus formatos en `docs/research/harness-formats.md`.

El servicio crea el contexto con `createAdapterContext`. Si comparte un overlay, debe crearlo con un `PathGuard` que cubra las rutas de la operación completa. Cada contexto comprueba las rutas que recibe con las reglas de su adaptador.
