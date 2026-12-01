import type {
  ApplyResult,
  ChangePlan,
  HarnessId,
  PlannedOperation,
  Severity,
} from "@agent-hub/contracts";
import * as Dialog from "@radix-ui/react-dialog";
import { useId, useRef, useState } from "react";
import { useApplyPlan } from "../../api/hooks/index.js";
import { type MessageKey, t } from "../../i18n/index.js";
import { Button } from "../ui/Button.js";
import { showBackupToast } from "./backup-toast.js";
import { FileChangeRow } from "./FileChangeRow.js";
import "./change-review.css";

export interface ChangeReviewProps {
  plan: ChangePlan;
  onApplied: (result: ApplyResult) => void;
  onCancel: () => void;
  onRecalculate?: () => void;
}

const severityLabels = {
  error: "reviewError",
  warning: "reviewWarning",
  info: "reviewInfo",
} as const satisfies Record<Severity, MessageKey>;

function harnessName(id?: HarnessId) {
  if (id === "codex") return t("reviewCodex");
  if (id === "claude-code") return t("reviewClaudeCode");
  return id ?? t("reviewGeneral");
}

export function ChangeReview(props: ChangeReviewProps) {
  return <ReviewDialog key={props.plan.id} {...props} />;
}

function ReviewDialog({
  plan,
  onApplied,
  onCancel,
  onRecalculate,
}: ChangeReviewProps) {
  const [open, setOpen] = useState(true);
  const opener = useRef<HTMLElement | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const applying = useRef(false);
  const apply = useApplyPlan();
  const feedbackId = useId();
  const blocked =
    plan.blocking ||
    plan.diagnostics.some(({ severity }) => severity === "error");
  const errorCode = apply.error?.code;
  const needsRecalculation =
    errorCode === "PLAN_STALE" || errorCode === "PLAN_EXPIRED";
  const errorMessage =
    errorCode === "PLAN_STALE"
      ? "reviewStale"
      : errorCode === "PLAN_EXPIRED"
        ? "reviewExpired"
        : "reviewApplyError";
  const operations = new Map<HarnessId | undefined, PlannedOperation[]>();
  for (const operation of plan.operations) {
    const group = operations.get(operation.harnessId);
    if (group) group.push(operation);
    else operations.set(operation.harnessId, [operation]);
  }

  function applyPlan() {
    if (applying.current || blocked || needsRecalculation) return;
    applying.current = true;
    apply.mutate(plan.id, {
      onSuccess(result) {
        setOpen(false);
        showBackupToast(result.backupId, opener.current);
        onApplied(result);
      },
      onError() {
        applying.current = false;
      },
    });
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen || applying.current) return;
        setOpen(false);
        onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="change-review-overlay" />
        <Dialog.Content
          className="change-review card"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (document.activeElement instanceof HTMLElement) {
              opener.current = document.activeElement;
            }
            title.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (opener.current?.isConnected) opener.current.focus();
          }}
          onPointerDownOutside={(event) => event.preventDefault()}
        >
          <header className="change-review-header">
            <Dialog.Title ref={title} tabIndex={-1}>
              {t("reviewTitle")}
            </Dialog.Title>
            <Dialog.Description>{t("reviewDescription")}</Dialog.Description>
          </header>

          <div className="change-review-body">
            {operations.size > 0 && (
              <section>
                <h3>{t("reviewOperations")}</h3>
                <div className="change-review-groups">
                  {Array.from(operations, ([harnessId, items]) => (
                    <div key={harnessId ?? ""}>
                      <h4>{harnessName(harnessId)}</h4>
                      <ul className="change-review-operations">
                        {items.map(({ summary }, index) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: An immutable plan can contain identical summaries.
                          <li key={index}>{summary}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section>
              <h3>{t("reviewFiles")}</h3>
              {plan.changes.length === 0 ? (
                <p>{t("reviewNoFiles")}</p>
              ) : (
                // biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics when CSS removes markers.
                <ul className="change-review-files" role="list">
                  {plan.changes.map((change) => (
                    <FileChangeRow key={change.path} change={change} />
                  ))}
                </ul>
              )}
            </section>

            {plan.diagnostics.length > 0 && (
              <section>
                <h3>{t("reviewDiagnostics")}</h3>
                {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics when CSS removes markers. */}
                <ul className="change-review-diagnostics" role="list">
                  {plan.diagnostics.map((diagnostic, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: Diagnostics are an immutable list with no unique identifier.
                    <li key={index} data-severity={diagnostic.severity}>
                      <strong>{t(severityLabels[diagnostic.severity])}</strong>
                      <p>{diagnostic.message}</p>
                      {(diagnostic.harnessId ||
                        diagnostic.path ||
                        diagnostic.field) && (
                        <p className="change-review-context">
                          {[
                            diagnostic.harnessId &&
                              harnessName(diagnostic.harnessId),
                            diagnostic.path,
                            diagnostic.field,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <footer className="change-review-footer">
            <div id={feedbackId} className="change-review-feedback">
              {blocked && <p>{t("reviewBlocked")}</p>}
              {apply.isError && <p role="alert">{t(errorMessage)}</p>}
            </div>
            <div className="change-review-footer-row">
              <p>{t("reviewBackupNote")}</p>
              <div className="change-review-actions">
                <Dialog.Close asChild>
                  <Button variant="secondary" aria-disabled={apply.isPending}>
                    {t("reviewCancel")}
                  </Button>
                </Dialog.Close>
                {needsRecalculation && onRecalculate && (
                  <Button onClick={onRecalculate}>
                    {t("reviewRecalculate")}
                  </Button>
                )}
                <Button
                  disabled={blocked || needsRecalculation}
                  aria-disabled={apply.isPending || undefined}
                  aria-describedby={
                    blocked || apply.isError ? feedbackId : undefined
                  }
                  onClick={applyPlan}
                >
                  {t(apply.isPending ? "reviewApplying" : "reviewApply")}
                </Button>
              </div>
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
