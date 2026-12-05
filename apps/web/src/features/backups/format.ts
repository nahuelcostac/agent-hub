import type { BackupSummary } from "@agent-hub/contracts";
import { t } from "../../i18n/index.js";
import type { messages } from "./messages.js";

export type BackupsMessageKey = keyof typeof messages;

const relativeFormatter = new Intl.RelativeTimeFormat("en", {
  numeric: "auto",
});

const absoluteFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3_600;
const SECONDS_PER_DAY = 86_400;
const DAYS_PER_MONTH = 30;
const DAYS_PER_YEAR = 365;
const MONTH_YEAR_THRESHOLD_DAYS = 345;

export function formatMessage(
  key: BackupsMessageKey,
  values: Record<string, string | number>,
): string {
  return t(key).replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}

export function sortBackupsNewestFirst(
  backups: readonly BackupSummary[],
): BackupSummary[] {
  return [...backups].sort((a, b) => {
    const timeA = Date.parse(a.createdAt);
    const timeB = Date.parse(b.createdAt);
    const validA = !Number.isNaN(timeA);
    const validB = !Number.isNaN(timeB);
    if (validA && validB) return timeB - timeA;
    if (validB) return 1;
    if (validA) return -1;
    return 0;
  });
}

export function formatRelativeDate(
  isoDate: string,
  now: number = Date.now(),
): string {
  const timestamp = Date.parse(isoDate);
  if (Number.isNaN(timestamp)) return isoDate;

  const diffSeconds = (timestamp - now) / 1000;
  const absSeconds = Math.abs(diffSeconds);

  if (absSeconds < SECONDS_PER_MINUTE) {
    return relativeFormatter.format(Math.trunc(diffSeconds), "second");
  }

  const absMinutes = absSeconds / SECONDS_PER_MINUTE;
  if (absMinutes < 60) {
    return relativeFormatter.format(
      Math.round(diffSeconds / SECONDS_PER_MINUTE),
      "minute",
    );
  }

  const absHours = absSeconds / SECONDS_PER_HOUR;
  if (absHours < 24) {
    return relativeFormatter.format(
      Math.round(diffSeconds / SECONDS_PER_HOUR),
      "hour",
    );
  }

  const absDays = absSeconds / SECONDS_PER_DAY;
  if (absDays < DAYS_PER_MONTH) {
    return relativeFormatter.format(
      Math.round(diffSeconds / SECONDS_PER_DAY),
      "day",
    );
  }

  if (absDays < MONTH_YEAR_THRESHOLD_DAYS) {
    return relativeFormatter.format(
      Math.round(diffSeconds / (DAYS_PER_MONTH * SECONDS_PER_DAY)),
      "month",
    );
  }

  return relativeFormatter.format(
    Math.round(diffSeconds / (DAYS_PER_YEAR * SECONDS_PER_DAY)),
    "year",
  );
}

export function formatAbsoluteDate(isoDate: string): string {
  const timestamp = Date.parse(isoDate);
  if (Number.isNaN(timestamp)) return isoDate;
  return absoluteFormatter.format(new Date(timestamp));
}

export function formatFileCount(count: number): string {
  if (count === 1) return t("backupsSingleFileCount");
  return formatMessage("backupsMultipleFilesCount", { count });
}

export function getFileKindLabel(
  kind: BackupSummary["files"][number]["kind"],
): string {
  switch (kind) {
    case "file":
      return t("backupsKindFile");
    case "symlink":
      return t("backupsKindSymlink");
    case "dir":
      return t("backupsKindDir");
  }
}

export function getFileStatusLabel(existed: boolean): string {
  return t(existed ? "backupsStatusExisted" : "backupsStatusCreated");
}

export function getBackupReason(backup: BackupSummary): string {
  const trimmed = backup.reason.trim();
  return trimmed.length > 0 ? trimmed : t("backupsDefaultReason");
}
