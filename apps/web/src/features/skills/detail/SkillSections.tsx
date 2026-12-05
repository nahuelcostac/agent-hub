import type {
  CatalogSkill,
  Diagnostic,
  HarnessId,
  HarnessInfo,
  Severity,
  SkillSource,
} from "@agent-hub/contracts";
import * as Dialog from "@radix-ui/react-dialog";
import { useId } from "react";
import { Badge } from "../../../components/ui/Badge.js";
import { Button } from "../../../components/ui/Button.js";
import { Card } from "../../../components/ui/Card.js";
import { Switch } from "../../../components/ui/Switch.js";
import { type MessageKey, t } from "../../../i18n/index.js";
import {
  type SkillAction,
  skillState,
  sourceLabels,
  stateLabels,
} from "../catalog/SkillMatrix.js";
import { type ParsedSkillDocument, safeExternalHttpUrl } from "./skill-md.js";

export function formatDetailMessage(
  key: MessageKey,
  values: Record<string, string>,
): string {
  return t(key).replace(
    /\{(skill|harness)\}/g,
    (_, field: string) => values[field] ?? "",
  );
}

const severityLabels = {
  error: "reviewError",
  warning: "reviewWarning",
  info: "reviewInfo",
} as const satisfies Record<Severity, MessageKey>;

function resolveHarnessLabel(
  harnessId: HarnessId,
  harnesses: HarnessInfo[],
): string {
  const found = harnesses.find(({ id }) => id === harnessId);
  if (found) return found.displayName;
  if (harnessId === "claude-code") return t("reviewClaudeCode");
  if (harnessId === "codex") return t("reviewCodex");
  return harnessId;
}

export function UninstallSkillDialog({
  name,
  busy,
  onAction,
}: {
  name: string;
  busy: boolean;
  onAction: (action: SkillAction) => void;
}) {
  const label = formatDetailMessage("skillDetailUninstallLabel", {
    skill: name,
  });

  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button
          variant="secondary"
          aria-label={label}
          aria-disabled={busy || undefined}
          onClick={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          {t("skillDetailUninstall")}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="change-review-overlay" />
        <Dialog.Content className="change-review card skill-detail-confirmation">
          <header className="change-review-header">
            <Dialog.Title>{label}</Dialog.Title>
            <Dialog.Description>
              {t("skillDetailUninstallDescription")}
            </Dialog.Description>
          </header>
          <div className="change-review-footer skill-detail-confirm-actions">
            <Dialog.Close asChild>
              <Button variant="secondary">{t("reviewCancel")}</Button>
            </Dialog.Close>
            <Dialog.Close asChild>
              <Button
                onClick={() => onAction({ kind: "uninstall", input: { name } })}
              >
                {t("skillDetailReviewUninstall")}
              </Button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SkillDiagnosticsSection({
  diagnostics,
  harnesses,
}: {
  diagnostics: Diagnostic[];
  harnesses: HarnessInfo[];
}) {
  const headingId = useId();
  if (diagnostics.length === 0) return null;

  return (
    <section aria-labelledby={headingId}>
      <Card className="skill-detail-section">
        <h2 id={headingId} className="skill-detail-section-title">
          {t("skillDetailDiagnosticsHeading")}
        </h2>
        {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics when CSS removes markers. */}
        <ul className="skill-detail-diagnostics" role="list">
          {diagnostics.map((diagnostic, index) => {
            const context = [
              diagnostic.harnessId &&
                resolveHarnessLabel(diagnostic.harnessId, harnesses),
              diagnostic.path,
              diagnostic.field,
            ]
              .filter(Boolean)
              .join(" · ");

            return (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: Diagnostics list has no guaranteed unique identifier.
                key={`${diagnostic.code}-${index}`}
                data-severity={diagnostic.severity}
              >
                <div className="skill-detail-diagnostic-header">
                  <strong>{t(severityLabels[diagnostic.severity])}</strong>
                  <code className="skill-detail-code">{diagnostic.code}</code>
                </div>
                <p>{diagnostic.message}</p>
                {context && <p className="skill-detail-muted">{context}</p>}
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}

export function SkillHarnessesSection({
  skill,
  harnesses,
  busy,
  onAction,
}: {
  skill: CatalogSkill;
  harnesses: HarnessInfo[];
  busy: boolean;
  onAction: (action: SkillAction) => void;
}) {
  const headingId = useId();
  const knownIds = new Set(harnesses.map(({ id }) => id));
  const extraIds = Object.keys(skill.harnesses).filter(
    (id) => !knownIds.has(id),
  );

  return (
    <section aria-labelledby={headingId}>
      <Card className="skill-detail-section">
        <h2 id={headingId} className="skill-detail-section-title">
          {t("skillDetailHarnessesHeading")}
        </h2>
        {harnesses.length === 0 && extraIds.length === 0 ? (
          <p className="skill-detail-muted">{t("skillDetailNoHarnesses")}</p>
        ) : (
          <div
            className="skill-detail-table-scroll"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll the table on narrow viewports.
            tabIndex={0}
          >
            <table className="skill-detail-table">
              <thead>
                <tr>
                  <th scope="col">{t("skillDetailHarnessColumn")}</th>
                  <th scope="col">{t("skillDetailStatusColumn")}</th>
                  <th scope="col">{t("skillDetailPathColumn")}</th>
                  <th scope="col">{t("skillDetailActionsColumn")}</th>
                </tr>
              </thead>
              <tbody>
                {harnesses.map((harness) => {
                  const state = skillState(skill, harness.id);
                  const entry = skill.harnesses[harness.id];
                  const readOnly = Boolean(entry?.readOnly);
                  const canAssign =
                    skill.managed &&
                    harness.installed &&
                    harness.capabilities.skills.install &&
                    !readOnly;
                  const canToggle =
                    state !== "absent" &&
                    harness.installed &&
                    harness.capabilities.skills.toggle &&
                    !readOnly;

                  return (
                    <tr key={harness.id}>
                      <th scope="row">{harness.displayName}</th>
                      <td>
                        <div className="skill-detail-status-cell">
                          <Badge status={stateLabels[state]} />
                          {readOnly && (
                            <span className="skill-detail-muted">
                              {t("skillDetailReadOnly")}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        {entry?.dir ? (
                          <code className="skill-detail-path">{entry.dir}</code>
                        ) : (
                          <span className="skill-detail-muted">
                            {t("skillDetailPathAbsent")}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="skill-detail-row-actions">
                          {canToggle && (
                            <Switch
                              aria-label={formatDetailMessage(
                                "skillDetailEnableLabel",
                                {
                                  skill: skill.name,
                                  harness: harness.displayName,
                                },
                              )}
                              aria-disabled={busy || undefined}
                              checked={state === "enabled"}
                              onCheckedChange={(enabled) =>
                                onAction({
                                  kind: "toggle",
                                  input: {
                                    name: skill.name,
                                    harnessId: harness.id,
                                    enabled,
                                  },
                                })
                              }
                            />
                          )}
                          {canAssign && (
                            <Button
                              variant="secondary"
                              aria-disabled={busy || undefined}
                              aria-label={formatDetailMessage(
                                state === "absent"
                                  ? "skillDetailAddLabel"
                                  : "skillDetailRemoveLabel",
                                {
                                  skill: skill.name,
                                  harness: harness.displayName,
                                },
                              )}
                              onClick={() =>
                                onAction({
                                  kind: "assign",
                                  input: {
                                    name: skill.name,
                                    harnessId: harness.id,
                                    installed: state === "absent",
                                  },
                                })
                              }
                            >
                              {t(
                                state === "absent"
                                  ? "skillDetailAdd"
                                  : "skillDetailRemove",
                              )}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {extraIds.map((harnessId) => {
                  const state = skillState(skill, harnessId);
                  const entry = skill.harnesses[harnessId];
                  return (
                    <tr key={harnessId}>
                      <th scope="row">
                        {resolveHarnessLabel(harnessId, harnesses)}
                      </th>
                      <td>
                        <div className="skill-detail-status-cell">
                          <Badge status={stateLabels[state]} />
                          {entry?.readOnly && (
                            <span className="skill-detail-muted">
                              {t("skillDetailReadOnly")}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        {entry?.dir ? (
                          <code className="skill-detail-path">{entry.dir}</code>
                        ) : (
                          <span className="skill-detail-muted">
                            {t("skillDetailPathAbsent")}
                          </span>
                        )}
                      </td>
                      <td />
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </section>
  );
}

function formatMetadataValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Date) return value.toISOString();
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function FrontmatterValue({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <span className="skill-detail-muted">—</span>;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className="skill-detail-muted">—</span>;
    }
    return (
      <ul className="skill-detail-value-list">
        {value.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Frontmatter array entries may contain repeated values.
          <li key={index}>
            {typeof item === "string" ||
            typeof item === "number" ||
            typeof item === "boolean" ? (
              <code className="skill-detail-code">{String(item)}</code>
            ) : (
              <pre className="skill-detail-pre">
                <code>{formatMetadataValue(item)}</code>
              </pre>
            )}
          </li>
        ))}
      </ul>
    );
  }

  if (typeof value === "object" && !(value instanceof Date)) {
    return (
      <pre className="skill-detail-pre">
        <code>{formatMetadataValue(value)}</code>
      </pre>
    );
  }

  return <span>{formatMetadataValue(value)}</span>;
}

export function SkillSourceSection({ source }: { source: SkillSource }) {
  const headingId = useId();
  const safeUrl =
    source.kind === "github" ? safeExternalHttpUrl(source.url) : null;

  return (
    <section aria-labelledby={headingId}>
      <Card className="skill-detail-section">
        <h2 id={headingId} className="skill-detail-section-title">
          {t("skillDetailSourceHeading")}
        </h2>
        <dl className="skill-detail-dl">
          <div className="skill-detail-dl-row">
            <dt>{t("skillDetailSourceType")}</dt>
            <dd>
              <span className="badge">{t(sourceLabels[source.kind])}</span>
            </dd>
          </div>

          {source.kind === "github" && (
            <>
              <div className="skill-detail-dl-row">
                <dt>{t("skillDetailSourceRepo")}</dt>
                <dd>
                  <code className="skill-detail-code">{source.repo}</code>
                </dd>
              </div>
              {source.ref && (
                <div className="skill-detail-dl-row">
                  <dt>{t("skillDetailSourceRef")}</dt>
                  <dd>
                    <code className="skill-detail-code">{source.ref}</code>
                  </dd>
                </div>
              )}
              {source.subpath && (
                <div className="skill-detail-dl-row">
                  <dt>{t("skillDetailSourceSubpath")}</dt>
                  <dd>
                    <code className="skill-detail-code">{source.subpath}</code>
                  </dd>
                </div>
              )}
              {source.commit && (
                <div className="skill-detail-dl-row">
                  <dt>{t("skillDetailSourceCommit")}</dt>
                  <dd>
                    <code className="skill-detail-code">{source.commit}</code>
                  </dd>
                </div>
              )}
              {source.treeSha && (
                <div className="skill-detail-dl-row">
                  <dt>{t("skillDetailSourceTreeSha")}</dt>
                  <dd>
                    <code className="skill-detail-code">{source.treeSha}</code>
                  </dd>
                </div>
              )}
              <div className="skill-detail-dl-row">
                <dt>{t("skillDetailSourceUrl")}</dt>
                <dd>
                  {safeUrl ? (
                    <a
                      className="text-link skill-detail-url"
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {source.url}
                    </a>
                  ) : (
                    <span className="skill-detail-url">{source.url}</span>
                  )}
                </dd>
              </div>
            </>
          )}

          {source.kind === "local" && (
            <>
              <div className="skill-detail-dl-row">
                <dt>{t("skillDetailSourcePath")}</dt>
                <dd>
                  <code className="skill-detail-path">{source.path}</code>
                </dd>
              </div>
              <div className="skill-detail-dl-row">
                <dt>{t("skillDetailSourceMode")}</dt>
                <dd>
                  {t(
                    source.mode === "link"
                      ? "skillDetailSourceModeLink"
                      : "skillDetailSourceModeCopy",
                  )}
                </dd>
              </div>
            </>
          )}

          {source.kind === "skills-cli" &&
            Object.entries(source.lockEntry).map(([key, value]) => (
              <div className="skill-detail-dl-row" key={key}>
                <dt>{key}</dt>
                <dd>
                  <code className="skill-detail-code">
                    {formatMetadataValue(value)}
                  </code>
                </dd>
              </div>
            ))}
        </dl>

        {source.kind === "unknown" && (
          <p className="skill-detail-muted">
            {t("skillDetailSourceUnknownDescription")}
          </p>
        )}
      </Card>
    </section>
  );
}

export function SkillFrontmatterSection({
  document,
}: {
  document: ParsedSkillDocument;
}) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <Card className="skill-detail-section">
        <h2 id={headingId} className="skill-detail-section-title">
          {t("skillDetailFrontmatterHeading")}
        </h2>
        {document.frontmatterInvalid ? (
          <p className="skill-detail-warning" role="alert">
            {t("skillDetailFrontmatterInvalid")}
          </p>
        ) : document.frontmatter.length === 0 ? (
          <p className="skill-detail-muted">
            {t("skillDetailFrontmatterEmpty")}
          </p>
        ) : (
          <div
            className="skill-detail-table-scroll"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll the table on narrow viewports.
            tabIndex={0}
          >
            <table className="skill-detail-table skill-detail-frontmatter-table">
              <thead>
                <tr>
                  <th scope="col">{t("skillDetailFrontmatterField")}</th>
                  <th scope="col">{t("skillDetailFrontmatterValue")}</th>
                </tr>
              </thead>
              <tbody>
                {document.frontmatter.map(([key, value]) => (
                  <tr key={key}>
                    <th scope="row">
                      <code className="skill-detail-code">{key}</code>
                    </th>
                    <td>
                      <FrontmatterValue value={value} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </section>
  );
}

export function SkillFilesSection({ files }: { files: string[] }) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <Card className="skill-detail-section">
        <h2 id={headingId} className="skill-detail-section-title">
          {t("skillDetailFilesHeading")}
        </h2>
        {files.length === 0 ? (
          <p className="skill-detail-muted">{t("skillDetailFilesEmpty")}</p>
        ) : (
          // biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics when CSS removes markers.
          <ul className="skill-detail-files" role="list">
            {files.map((file) => (
              <li key={file}>
                <code className="skill-detail-path">{file}</code>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}
