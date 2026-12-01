import type {
  InspectSkillSourceResponse,
  Severity,
} from "@agent-hub/contracts";
import { type RefObject, useId, useState } from "react";
import { Icon } from "../../../components/Icon.js";
import { Badge } from "../../../components/ui/Badge.js";
import { Button } from "../../../components/ui/Button.js";
import { Card } from "../../../components/ui/Card.js";
import { EmptyState } from "../../../components/ui/EmptyState.js";
import { type MessageKey, t } from "../../../i18n/index.js";
import {
  type ClassifiedSkill,
  formatMessage,
  type LocalInstallMode,
} from "./validation.js";

const PREVIEW_FILE_LIMIT = 6;

const severityLabels = {
  error: "skillInstallSeverityError",
  warning: "skillInstallSeverityWarning",
  info: "skillInstallSeverityInfo",
} as const satisfies Record<Severity, MessageKey>;

export interface InspectStepProps {
  headingRef: RefObject<HTMLHeadingElement | null>;
  inspected: InspectSkillSourceResponse;
  localMode: LocalInstallMode;
  classifiedSkills: readonly ClassifiedSkill[];
  selectedNames: readonly string[];
  catalogError: boolean;
  onRetryCatalog: () => void;
  onToggleSkill: (name: string) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onBack: () => void;
  onNext: () => void;
}

function SkillCard({
  item,
  checked,
  onToggle,
}: {
  item: ClassifiedSkill;
  checked: boolean;
  onToggle: () => void;
}) {
  const [showAllFiles, setShowAllFiles] = useState(false);
  const detailsId = useId();
  const { skill, isInvalid, hasConflict, hasWarnings, selectable } = item;

  const diagnosticMessages = new Set(skill.diagnostics.map((d) => d.message));
  const extraInvalidReasons = item.invalidReasons.filter(
    (reason) => !diagnosticMessages.has(reason),
  );
  const hasDetails =
    Boolean(item.conflictReason) ||
    extraInvalidReasons.length > 0 ||
    skill.diagnostics.length > 0;

  const visibleFiles = showAllFiles
    ? skill.files
    : skill.files.slice(0, PREVIEW_FILE_LIMIT);
  const hiddenFileCount = skill.files.length - visibleFiles.length;

  return (
    <li
      className="skill-install-skill-card card"
      data-disabled={!selectable || undefined}
      data-conflict={hasConflict || undefined}
      data-invalid={isInvalid || undefined}
    >
      <div className="skill-install-skill-top">
        <label className="skill-install-skill-check">
          <input
            type="checkbox"
            checked={checked}
            disabled={!selectable}
            aria-describedby={hasDetails ? detailsId : undefined}
            onChange={onToggle}
          />
          <span className="skill-install-skill-name">{skill.name}</span>
        </label>

        <div className="skill-install-skill-badges">
          {hasConflict && <Badge status="conflict" />}
          {isInvalid && (
            <span className="badge skill-install-badge-invalid">
              {t("skillInstallInvalidBadge")}
            </span>
          )}
          {!isInvalid && hasWarnings && (
            <span className="badge skill-install-badge-warning">
              {t("skillInstallWarningBadge")}
            </span>
          )}
        </div>
      </div>

      {skill.relPath && skill.relPath !== skill.name && (
        <p className="skill-install-skill-path">
          <code>{skill.relPath}</code>
        </p>
      )}

      <p className="skill-install-skill-description">
        {skill.manifest?.description || t("skillInstallNoDescription")}
      </p>

      {skill.files.length > 0 && (
        <div className="skill-install-files-block">
          <p className="skill-install-sublabel">
            {formatMessage("skillInstallFilesHeading", {
              count: skill.files.length,
            })}
          </p>
          <ul className="skill-install-files">
            {visibleFiles.map((file) => (
              <li key={file}>
                <code>{file}</code>
              </li>
            ))}
          </ul>
          {skill.files.length > PREVIEW_FILE_LIMIT && (
            <button
              type="button"
              className="text-link skill-install-files-toggle"
              onClick={() => setShowAllFiles((open) => !open)}
            >
              {hiddenFileCount > 0
                ? formatMessage("skillInstallFilesShowAll", {
                    count: skill.files.length,
                  })
                : t("skillInstallFilesShowFewer")}
            </button>
          )}
        </div>
      )}

      {hasDetails && (
        <div id={detailsId} className="skill-install-skill-details">
          {item.conflictReason && (
            <p className="skill-install-reason" data-severity="error">
              {item.conflictReason}
            </p>
          )}

          {extraInvalidReasons.map((reason) => (
            <p
              key={reason}
              className="skill-install-reason"
              data-severity="error"
            >
              {reason}
            </p>
          ))}

          {skill.diagnostics.length > 0 && (
            <div className="skill-install-diagnostics-block">
              <p className="skill-install-sublabel">
                {t("skillInstallDiagnosticsHeading")}
              </p>
              <ul className="skill-install-diagnostics">
                {skill.diagnostics.map((diagnostic, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: Diagnostics do not carry unique ids.
                  <li key={index} data-severity={diagnostic.severity}>
                    <strong>{t(severityLabels[diagnostic.severity])}</strong>
                    <p>{diagnostic.message}</p>
                    {diagnostic.path && (
                      <p className="skill-install-diagnostic-path">
                        <code>{diagnostic.path}</code>
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function InspectStep({
  headingRef,
  inspected,
  localMode,
  classifiedSkills,
  selectedNames,
  catalogError,
  onRetryCatalog,
  onToggleSkill,
  onSelectAll,
  onClearSelection,
  onBack,
  onNext,
}: InspectStepProps) {
  const selectableSkills = classifiedSkills.filter((item) => item.selectable);
  const selectedSet = new Set(selectedNames);
  const resolved = inspected.resolved;

  return (
    <Card className="skill-install-panel">
      <header className="skill-install-panel-header">
        <h2 ref={headingRef} tabIndex={-1} className="skill-install-heading">
          {t("skillInstallInspectHeading")}
        </h2>
        <div className="skill-install-source-meta">
          {resolved.kind === "github" ? (
            <>
              <span className="badge">
                {t("skillInstallSourceSummaryGithub")}
              </span>
              <code>
                {resolved.repo}
                {resolved.ref ? `@${resolved.ref}` : ""}
              </code>
              {resolved.subpath && (
                <span className="skill-install-meta-item">
                  {t("skillInstallSubpathLabel")}:{" "}
                  <code>{resolved.subpath}</code>
                </span>
              )}
              {resolved.commit && (
                <span className="skill-install-meta-item">
                  {t("skillInstallCommitLabel")}:{" "}
                  <code>{resolved.commit.slice(0, 7)}</code>
                </span>
              )}
            </>
          ) : resolved.kind === "local" ? (
            <>
              <span className="badge">
                {t("skillInstallSourceSummaryLocal")}
              </span>
              <code>{resolved.path}</code>
              <span className="badge">
                {t(
                  localMode === "link"
                    ? "skillInstallModeBadgeLink"
                    : "skillInstallModeBadgeCopy",
                )}
              </span>
            </>
          ) : null}
        </div>
      </header>

      <div className="skill-install-warning" role="note">
        <Icon name="error" className="skill-install-warning-icon" />
        <p>{t("skillInstallScriptsWarning")}</p>
      </div>

      {catalogError && (
        <div className="skill-install-notice" role="status">
          <p>{t("skillInstallCatalogWarning")}</p>
          <Button variant="secondary" onClick={onRetryCatalog}>
            {t("retry")}
          </Button>
        </div>
      )}

      {classifiedSkills.length === 0 ? (
        <EmptyState
          title={t("skillInstallNoSkillsTitle")}
          description={t("skillInstallNoSkillsDescription")}
          icon={<Icon name="skills" />}
          action={
            <Button variant="secondary" onClick={onBack}>
              {t("skillInstallBack")}
            </Button>
          }
        />
      ) : (
        <>
          <div className="skill-install-selection-bar">
            <p className="skill-install-selection-count">
              {selectableSkills.length === 0
                ? t("skillInstallNoSelectableSkills")
                : formatMessage("skillInstallSelectionCount", {
                    selected: selectedNames.length,
                    total: selectableSkills.length,
                  })}
            </p>
            {selectableSkills.length > 1 && (
              <div className="skill-install-selection-actions">
                <Button
                  variant="secondary"
                  disabled={selectedNames.length === selectableSkills.length}
                  onClick={onSelectAll}
                >
                  {t("skillInstallSelectAll")}
                </Button>
                <Button
                  variant="secondary"
                  disabled={selectedNames.length === 0}
                  onClick={onClearSelection}
                >
                  {t("skillInstallDeselectAll")}
                </Button>
              </div>
            )}
          </div>

          <ul className="skill-install-skill-list">
            {classifiedSkills.map((item) => (
              <SkillCard
                key={item.key}
                item={item}
                checked={item.selectable && selectedSet.has(item.skill.name)}
                onToggle={() => onToggleSkill(item.skill.name)}
              />
            ))}
          </ul>

          <div className="skill-install-footer">
            <Button variant="secondary" onClick={onBack}>
              {t("skillInstallBack")}
            </Button>
            <Button disabled={selectedNames.length === 0} onClick={onNext}>
              {t("skillInstallContinue")}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
