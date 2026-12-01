import { t } from "../../i18n/index.js";

const statusLabels = {
  enabled: "statusEnabled",
  disabled: "statusDisabled",
  "not-installed": "statusNotInstalled",
  managed: "statusManaged",
  external: "statusExternal",
  conflict: "statusConflict",
} as const;

export type BadgeStatus = keyof typeof statusLabels;

export interface BadgeProps {
  status: BadgeStatus;
  className?: string;
}

export function Badge({ status, className }: BadgeProps) {
  return (
    <span
      className={className ? `badge ${className}` : "badge"}
      data-status={status}
    >
      {t(statusLabels[status])}
    </span>
  );
}
