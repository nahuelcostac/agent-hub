import type {
  AgentHubError,
  HarnessId,
  HarnessInfo,
} from "@agent-hub/contracts";
import { type RefObject, useId } from "react";
import { Icon } from "../../../components/Icon.js";
import { Badge } from "../../../components/ui/Badge.js";
import { Button } from "../../../components/ui/Button.js";
import { Card } from "../../../components/ui/Card.js";
import { EmptyState } from "../../../components/ui/EmptyState.js";
import { ErrorState } from "../../../components/ui/ErrorState.js";
import { Spinner } from "../../../components/ui/Spinner.js";
import { t } from "../../../i18n/index.js";
import {
  describePlanError,
  formatMessage,
  type LocalInstallMode,
  type SourceKind,
} from "./validation.js";

export interface HarnessesStepProps {
  headingRef: RefObject<HTMLHeadingElement | null>;
  harnesses: readonly HarnessInfo[];
  harnessesLoading: boolean;
  harnessesError: boolean;
  selectedHarnessIds: readonly HarnessId[];
  selectedSkills: readonly string[];
  sourceKind: SourceKind;
  localMode: LocalInstallMode;
  planning: boolean;
  planError: AgentHubError | null;
  onRetryHarnesses: () => void;
  onToggleHarness: (id: HarnessId) => void;
  onBack: () => void;
  onBackToSource: () => void;
  onReview: () => void;
}

function HarnessItem({
  harness,
  checked,
  disabled,
  onToggle,
}: {
  harness: HarnessInfo;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const detailId = useId();
  const canInstall = harness.installed && harness.capabilities.skills.install;

  return (
    <li
      className="skill-install-harness-card card"
      data-disabled={!canInstall || undefined}
    >
      <div className="skill-install-harness-top">
        <label className="skill-install-skill-check">
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled || !canInstall}
            aria-describedby={detailId}
            onChange={onToggle}
          />
          <span className="skill-install-skill-name">
            {harness.displayName}
          </span>
        </label>

        <div className="skill-install-skill-badges">
          {!harness.installed ? (
            <Badge status="not-installed" />
          ) : (
            harness.version && <span className="badge">v{harness.version}</span>
          )}
        </div>
      </div>

      <div id={detailId} className="skill-install-harness-detail">
        {!harness.installed ? (
          <>
            <p className="skill-install-hint">
              {t("skillInstallHarnessNotInstalled")}
            </p>
            <a
              className="text-link skill-install-docs-link"
              href={harness.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {formatMessage("skillInstallHarnessDocs", {
                harness: harness.displayName,
              })}
            </a>
          </>
        ) : !harness.capabilities.skills.install ? (
          <p className="skill-install-hint">
            {t("skillInstallHarnessUnsupported")}
          </p>
        ) : (
          harness.files.skillsDir && (
            <p className="skill-install-hint">
              <code>{harness.files.skillsDir}</code>
            </p>
          )
        )}
      </div>
    </li>
  );
}

export function HarnessesStep({
  headingRef,
  harnesses,
  harnessesLoading,
  harnessesError,
  selectedHarnessIds,
  selectedSkills,
  sourceKind,
  localMode,
  planning,
  planError,
  onRetryHarnesses,
  onToggleHarness,
  onBack,
  onBackToSource,
  onReview,
}: HarnessesStepProps) {
  const compatibleHarnesses = harnesses.filter(
    (harness) => harness.installed && harness.capabilities.skills.install,
  );
  const planErrorInfo = planError ? describePlanError(planError) : null;

  return (
    <Card className="skill-install-panel">
      <header className="skill-install-panel-header">
        <h2 ref={headingRef} tabIndex={-1} className="skill-install-heading">
          {t("skillInstallHarnessesHeading")}
        </h2>
        <p className="skill-install-description">
          {t("skillInstallHarnessesDescription")}
        </p>
      </header>

      {harnessesError ? (
        <ErrorState
          title={t("skillInstallHarnessesLoadErrorTitle")}
          description={t("skillInstallHarnessesLoadErrorDescription")}
          onRetry={onRetryHarnesses}
        />
      ) : harnessesLoading ? (
        <Spinner />
      ) : harnesses.length === 0 ? (
        <EmptyState
          title={t("skillInstallHarnessesEmptyTitle")}
          description={t("skillInstallHarnessesEmptyDescription")}
          icon={<Icon name="dashboard" />}
        />
      ) : (
        <>
          <ul className="skill-install-harness-list">
            {harnesses.map((harness) => (
              <HarnessItem
                key={harness.id}
                harness={harness}
                checked={selectedHarnessIds.includes(harness.id)}
                disabled={planning}
                onToggle={() => onToggleHarness(harness.id)}
              />
            ))}
          </ul>

          {compatibleHarnesses.length > 0 &&
            selectedHarnessIds.length === 0 && (
              <p className="skill-install-hint" role="status">
                {t("skillInstallHarnessSelectHint")}
              </p>
            )}
        </>
      )}

      <section className="skill-install-summary">
        <h3 className="skill-install-sublabel">
          {t("skillInstallSummaryHeading")}
        </h3>
        <div className="skill-install-summary-row">
          <span>{t("skillInstallSummarySkills")}:</span>
          <div className="skill-install-chip-list">
            {selectedSkills.map((name) => (
              <span key={name} className="badge">
                {name}
              </span>
            ))}
            {sourceKind === "local" && (
              <span className="badge">
                {t(
                  localMode === "link"
                    ? "skillInstallModeBadgeLink"
                    : "skillInstallModeBadgeCopy",
                )}
              </span>
            )}
          </div>
        </div>
      </section>

      {planning && <Spinner label={t("skillInstallPlanning")} />}

      {planErrorInfo && !planning && (
        <div className="skill-install-error-wrap">
          <ErrorState
            title={planErrorInfo.title}
            description={planErrorInfo.description}
            onRetry={planErrorInfo.sourceExpired ? undefined : onReview}
          />
          {planErrorInfo.sourceExpired && (
            <Button variant="secondary" onClick={onBackToSource}>
              {t("skillInstallReturnToSource")}
            </Button>
          )}
        </div>
      )}

      <div className="skill-install-footer">
        <Button variant="secondary" disabled={planning} onClick={onBack}>
          {t("skillInstallBack")}
        </Button>
        <Button
          disabled={
            planning ||
            harnessesLoading ||
            harnessesError ||
            selectedHarnessIds.length === 0
          }
          onClick={onReview}
        >
          {t("skillInstallReviewAction")}
        </Button>
      </div>
    </Card>
  );
}
