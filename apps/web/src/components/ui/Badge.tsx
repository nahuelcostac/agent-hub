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

export function Badge({ status }: { status: BadgeStatus }) {
  return (
    <span className="badge" data-status={status}>
      {t(statusLabels[status])}
    </span>
  );
}
