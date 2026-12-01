import { t } from "../../i18n/index.js";

export interface SpinnerProps {
  label?: string;
  className?: string;
}

export function Spinner({ label = t("loading"), className }: SpinnerProps) {
  return (
    <span
      className={className ? `spinner ${className}` : "spinner"}
      role="status"
    >
      <span className="spinner-ring" aria-hidden="true" />
      {label}
    </span>
  );
}
