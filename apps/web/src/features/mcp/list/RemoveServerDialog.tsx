import type {
  CatalogMcpServer,
  HarnessId,
  HarnessInfo,
} from "@agent-hub/contracts";
import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { Button } from "../../../components/ui/Button.js";
import { t } from "../../../i18n/index.js";
import { formatMessage } from "./format.js";

export interface RemoveServerDialogProps {
  server: CatalogMcpServer;
  harnesses: HarnessInfo[];
  isPending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (harnesses?: HarnessId[]) => void;
}

type RemovalScope = "all" | "selected";

export function RemoveServerDialog({
  server,
  harnesses,
  isPending,
  error,
  onCancel,
  onConfirm,
}: RemoveServerDialogProps) {
  const presentHarnesses = harnesses.filter(
    (harness) => (server.harnesses[harness.id]?.state ?? "absent") !== "absent",
  );
  const [scope, setScope] = useState<RemovalScope>("all");
  const [selectedHarnesses, setSelectedHarnesses] = useState<Set<HarnessId>>(
    () => (presentHarnesses[0] ? new Set([presentHarnesses[0].id]) : new Set()),
  );

  function toggleHarness(id: HarnessId) {
    setSelectedHarnesses((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleConfirm() {
    if (isPending) return;
    if (scope === "all") {
      onConfirm(undefined);
      return;
    }
    const chosen = presentHarnesses
      .filter((harness) => selectedHarnesses.has(harness.id))
      .map((harness) => harness.id);
    if (chosen.length === 0) return;
    onConfirm(chosen);
  }

  const canConfirm =
    !isPending && (scope === "all" || selectedHarnesses.size > 0);

  return (
    <Dialog.Root
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isPending) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="mcp-remove-overlay" />
        <Dialog.Content className="mcp-remove-dialog card">
          <div>
            <Dialog.Title className="mcp-remove-title">
              {formatMessage("mcpListRemoveDialogTitle", {
                server: server.name,
              })}
            </Dialog.Title>
            <Dialog.Description className="state-description">
              {t("mcpListRemoveDialogDescription")}
            </Dialog.Description>
          </div>

          <fieldset className="mcp-remove-fieldset">
            <legend className="mcp-remove-legend">
              {t("mcpListRemoveScopeLegend")}
            </legend>

            <label className="mcp-remove-option">
              <input
                type="radio"
                name="mcp-remove-scope"
                value="all"
                checked={scope === "all"}
                disabled={isPending}
                onChange={() => setScope("all")}
              />
              <span>
                <span className="mcp-remove-option-title">
                  {t(
                    server.managed
                      ? "mcpListRemoveAllLabel"
                      : "mcpListRemoveAllExternalLabel",
                  )}
                </span>
                <span className="mcp-remove-option-desc">
                  {t(
                    server.managed
                      ? "mcpListRemoveAllDescription"
                      : "mcpListRemoveAllExternalDescription",
                  )}
                </span>
              </span>
            </label>

            {presentHarnesses.length > 0 && (
              <>
                <label className="mcp-remove-option">
                  <input
                    type="radio"
                    name="mcp-remove-scope"
                    value="selected"
                    checked={scope === "selected"}
                    disabled={isPending}
                    onChange={() => setScope("selected")}
                  />
                  <span>
                    <span className="mcp-remove-option-title">
                      {t("mcpListRemoveSelectedLabel")}
                    </span>
                    <span className="mcp-remove-option-desc">
                      {t("mcpListRemoveSelectedDescription")}
                    </span>
                  </span>
                </label>

                {scope === "selected" && (
                  <div className="mcp-remove-tools">
                    <p className="mcp-remove-tools-prompt">
                      {t("mcpListRemoveSelectToolsPrompt")}
                    </p>
                    {presentHarnesses.map((harness) => (
                      <label key={harness.id} className="mcp-remove-tool-item">
                        <input
                          type="checkbox"
                          className="mcp-checkbox"
                          checked={selectedHarnesses.has(harness.id)}
                          disabled={isPending}
                          onChange={() => toggleHarness(harness.id)}
                        />
                        <span>{harness.displayName}</span>
                      </label>
                    ))}
                  </div>
                )}
              </>
            )}
          </fieldset>

          {error && (
            <p className="mcp-remove-error" role="alert">
              {error}
            </p>
          )}

          <div className="mcp-remove-actions">
            <Dialog.Close asChild>
              <Button variant="secondary" disabled={isPending}>
                {t("mcpListRemoveCancel")}
              </Button>
            </Dialog.Close>
            <Button disabled={!canConfirm} onClick={handleConfirm}>
              {t(isPending ? "mcpListRemovePlanning" : "mcpListRemoveConfirm")}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
