import type {
  ApplyResult,
  HarnessInfo,
  SkillSource,
} from "@agent-hub/contracts";
import type { RefObject } from "react";
import { Link } from "react-router";
import { Button } from "../../../components/ui/Button.js";
import { Card } from "../../../components/ui/Card.js";
import { t } from "../../../i18n/index.js";
import { formatMessage, type LocalInstallMode } from "./validation.js";

export interface DoneStepProps {
  headingRef: RefObject<HTMLHeadingElement | null>;
  installedSkills: readonly string[];
  targetHarnesses: readonly HarnessInfo[];
  resolvedSource: SkillSource;
  localMode: LocalInstallMode;
  applyResult: ApplyResult;
  onReset: () => void;
}

export function DoneStep({
  headingRef,
  installedSkills,
  targetHarnesses,
  resolvedSource,
  localMode,
  applyResult,
  onReset,
}: DoneStepProps) {
  return (
    <Card className="skill-install-panel skill-install-done">
      <header className="skill-install-panel-header">
        <div className="skill-install-done-banner">
          <span className="skill-install-done-icon" aria-hidden="true">
            ✓
          </span>
          <div>
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="skill-install-heading"
            >
              {t("skillInstallDoneHeading")}
            </h2>
            <p className="skill-install-description">
              {t("skillInstallDoneDescription")}
            </p>
          </div>
        </div>
      </header>

      <dl className="skill-install-done-list">
        <div>
          <dt>{t("skillInstallDoneSkillsLabel")}</dt>
          <dd className="skill-install-chip-list">
            {installedSkills.map((name) => (
              <Link
                key={name}
                className="text-link"
                to={`/skills/${encodeURIComponent(name)}`}
              >
                {name}
              </Link>
            ))}
          </dd>
        </div>

        <div>
          <dt>{t("skillInstallDoneHarnessesLabel")}</dt>
          <dd className="skill-install-chip-list">
            {targetHarnesses.map((harness) => (
              <span key={harness.id} className="badge" data-status="enabled">
                {harness.displayName}
              </span>
            ))}
          </dd>
        </div>

        <div>
          <dt>{t("skillInstallDoneSourceLabel")}</dt>
          <dd>
            {resolvedSource.kind === "github" ? (
              <code>
                {resolvedSource.repo}
                {resolvedSource.ref ? `@${resolvedSource.ref}` : ""}
                {resolvedSource.commit
                  ? ` (${resolvedSource.commit.slice(0, 7)})`
                  : ""}
              </code>
            ) : resolvedSource.kind === "local" ? (
              <span className="skill-install-chip-list">
                <code>{resolvedSource.path}</code>
                <span className="badge">
                  {t(
                    localMode === "link"
                      ? "skillInstallModeBadgeLink"
                      : "skillInstallModeBadgeCopy",
                  )}
                </span>
              </span>
            ) : null}
          </dd>
        </div>

        <div>
          <dt>{t("skillInstallDoneBackupLabel")}</dt>
          <dd className="skill-install-done-backup">
            <code>{applyResult.backupId}</code>
            <span className="skill-install-hint">
              {applyResult.changed.length === 1
                ? t("skillInstallDoneFileChangedSingle")
                : formatMessage("skillInstallDoneFilesChanged", {
                    count: applyResult.changed.length,
                  })}
            </span>
            <Link className="text-link" to="/changes">
              {t("skillInstallDoneViewBackups")}
            </Link>
          </dd>
        </div>
      </dl>

      <div className="skill-install-footer">
        <Link className="button" to="/skills">
          {t("skillInstallDoneGoToCatalog")}
        </Link>
        <Button variant="secondary" onClick={onReset}>
          {t("skillInstallDoneInstallMore")}
        </Button>
      </div>
    </Card>
  );
}
