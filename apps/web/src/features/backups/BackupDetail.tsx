import type { BackupSummary } from "@agent-hub/contracts";
import { useId } from "react";
import { Button } from "../../components/ui/Button.js";
import { Card } from "../../components/ui/Card.js";
import { t } from "../../i18n/index.js";
import {
  formatAbsoluteDate,
  formatFileCount,
  formatRelativeDate,
  getBackupReason,
  getFileKindLabel,
  getFileStatusLabel,
} from "./format.js";

export interface BackupDetailProps {
  backup: BackupSummary;
  isPlanning: boolean;
  onRestore: (backup: BackupSummary) => void;
}

export function BackupDetail({
  backup,
  isPlanning,
  onRestore,
}: BackupDetailProps) {
  const headingId = useId();
  const reason = getBackupReason(backup);
  const relativeDate = formatRelativeDate(backup.createdAt);
  const absoluteDate = formatAbsoluteDate(backup.createdAt);

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="backups-section-heading">
        {t("backupsDetailHeading")}
      </h2>
      <Card className="backups-detail-card">
        <header className="backups-detail-header">
          <p className="backups-detail-title">{reason}</p>
          <time className="backups-date" dateTime={backup.createdAt}>
            <span className="backups-date-relative">{relativeDate}</span>
            <span aria-hidden="true">·</span>
            <span className="backups-date-absolute">{absoluteDate}</span>
          </time>
        </header>

        <dl className="backups-meta">
          <div className="backups-meta-row">
            <dt>{t("backupsFieldId")}</dt>
            <dd>
              <code className="backups-code">{backup.id}</code>
            </dd>
          </div>
          <div className="backups-meta-row">
            <dt>{t("backupsFieldCreated")}</dt>
            <dd>
              <time dateTime={backup.createdAt}>
                {absoluteDate} ({relativeDate})
              </time>
            </dd>
          </div>
          {backup.planId && (
            <div className="backups-meta-row">
              <dt>{t("backupsFieldPlan")}</dt>
              <dd>
                <code className="backups-code">{backup.planId}</code>
              </dd>
            </div>
          )}
        </dl>

        <div className="backups-detail-files-section">
          <h3 className="backups-detail-subheading">
            {t("backupsAffectedFilesHeading")} (
            {formatFileCount(backup.files.length)})
          </h3>
          {backup.files.length === 0 ? (
            <p className="backups-detail-empty-files">{t("backupsNoFiles")}</p>
          ) : (
            // biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics when CSS removes markers.
            <ul className="backups-detail-files" role="list">
              {backup.files.map((file) => (
                <li key={file.path} className="backups-detail-file">
                  <code className="backups-detail-file-path">{file.path}</code>
                  <div className="backups-detail-file-tags">
                    <span className="backups-file-kind">
                      {getFileKindLabel(file.kind)}
                    </span>
                    <span>{getFileStatusLabel(file.existed)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="backups-detail-actions">
          <div className="backups-restore-row">
            <Button disabled={isPlanning} onClick={() => onRestore(backup)}>
              {t(isPlanning ? "backupsRestoring" : "backupsRestore")}
            </Button>
          </div>
          <p className="backups-restore-hint">{t("backupsRestoreHint")}</p>
        </div>
      </Card>
    </section>
  );
}
