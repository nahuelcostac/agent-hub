import { t } from "../../i18n/index.js";

export function Spinner({ label = t("loading") }: { label?: string }) {
  return (
    <span className="spinner" role="status">
      <span className="spinner-ring" aria-hidden="true" />
      {label}
    </span>
  );
}
