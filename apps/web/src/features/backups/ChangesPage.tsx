import type { BackupSummary, ChangePlan } from "@agent-hub/contracts";
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSearchParams } from "react-router";
import { useBackups, usePlanBackupRestore } from "../../api/hooks/index.js";
import { ChangeReview } from "../../components/change-review/index.js";
import { Icon } from "../../components/Icon.js";
import { Button } from "../../components/ui/Button.js";
import { Card } from "../../components/ui/Card.js";
import { EmptyState } from "../../components/ui/EmptyState.js";
import { ErrorState } from "../../components/ui/ErrorState.js";
import { Spinner } from "../../components/ui/Spinner.js";
import { t } from "../../i18n/index.js";
import { BackupDetail } from "./BackupDetail.js";
import {
  formatAbsoluteDate,
  formatFileCount,
  formatMessage,
  formatRelativeDate,
  getBackupReason,
  sortBackupsNewestFirst,
} from "./format.js";
import "./backups.css";

const LIST_FILE_PREVIEW_LIMIT = 3;

interface PendingRestorePlan {
  backupId: string;
  plan: ChangePlan;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return t("backupsPlanErrorFallback");
}

export default function ChangesPage() {
  const backupsQuery = useBackups();
  const planRestore = usePlanBackupRestore();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingPlan, setPendingPlan] = useState<PendingRestorePlan | null>(
    null,
  );
  const [planError, setPlanError] = useState<string | null>(null);
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const listHeadingId = useId();

  const requestedBackupId = searchParams.get("backup")?.trim() || null;

  const backups = useMemo(
    () => sortBackupsNewestFirst(backupsQuery.data ?? []),
    [backupsQuery.data],
  );

  const matchedRequestedBackup = useMemo(
    () =>
      requestedBackupId
        ? (backups.find((backup) => backup.id === requestedBackupId) ?? null)
        : null,
    [backups, requestedBackupId],
  );

  const missingBackupId =
    !backupsQuery.isPending &&
    !backupsQuery.isError &&
    requestedBackupId !== null &&
    matchedRequestedBackup === null
      ? requestedBackupId
      : null;

  const selectedBackup: BackupSummary | null = useMemo(() => {
    if (matchedRequestedBackup) return matchedRequestedBackup;
    if (selectedId) {
      const existing = backups.find((backup) => backup.id === selectedId);
      if (existing) return existing;
    }
    return backups[0] ?? null;
  }, [backups, matchedRequestedBackup, selectedId]);

  const highlightedBackupId = matchedRequestedBackup?.id ?? null;

  useEffect(() => {
    if (!highlightedBackupId) return;
    const node = itemRefs.current.get(highlightedBackupId);
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [highlightedBackupId]);

  function selectBackup(backupId: string) {
    setSelectedId(backupId);
    setPlanError(null);
    if (requestedBackupId !== backupId) {
      const next = new URLSearchParams(searchParams);
      next.set("backup", backupId);
      setSearchParams(next, { replace: true });
    }
  }

  function dismissMissingNotice() {
    const next = new URLSearchParams(searchParams);
    next.delete("backup");
    setSearchParams(next, { replace: true });
  }

  function handleListKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    let targetIndex: number | null = null;
    if (event.key === "ArrowDown") {
      targetIndex = (index + 1) % backups.length;
    } else if (event.key === "ArrowUp") {
      targetIndex = (index - 1 + backups.length) % backups.length;
    } else if (event.key === "Home") {
      targetIndex = 0;
    } else if (event.key === "End") {
      targetIndex = backups.length - 1;
    }
    if (targetIndex === null) return;

    event.preventDefault();
    const target = backups[targetIndex];
    if (!target) return;
    itemRefs.current.get(target.id)?.focus();
  }

  async function requestRestorePlan(backupId: string) {
    if (planRestore.isPending) return;
    setPlanError(null);
    try {
      const plan = await planRestore.mutateAsync(backupId);
      setPendingPlan({ backupId, plan });
    } catch (error) {
      setPendingPlan(null);
      setPlanError(getErrorMessage(error));
    }
  }

  const isPlanning = planRestore.isPending;

  return (
    <div className="backups-page">
      <header className="backups-header">
        <h1 className="page-title">{t("changes")}</h1>
        <p className="backups-intro">{t("backupsIntro")}</p>
      </header>

      {missingBackupId && (
        <Card className="backups-banner" data-tone="warning" role="status">
          <div className="backups-banner-body">
            <div>
              <p className="backups-banner-title">{t("backupsMissingTitle")}</p>
              <p className="backups-banner-message">
                {formatMessage("backupsMissingDescription", {
                  id: missingBackupId,
                })}
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            aria-label={t("backupsDismissNotice")}
            onClick={dismissMissingNotice}
          >
            {t("reviewDismiss")}
          </Button>
        </Card>
      )}

      {planError && (
        <Card className="backups-banner" data-tone="danger" role="alert">
          <div className="backups-banner-body">
            <Icon name="error" className="error-icon" />
            <div>
              <p className="backups-banner-title">
                {t("backupsPlanErrorTitle")}
              </p>
              <p className="backups-banner-message">{planError}</p>
            </div>
          </div>
          <Button
            variant="secondary"
            aria-label={t("backupsDismissError")}
            onClick={() => setPlanError(null)}
          >
            {t("reviewDismiss")}
          </Button>
        </Card>
      )}

      {backupsQuery.isPending ? (
        <Card className="backups-state">
          <Spinner />
        </Card>
      ) : backupsQuery.isError ? (
        <ErrorState
          title={t("backupsErrorTitle")}
          description={
            backupsQuery.error.message || t("backupsErrorDescription")
          }
          onRetry={() => void backupsQuery.refetch()}
        />
      ) : backups.length === 0 ? (
        <EmptyState
          title={t("backupsEmptyTitle")}
          description={t("backupsEmptyDescription")}
          icon={<Icon name="changes" />}
        />
      ) : (
        <div className="backups-layout">
          <section aria-labelledby={listHeadingId}>
            <h2 id={listHeadingId} className="backups-section-heading">
              {t("backupsListHeading")}
            </h2>
            <ul
              className="backups-list"
              // biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics when CSS removes markers.
              role="list"
              aria-label={t("backupsListLabel")}
            >
              {backups.map((backup, index) => {
                const isSelected = selectedBackup?.id === backup.id;
                const isHighlighted = highlightedBackupId === backup.id;
                const reason = getBackupReason(backup);
                const relativeDate = formatRelativeDate(backup.createdAt);
                const absoluteDate = formatAbsoluteDate(backup.createdAt);
                const visibleFiles = backup.files.slice(
                  0,
                  LIST_FILE_PREVIEW_LIMIT,
                );
                const hiddenFileCount =
                  backup.files.length - visibleFiles.length;

                return (
                  <li key={backup.id}>
                    <button
                      ref={(node) => {
                        if (node) itemRefs.current.set(backup.id, node);
                        else itemRefs.current.delete(backup.id);
                      }}
                      type="button"
                      className="backups-item-button"
                      aria-current={isSelected ? "true" : undefined}
                      data-selected={isSelected ? "true" : undefined}
                      data-highlighted={isHighlighted ? "true" : undefined}
                      onClick={() => selectBackup(backup.id)}
                      onKeyDown={(event) => handleListKeyDown(event, index)}
                    >
                      <span className="backups-item-top">
                        <span className="backups-item-reason">{reason}</span>
                        <span className="backups-count-pill">
                          {formatFileCount(backup.files.length)}
                        </span>
                      </span>
                      <time
                        className="backups-date"
                        dateTime={backup.createdAt}
                      >
                        <span className="backups-date-relative">
                          {relativeDate}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="backups-date-absolute">
                          {absoluteDate}
                        </span>
                      </time>
                      {visibleFiles.length > 0 && (
                        <span className="backups-item-files">
                          {visibleFiles.map((file) => (
                            <code key={file.path} className="backups-file-chip">
                              {file.path}
                            </code>
                          ))}
                          {hiddenFileCount > 0 && (
                            <span className="backups-file-more">
                              {formatMessage("backupsMoreFiles", {
                                count: hiddenFileCount,
                              })}
                            </span>
                          )}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {selectedBackup && (
            <BackupDetail
              backup={selectedBackup}
              isPlanning={isPlanning}
              onRestore={(backup) => {
                if (!pendingPlan) void requestRestorePlan(backup.id);
              }}
            />
          )}
        </div>
      )}

      {pendingPlan && (
        <ChangeReview
          plan={pendingPlan.plan}
          onApplied={() => {
            setPendingPlan(null);
            void backupsQuery.refetch();
          }}
          onCancel={() => setPendingPlan(null)}
          onRecalculate={() => void requestRestorePlan(pendingPlan.backupId)}
        />
      )}
    </div>
  );
}
