import { createRoot } from "react-dom/client";
import { t } from "../../i18n/index.js";
import { Button } from "../ui/Button.js";

let dismissPrevious: (() => void) | undefined;

export function showBackupToast(
  backupId: string,
  returnFocus: HTMLElement | null,
) {
  dismissPrevious?.();
  const host = document.createElement("aside");
  host.className = "change-review-toast card";
  host.setAttribute("aria-label", t("reviewApplied"));
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  host.append(status);
  const actions = document.createElement("div");
  host.append(actions);
  document.body.append(host);

  const root = createRoot(actions);
  function dismiss() {
    const focusInside = host.contains(document.activeElement);
    root.unmount();
    host.remove();
    dismissPrevious = undefined;
    if (
      focusInside &&
      returnFocus instanceof HTMLElement &&
      returnFocus.isConnected
    ) {
      returnFocus.focus();
    }
  }

  dismissPrevious = dismiss;
  root.render(
    <>
      <a
        className="text-link"
        href={`/changes?${new URLSearchParams({ backup: backupId })}`}
      >
        {t("reviewViewBackup")} <bdi>{backupId}</bdi>
      </a>
      <Button variant="secondary" onClick={dismiss}>
        {t("reviewDismiss")}
      </Button>
    </>,
  );
  requestAnimationFrame(() => {
    status.textContent = t("reviewApplied");
  });
}
