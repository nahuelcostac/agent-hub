# Protocolo de orquestación y flujo de trabajo

> Aplica por igual a **subagentes de IA** y a **desarrolladores humanos** (que pueden usar sus propios agentes). La fuente de verdad es GitHub: Issues + Project "Agent Hub".

## 1. Roles

| Rol | Quién | Responsabilidades |
|---|---|---|
| **Orquestador** | Agente arquitecto (este) bajo supervisión del responsable humano | Mantener el plan y el grafo de dependencias, mover issues a *Ready*, asignar trabajo, revisar PRs contra criterios de aceptación, integrar, desbloquear dependientes. No implementa funcionalidades. |
| **Responsable de producto** | Humano (propietario del repo) | Aprueba arquitectura, planificación y cambios de contrato; tiene la última palabra en merges. |
| **Implementador** | Subagente de IA o desarrollador humano | Implementa **una** issue en su rama/worktree, con tests, y abre la PR. |
| **Revisor** | Orquestador (+ humano opcional) | Revisión de la PR; nunca el mismo agente que la implementó. |

## 2. Estados del Project

| Estado | Significado | Quién mueve |
|---|---|---|
| **Backlog** | Definida, con dependencias sin cumplir o no priorizada | Orquestador |
| **Ready** | Todas sus dependencias están en *Done* y nadie la ha reclamado | Orquestador |
| **In Progress** | Reclamada: tiene responsable, rama y worktree | Implementador al reclamar |
| **In Review** | PR abierta y vinculada (`Closes #N`), CI en marcha o verde | Implementador al abrir la PR |
| **Done** | PR integrada en `main`; la issue se cierra sola | Orquestador al integrar |

## 3. Reclamar una issue (exclusión mutua)

Una issue está **libre** sólo si: estado *Ready*, **sin assignee** y **sin** la etiqueta `claimed`.

1. Comprobar que sigue libre (`gh issue view N --json assignees,labels,state`).
2. Reclamarla en este orden:
   - Humano: `gh issue edit N --add-assignee @me`.
   - Subagente: el orquestador añade la etiqueta `claimed` + `agent` (todos los agentes comparten la cuenta del orquestador, así que el assignee no los distingue).
   - En ambos casos, comentario de reclamación:
     ```
     🔒 Claim — responsable: <nombre humano | agent:<id-de-tarea>>
     Rama: <type>/<N>-<slug> · Worktree: ../agent-hub-wt/<N>-<slug>
     ```
3. Mover a *In Progress*.
4. Si tras reclamar aparece otra reclamación anterior, **gana la más antigua**; la otra se retira.
5. Liberar una issue: comentario `🔓 Release — motivo`, quitar assignee/etiquetas, volver a *Ready*. Una reclamación sin actividad durante 48 h (humanos) o sin PR al finalizar la tarea del agente puede ser liberada por el orquestador tras avisar.

## 4. Ramas y worktrees

```bash
# desde el checkout principal, con main actualizado
git fetch origin
git worktree add -b feat/14-claude-skills ../agent-hub-wt/14-claude-skills origin/main
cd ../agent-hub-wt/14-claude-skills && pnpm install
```

- Rama: `<type>/<N>-<slug>` con `type ∈ {feat, fix, chore, test, docs, spike}`.
- Una worktree por issue, **fuera** del checkout principal (`../agent-hub-wt/` para humanos). Cuando el orquestador delega con una herramienta que gestiona worktrees aisladas (p. ej. `delegate_task` de T3 Code), se usa la worktree que crea la herramienta; lo importante es una worktree y una rama por issue.
- Nunca trabajar directamente en `main`. Nunca hacer `push --force` sobre una rama ajena.
- Al integrar: `git worktree remove ../agent-hub-wt/<N>-<slug>` y borrar la rama.

## 5. Ciclo de una issue delegada (checklist del orquestador)

1. **Dependencias**: todas las issues de "Depende de" están cerradas (`gh issue view`), y la issue está libre.
2. **Asignación**: reclamar según §3 dejando registrado el responsable.
3. **Rama + worktree** según §4.
4. **Briefing** al implementador, que incluye: enlace y texto completo de la issue; `AGENTS.md`; secciones relevantes de `ARCHITECTURE.md` e `INTERFACES.md`; lista de ficheros/directorios que **puede** tocar; comandos de test.
5. **Límite de alcance**: el implementador sólo toca los ficheros listados en la issue. Si necesita algo más → §7.
6. **Tests**: debe ejecutar `pnpm -w check` (lint + typecheck + tests) y los tests específicos de la issue, y pegar el resultado en la PR.
7. **PR** vinculada: título `<type>(<scope>): <resumen> (#N)`, cuerpo con `Closes #N`, plantilla completada.
8. **Revisión** contra los criterios de aceptación de la issue, uno por uno (checklist en la PR). Se revisa también: alcance respetado, sin secretos, sin escrituras fuera de sandbox en tests, contratos respetados.
9. **Integración**: sólo con CI verde **y** revisión aprobada; *squash merge*. Los conflictos se resuelven en la rama de la PR (rebase sobre `main`), por el implementador o el orquestador, nunca descartando cambios ajenos.
10. **Cierre**: la issue pasa a *Done*; el orquestador revisa qué issues quedan desbloqueadas y las mueve a *Ready*.

## 6. Cambios de contrato

`INTERFACES.md` y `packages/contracts` son compartidos. Un implementador **no** modifica una interfaz pública fuera de su issue. Si hace falta:
1. Abre una issue `type:contract-change` describiendo el cambio y los módulos afectados.
2. El orquestador la aprueba (o la escala al responsable de producto), la implementa una sola rama y se avisa en las issues en curso afectadas.
3. Cambios **aditivos** (nuevo campo opcional, nuevo código de error) pueden incluirse en la PR si la issue lo permite explícitamente.

## 7. Trabajo descubierto fuera de alcance

El implementador **no amplía** su PR. En su lugar:
- Deja un comentario en su issue con el hallazgo, **o**
- Abre una issue nueva con la plantilla "Tarea" y la etiqueta `needs-triage`, enlazando la original.
El orquestador la clasifica (prioridad, dependencias, Backlog/Ready).

## 8. Paralelismo y reparto

- El orquestador lanza agentes en **olas** (ver [PLAN.md](PLAN.md)); dentro de una ola, las issues no comparten ficheros.
- Se mantiene un máximo de **4 agentes simultáneos** para que la revisión no sea el cuello de botella.
- **Reserva para humanos**: las issues con etiqueta `reserved:human` (incluye las `good first issue`) **no** se delegan a subagentes salvo autorización explícita del responsable de producto o si siguen libres al cerrarse la ola siguiente.
- El orquestador no delega automáticamente el backlog entero: cada ola requiere su aprobación.

## 8b. Balance entre suscripciones de harnesses

Los subagentes se ejecutan con las suscripciones del responsable de producto: **Claude Code**, **Codex** y **Antigravity** (`agy`). Antes de cada ola el orquestador ejecuta:

```bash
node scripts/orchestrator/quota.mjs   # cuota restante (ventana de 5 h y semanal) por harness
```

Reglas de asignación:
1. **Claude queda reservado para orquestar y revisar** (la sesión del orquestador consume Claude). Solo implementa si las otras dos suscripciones están por debajo del 20 % restante.
2. La implementación se reparte entre **Codex** y **Antigravity**, asignando cada issue al harness con **más cuota semanal restante**, ponderando por complejidad (L ≈ 3×M ≈ 6×S).
3. Las issues del **camino crítico** y las de mayor riesgo técnico van al modelo más fiable disponible para código; los spikes de investigación y la documentación, al que más cuota tenga.
4. No se lanza una issue a un harness con < 15 % en la ventana de 5 h: se espera al reinicio o se usa otro.
5. El reparto de cada ola se anota en el panel de la issue de seguimiento (#56), con la cuota medida.

## 9. Panel de control del orquestador

El orquestador mantiene actualizado un comentario fijado en la issue de seguimiento (*tracking issue*, ver PLAN.md) con:

```
Ola actual: N
| Issue | Responsable | Rama / worktree | Estado | PR | Bloqueos |
Bloqueadas: …   PRs pendientes de revisión: …   Conflictos: …   Progreso: X/Y issues MVP
```

## 10. Reglas de seguridad no negociables

- Nunca sobrescribir el trabajo de otro colaborador ni hacer force-push en ramas ajenas.
- Nunca integrar una PR sin revisión ni con CI en rojo.
- Nunca ejecutar código que modifique el HOME real durante el desarrollo: siempre `--home <sandbox>` o `createSandbox()`.
- Nunca incluir secretos reales en fixtures, logs, issues o PRs.
