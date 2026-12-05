# Agent Hub — Especificación de interfaces compartidas

> Estado: **aprobado** · 2026-11-30
> Este documento es **normativo**: las issues de implementación lo citan. Cambiar una interfaz aquí requiere una issue propia (`type:contract-change`) y aviso a los propietarios de los módulos afectados (ver [ORCHESTRATION.md](ORCHESTRATION.md#6-cambios-de-contrato)).
> El código es TypeScript ilustrativo; la fuente de verdad ejecutable serán los esquemas zod de `packages/contracts` (issue de modelo de dominio), que deben reflejar esto 1:1.

## 0. Convenciones

- Identificadores de código en inglés; documentación en español.
- Todas las rutas que cruzan interfaces son **absolutas** y normalizadas (`path.resolve`).
- Las fechas son ISO-8601 (`string`) en DTOs.
- Los errores esperables se devuelven como `Diagnostic` o `AgentHubError` (con `code`), nunca como `throw new Error("texto")` sin código.
- Nada fuera de `core/environment` lee `os.homedir()` ni `process.env`.

## 1. `@agent-hub/contracts` — modelo de dominio (apto para navegador)

```ts
// ---------- comunes ----------
export type HarnessId = 'claude-code' | 'codex' | (string & {}); // abierto a extensiones

export type Severity = 'info' | 'warning' | 'error';
export interface Diagnostic {
  code: string;                 // p. ej. 'SKILL_NAME_INVALID', 'MCP_FIELD_UNSUPPORTED'
  severity: Severity;
  message: string;              // legible por el usuario
  harnessId?: HarnessId;
  path?: string;                // fichero relacionado
  field?: string;               // campo relacionado (p. ej. 'transport.cwd')
}

export type ErrorCode =
  | 'NOT_FOUND' | 'VALIDATION' | 'CONFLICT' | 'PLAN_STALE' | 'PLAN_EXPIRED'
  | 'PATH_FORBIDDEN' | 'HARNESS_NOT_INSTALLED' | 'SOURCE_FETCH_FAILED'
  | 'UNAUTHORIZED' | 'INTERNAL';
export interface ApiError { error: { code: ErrorCode; message: string; details?: unknown; diagnostics?: Diagnostic[] } }

// ---------- harnesses ----------
export interface HarnessInfo {
  id: HarnessId;
  displayName: string;                // 'Claude Code', 'Codex'
  installed: boolean;                 // binario encontrado o raíz de config existente
  version?: string;                   // salida de --version, si se pudo obtener
  binaryPath?: string;
  configRoot: string;                 // ~/.claude, ~/.codex (respetando CLAUDE_CONFIG_DIR / CODEX_HOME)
  files: Record<string, string>;      // rutas relevantes por clave: { settings, mcp, skillsDir, … }
  capabilities: HarnessCapabilities;
  docsUrl: string;
  diagnostics: Diagnostic[];
}
export interface HarnessCapabilities {
  skills: { install: boolean; toggle: boolean };
  mcp: {
    transports: Array<'stdio' | 'http' | 'sse'>;
    disableInPlace: boolean;          // codex: true (enabled=false); claude-code: false (se retira la entrada)
  };
}

// ---------- skills ----------
export interface SkillManifest {
  name: string;
  description: string;
  frontmatter: Record<string, unknown>;   // frontmatter completo tal cual
}

export type SkillSource =
  | { kind: 'local'; path: string; mode: 'link' | 'copy' }
  | { kind: 'github'; repo: string; ref?: string; subpath?: string; commit?: string; treeSha?: string; url: string }
  | { kind: 'skills-cli'; lockEntry: Record<string, unknown> }   // procedencia leída del lock de vercel-labs/skills
  | { kind: 'unknown' };

/** Skill gestionada por Agent Hub (persistida en registry.json). */
export interface ManagedSkill {
  name: string;                     // = nombre de directorio; ^[a-z0-9][a-z0-9._-]{0,63}$
  manifest: SkillManifest;
  source: SkillSource;
  storePath: string;                // ~/.agent-hub/skills/<name> o la ruta local en modo 'link'
  contentHash: string;              // sha256 del árbol de la skill
  installedAt: string;
  updatedAt: string;
}

export type HarnessSkillState = 'absent' | 'enabled' | 'disabled';

/** Lo que un adaptador observa en disco. */
export interface SkillPresence {
  harnessId: HarnessId;
  name: string;
  dir: string;                      // ~/.claude/skills/foo
  realDir: string;                  // destino resuelto si es symlink
  isSymlink: boolean;
  state: Exclude<HarnessSkillState, 'absent'>;
  readOnly: boolean;                // p. ej. ~/.codex/skills heredado, skills de sistema
  manifest?: SkillManifest;         // undefined si SKILL.md no se pudo leer
  diagnostics: Diagnostic[];
}

/** Entrada del catálogo unificado (lo que ve la UI). */
export interface CatalogSkill {
  name: string;
  description: string;
  managed: boolean;                 // existe en registry.json
  source: SkillSource;
  harnesses: Record<HarnessId, { state: HarnessSkillState; dir?: string; readOnly?: boolean }>;
  updateAvailable?: boolean;
  conflicts: Diagnostic[];          // p. ej. mismo nombre con contenidos distintos en dos harnesses
}

/** Skill descubierta en una fuente antes de instalar. */
export interface DiscoveredSkill {
  name: string;
  relPath: string;                  // ruta dentro de la fuente
  manifest?: SkillManifest;
  files: string[];                  // rutas relativas, para previsualizar
  diagnostics: Diagnostic[];        // inválida si hay algún 'error'
}

// ---------- MCP ----------
export type SecretValue = string | { fromEnv: string };   // literal o referencia a variable de entorno

export type McpTransport =
  | { type: 'stdio'; command: string; args: string[]; env: Record<string, SecretValue>; cwd?: string }
  | { type: 'http'; url: string; headers: Record<string, SecretValue>; bearerTokenEnvVar?: string };

export interface McpServer {
  name: string;                     // nuevos: ^[A-Za-z0-9_-]{1,64}$
  description?: string;
  transport: McpTransport;
}

/** Servidor gestionado (registry.json). */
export interface ManagedMcpServer extends McpServer {
  targets: Record<HarnessId, { enabled: boolean }>;   // ausencia de clave = no asignado a ese harness
  createdAt: string;
  updatedAt: string;
}

/** Lo que un adaptador observa en disco. */
export interface McpPresence {
  harnessId: HarnessId;
  name: string;
  enabled: boolean;
  server: McpServer;                // traducido a canónico (best-effort)
  nativeExtras: Record<string, unknown>;  // campos nativos no modelados (se preservan)
  file: string;
  diagnostics: Diagnostic[];
}

/** Entrada del listado unificado de MCP. */
export interface CatalogMcpServer {
  name: string;
  managed: boolean;
  server: McpServer;                // REDACTADO en DTOs (ver §4)
  harnesses: Record<HarnessId, { state: 'absent' | 'enabled' | 'disabled' }>;
  conflicts: Diagnostic[];          // misma clave con definiciones distintas
}

// ---------- planes de cambio ----------
export type FileChangeKind = 'create' | 'modify' | 'delete' | 'symlink' | 'unlink' | 'mkdir' | 'copy-dir' | 'remove-dir';

export interface FileChange {
  path: string;
  kind: FileChangeKind;
  beforeHash: string | null;        // sha256 del contenido (o del destino del link) al planificar; null si no existía
  before?: string | null;           // texto completo (sólo ficheros de texto; REDACTADO en DTOs)
  after?: string | null;
  linkTarget?: string;              // para 'symlink'
  sourceDir?: string;               // para 'copy-dir'
  harnessId?: HarnessId;            // quién lo originó (para agrupar en la UI)
  diff?: string;                    // diff unificado ya redactado (lo rellena el core al exponer el plan)
}

export interface PlannedOperation {
  kind: string;                     // 'skill.install' | 'skill.toggle' | 'mcp.upsert' | 'backup.restore' | …
  summary: string;                  // frase legible: "Activar 'pdf' en Codex"
  harnessId?: HarnessId;
  subject?: string;                 // nombre de skill / servidor
}

export interface ChangePlan {
  id: string;
  createdAt: string;
  expiresAt: string;
  operations: PlannedOperation[];
  changes: FileChange[];
  diagnostics: Diagnostic[];
  blocking: boolean;                // true si hay algún diagnóstico 'error' → no aplicable
}

export interface ApplyResult {
  planId: string;
  backupId: string;
  appliedAt: string;
  changed: string[];                // rutas
}

// ---------- backups ----------
export interface BackupSummary {
  id: string;                       // '2026-11-30T16-20-00Z_ab12'
  createdAt: string;
  reason: string;                   // summary del plan que lo originó o 'manual'
  planId?: string;
  files: Array<{ path: string; existed: boolean; kind: 'file' | 'symlink' | 'dir' }>;
}
```

## 2. `@agent-hub/contracts` — API HTTP

Base `/api`. Todas las peticiones llevan `X-Agent-Hub-Token`. Respuestas JSON; errores con `ApiError` y código HTTP coherente (400 VALIDATION, 401 UNAUTHORIZED, 403 PATH_FORBIDDEN, 404 NOT_FOUND, 409 CONFLICT/PLAN_STALE, 410 PLAN_EXPIRED, 500 INTERNAL). **Las rutas `plan/*` nunca modifican el disco**; sólo `POST /plans/:id/apply` escribe.

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `GET /health` | — | `{ ok: true, version, sandbox: boolean }` |
| `GET /harnesses` | — | `HarnessInfo[]` |
| `POST /harnesses/refresh` | — | `HarnessInfo[]` |
| `GET /skills` | — | `CatalogSkill[]` |
| `GET /skills/:name` | — | `CatalogSkill & { files: string[]; skillMd: string }` |
| `POST /skills/sources/inspect` | `{ source: { kind:'local', path } \| { kind:'github', input: string } }` | `{ sourceId: string; resolved: SkillSource; skills: DiscoveredSkill[] }` (la fuente queda en staging temporal con TTL) |
| `POST /skills/plan/install` | `{ sourceId; skills: string[]; harnesses: HarnessId[]; mode?: 'link'\|'copy' }` | `ChangePlan` |
| `POST /skills/plan/toggle` | `{ name; harnessId; enabled: boolean }` | `ChangePlan` |
| `POST /skills/plan/assign` | `{ name; harnessId; installed: boolean }` | `ChangePlan` (añadir/quitar de un harness una skill gestionada) |
| `POST /skills/plan/uninstall` | `{ name }` | `ChangePlan` |
| `GET /skills/updates` | — | `Array<{ name; current?: string; latest?: string; updateAvailable: boolean; diagnostics }>` |
| `POST /skills/plan/update` | `{ names: string[] }` | `ChangePlan` |
| `GET /mcp` | — | `CatalogMcpServer[]` (redactado) |
| `POST /mcp/plan/upsert` | `{ server: McpServerInput; targets: Record<HarnessId, { enabled: boolean }> }` | `ChangePlan` |
| `POST /mcp/plan/toggle` | `{ name; harnessId; enabled }` | `ChangePlan` |
| `POST /mcp/plan/remove` | `{ name; harnesses?: HarnessId[] }` (sin `harnesses` = de todos y del registro) | `ChangePlan` |
| `POST /mcp/plan/import` | `{ names: string[] }` | `ChangePlan` (sólo escribe `registry.json`) |
| `GET /plans/:id` | — | `ChangePlan` (redactado) |
| `POST /plans/:id/apply` | — | `ApplyResult` |
| `GET /backups` | — | `BackupSummary[]` |
| `GET /backups/:id` | — | `BackupSummary` |
| `POST /backups/:id/plan-restore` | — | `ChangePlan` |

`McpServerInput` = `McpServer` donde cada `SecretValue` puede ser además `{ keep: true }` ("mantener el valor actual", para no reenviar secretos enmascarados).

`packages/contracts` exporta además `createApiClient({ baseUrl, token, fetch? })` con un método tipado por ruta, y `fixtures` (objetos de ejemplo válidos) que usan los mocks MSW de `web` y los tests de `server`.

## 3. `@agent-hub/core` — interfaces internas (Node)

```ts
// ---------- entorno ----------
export interface Environment {
  homeDir: string;
  agentHubHome: string;             // $AGENT_HUB_HOME ?? ~/.agent-hub
  env: Readonly<Record<string, string | undefined>>;
  platform: NodeJS.Platform;
  sandbox: boolean;                 // true con --home: PathGuard restringe a homeDir
  which(bin: string): Promise<string | null>;               // inyectable en tests
  exec(bin: string, args: string[], opts?: { timeoutMs?: number }): Promise<{ code: number; stdout: string; stderr: string }>;
}
export function createEnvironment(opts?: { home?: string; env?: Record<string, string | undefined>; which?: Environment['which']; exec?: Environment['exec'] }): Environment;

// ---------- fs de planificación ----------
/** Vista de sólo lectura del disco real + overlay en memoria con los cambios planificados. */
export interface PlanningFs {
  readText(path: string): Promise<string | null>;          // null si no existe (ve el overlay)
  exists(path: string): Promise<boolean>;
  lstat(path: string): Promise<{ kind: 'file' | 'dir' | 'symlink'; mode: number } | null>;
  readlink(path: string): Promise<string | null>;
  realpath(path: string): Promise<string | null>;
  readdir(path: string): Promise<string[]>;

  writeText(path: string, content: string, meta?: { harnessId?: HarnessId }): void;
  symlink(target: string, path: string, meta?: { harnessId?: HarnessId }): void;
  remove(path: string, meta?: { harnessId?: HarnessId }): void;           // fichero o symlink
  copyDir(sourceDir: string, destDir: string): void;
  removeDir(path: string): void;

  /** Cambios acumulados, uno por ruta (before = disco real, after = estado final del overlay). */
  changes(): Promise<FileChange[]>;
}
export function createPlanningFs(env: Environment, guard: PathGuard): PlanningFs;
export function createMemoryPlanningFs(initial: Record<string, string | { symlink: string }>): PlanningFs; // tests

// ---------- adaptadores ----------
export interface AdapterContext {
  env: Environment;
  fs: PlanningFs;
  paths: HarnessPaths;              // resuelto por el propio adaptador en resolvePaths()
}

export interface HarnessPaths {
  configRoot: string;
  skillsDir: string;                // dónde se instalan skills de usuario
  extraSkillDirs: Array<{ dir: string; readOnly: boolean }>;   // p. ej. ~/.codex/skills heredado
  files: Record<string, string>;    // settings, mcp, …
  writableRoots: string[];          // para el PathGuard
  neverTouch: string[];             // ficheros/directorios prohibidos
}

export interface HarnessAdapter {
  readonly id: HarnessId;
  readonly displayName: string;
  readonly docsUrl: string;
  readonly verifiedAgainst: string;            // p. ej. 'codex-cli 0.166.0'
  readonly capabilities: HarnessCapabilities;

  resolvePaths(env: Environment): HarnessPaths;
  detect(env: Environment): Promise<HarnessInfo>;

  skills: {
    list(ctx: AdapterContext): Promise<SkillPresence[]>;
    /** Coloca la skill (symlink a targetDir). Diagnóstico CONFLICT si ya existe otra con ese nombre. */
    planInstall(ctx: AdapterContext, skill: { name: string; targetDir: string }): Promise<Diagnostic[]>;
    planUninstall(ctx: AdapterContext, name: string): Promise<Diagnostic[]>;
    planSetEnabled(ctx: AdapterContext, name: string, enabled: boolean): Promise<Diagnostic[]>;
  };

  mcp: {
    list(ctx: AdapterContext): Promise<McpPresence[]>;
    /** Inserta o actualiza (merge, preservando nativeExtras). enabled=false en harness sin disableInPlace ⇒ equivale a planRemove. */
    planUpsert(ctx: AdapterContext, server: McpServer, opts: { enabled: boolean }): Promise<Diagnostic[]>;
    planRemove(ctx: AdapterContext, name: string): Promise<Diagnostic[]>;
    planSetEnabled(ctx: AdapterContext, name: string, enabled: boolean): Promise<Diagnostic[]>;
  };
}

export interface AdapterRegistry {
  register(adapter: HarnessAdapter): void;
  get(id: HarnessId): HarnessAdapter;           // lanza NOT_FOUND
  list(): HarnessAdapter[];
}

// Suite compartida que todo adaptador debe pasar (export desde '@agent-hub/core/testing'):
export function runAdapterContractSuite(
  makeAdapter: () => HarnessAdapter,
  fixtures: { emptyHome: SandboxFixture; populatedHome: SandboxFixture },
): void;

// ---------- motor de aplicación ----------
export interface ApplyEngine {
  apply(plan: ChangePlan, opts?: { reason?: string }): Promise<ApplyResult>;   // PLAN_STALE si cambia algún beforeHash
}
/** Planes pendientes en memoria, TTL 10 min; un plan aplicado no se puede re-aplicar. */
export interface PlanStore {
  create(input: { operations: PlannedOperation[]; changes: FileChange[]; diagnostics: Diagnostic[] }): ChangePlan;
  get(id: string): ChangePlan;                  // NOT_FOUND | PLAN_EXPIRED
  markApplied(id: string): void;
}
export interface PathGuard {
  assertWritable(path: string): void;           // lanza PATH_FORBIDDEN
  isWritable(path: string): boolean;
  /** Solo crear (mkdir) un ancestro estricto de una raíz escribible, bajo el HOME/sandbox y fuera de neverTouch (#84). */
  canCreateAncestor(path: string, homeDir: string): boolean;
}

// ---------- backups ----------
export interface BackupService {
  snapshot(paths: string[], meta: { reason: string; planId?: string }): Promise<BackupSummary>;
  list(): Promise<BackupSummary[]>;
  get(id: string): Promise<BackupSummary>;
  planRestore(id: string, fs: PlanningFs): Promise<Diagnostic[]>;
  prune(policy: { keep: number }): Promise<void>;
}

// ---------- registro canónico ----------
export interface RegistryData {
  version: 1;
  skills: Record<string, ManagedSkill>;
  mcpServers: Record<string, ManagedMcpServer>;
}
export interface Registry {
  read(fs: PlanningFs): Promise<RegistryData>;                 // vacío si no existe
  write(fs: PlanningFs, data: RegistryData): void;             // planifica la escritura (0600)
  readonly path: string;                                       // $AGENT_HUB_HOME/registry.json
}

// ---------- fuentes de skills ----------
export interface SkillSourceResolver {
  /** Descarga/copia la fuente a un staging temporal y descubre skills (reglas compatibles con vercel-labs/skills). */
  inspect(input: { kind: 'local'; path: string } | { kind: 'github'; input: string }): Promise<{
    resolved: SkillSource; stagingDir: string; skills: DiscoveredSkill[];
  }>;
}
export function parseSkillMd(text: string): { manifest?: SkillManifest; body: string; diagnostics: Diagnostic[] };
export function discoverSkills(rootDir: string): Promise<DiscoveredSkill[]>;

// ---------- secretos ----------
export function isSecretKey(key: string): boolean;
export function looksLikeSecret(value: string): boolean;
export function redactMcpServer(server: McpServer): McpServer;      // literales secretos → '••••' + 4 últimos
export function redactText(text: string, knownSecrets: string[]): string;   // para diffs y logs

// ---------- servicios (lo que consume apps/server) ----------
export interface AgentHubServices {
  harnesses: { list(): Promise<HarnessInfo[]>; refresh(): Promise<HarnessInfo[]> };
  catalog: { skills(): Promise<CatalogSkill[]>; skill(name: string): Promise<CatalogSkill & { files: string[]; skillMd: string }>; mcp(): Promise<CatalogMcpServer[]> };
  skills: {
    inspectSource(input): Promise<{ sourceId: string; resolved: SkillSource; skills: DiscoveredSkill[] }>;
    planInstall(req): Promise<ChangePlan>; planToggle(req): Promise<ChangePlan>; planAssign(req): Promise<ChangePlan>;
    planUninstall(req): Promise<ChangePlan>; checkUpdates(): Promise<unknown[]>; planUpdate(req): Promise<ChangePlan>;
  };
  mcp: { planUpsert(req): Promise<ChangePlan>; planToggle(req): Promise<ChangePlan>; planRemove(req): Promise<ChangePlan>; planImport(req): Promise<ChangePlan> };
  plans: { get(id: string): ChangePlan; apply(id: string): Promise<ApplyResult> };
  backups: { list(): Promise<BackupSummary[]>; get(id: string): Promise<BackupSummary>; planRestore(id: string): Promise<ChangePlan> };
}
export function createServices(env: Environment, adapters: HarnessAdapter[]): AgentHubServices;
```

## 4. Reglas de redacción en DTOs

- `McpServer` en cualquier respuesta: valores literales en `env`/`headers` cuya clave cumpla `isSecretKey` o cuyo valor cumpla `looksLikeSecret` → `"••••abcd"`. `{ fromEnv }` nunca se redacta.
- `FileChange.before/after/diff` en respuestas: todo literal secreto conocido (de registry + presencias) se sustituye por `••••`. Los ficheros `registry.json` y backups se exponen sólo como diff redactado.
- Los logs pasan por `redactText`.

## 5. `@agent-hub/testkit`

```ts
export interface SandboxFixture { name: string; files: Record<string, string | { symlink: string }> }  // rutas relativas a HOME
export const fixtures: { emptyHome: SandboxFixture; claudeOnly: SandboxFixture; codexOnly: SandboxFixture; populatedHome: SandboxFixture; withComments: SandboxFixture };
// testkit NO depende de core: devuelve datos planos; core.createEnvironment({ home, env: envVars, which, exec }) construye el Environment.
export function createSandbox(fixture?: SandboxFixture): Promise<{
  home: string;
  envVars: Record<string, string>;   // HOME, AGENT_HUB_HOME, CLAUDE_CONFIG_DIR?, CODEX_HOME?
  cleanup(): Promise<void>;
  read(rel: string): Promise<string>;
  tree(): Promise<string[]>;
}>;
export function fakeBinaries(map: Record<string, { version: string }>): {
  which(bin: string): Promise<string | null>;
  exec(bin: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }>;
};
```

## 6. Puntos de extensión (cómo se añade un harness)

1. Crear `packages/adapter-<id>` implementando `HarnessAdapter`.
2. Añadir fixtures en `testkit` y ejecutar `runAdapterContractSuite`.
3. Registrar el adaptador en **un único punto**: `apps/server/src/adapters.ts` (lista de adaptadores).
4. Documentar formatos en `docs/research/harness-formats.md`.

Ningún otro módulo debe cambiar (la UI se adapta a `HarnessInfo`/`capabilities`).
