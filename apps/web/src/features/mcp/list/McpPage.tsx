import type {
  CatalogMcpServer,
  ChangePlan,
  HarnessId,
  HarnessInfo,
} from "@agent-hub/contracts";
import * as Tooltip from "@radix-ui/react-tooltip";
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useState } from "react";
import { Link } from "react-router";
import {
  useHarnesses,
  useMcpServers,
  usePlanMcpImport,
  usePlanMcpRemove,
  usePlanMcpToggle,
} from "../../../api/hooks/index.js";
import { ChangeReview } from "../../../components/change-review/index.js";
import { Icon } from "../../../components/Icon.js";
import { SectionPlaceholder } from "../../../components/SectionPlaceholder.js";
import { Badge } from "../../../components/ui/Badge.js";
import { Button } from "../../../components/ui/Button.js";
import { Card } from "../../../components/ui/Card.js";
import { EmptyState } from "../../../components/ui/EmptyState.js";
import { ErrorState } from "../../../components/ui/ErrorState.js";
import { Spinner } from "../../../components/ui/Spinner.js";
import { Switch } from "../../../components/ui/Switch.js";
import { t } from "../../../i18n/index.js";
import {
  formatMessage,
  formatTransportSummary,
  getTransportLabel,
} from "./format.js";
import { RemoveServerDialog } from "./RemoveServerDialog.js";
import "./mcp-list.css";

interface PendingPlanState {
  plan: ChangePlan;
  recalculate: () => Promise<ChangePlan>;
  onApplied?: () => void;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return t("mcpListPlanErrorFallback");
}

function HarnessColumnHeader({ harness }: { harness: HarnessInfo }) {
  return (
    <th scope="col" className="mcp-col-harness">
      <div className="mcp-harness-header">
        <span>{harness.displayName}</span>
        {!harness.capabilities.mcp.disableInPlace && (
          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <button
                type="button"
                className="mcp-info-trigger"
                aria-label={formatMessage("mcpListDisableRemovesAria", {
                  harness: harness.displayName,
                })}
              >
                <svg
                  aria-hidden="true"
                  className="mcp-info-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 16v-4m0-4h.01" />
                </svg>
              </button>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content className="mcp-tooltip" sideOffset={6}>
                {formatMessage("mcpListDisableRemovesTooltip", {
                  harness: harness.displayName,
                })}
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        )}
        {!harness.installed && <Badge status="not-installed" />}
      </div>
    </th>
  );
}

function McpListView() {
  const harnessesQuery = useHarnesses();
  const serversQuery = useMcpServers();
  const planToggle = usePlanMcpToggle();
  const planRemove = usePlanMcpRemove();
  const planImport = usePlanMcpImport();

  const [selectedForImport, setSelectedForImport] = useState<Set<string>>(
    () => new Set(),
  );
  const [removingServer, setRemovingServer] = useState<CatalogMcpServer | null>(
    null,
  );
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [pendingPlan, setPendingPlan] = useState<PendingPlanState | null>(null);

  const isPlanning =
    planToggle.isPending || planRemove.isPending || planImport.isPending;

  const harnesses = harnessesQuery.data ?? [];
  const servers = serversQuery.data ?? [];
  const unmanagedServers = servers.filter((server) => !server.managed);
  const unmanagedNameSet = new Set(
    unmanagedServers.map((server) => server.name),
  );
  const selectedUnmanagedNames = unmanagedServers
    .filter((server) => selectedForImport.has(server.name))
    .map((server) => server.name);
  const allUnmanagedSelected =
    unmanagedServers.length > 0 &&
    selectedUnmanagedNames.length === unmanagedServers.length;
  const someUnmanagedSelected =
    selectedUnmanagedNames.length > 0 && !allUnmanagedSelected;

  function toggleServerSelection(name: string) {
    setSelectedForImport((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function toggleAllUnmanaged() {
    setSelectedForImport((current) => {
      if (allUnmanagedSelected) {
        const next = new Set(current);
        for (const name of unmanagedNameSet) next.delete(name);
        return next;
      }
      return new Set(unmanagedNameSet);
    });
  }

  async function handleToggle(
    name: string,
    harnessId: HarnessId,
    enabled: boolean,
  ) {
    if (isPlanning) return;
    setPlanError(null);
    const requestPlan = () =>
      planToggle.mutateAsync({ name, harnessId, enabled });
    try {
      const plan = await requestPlan();
      setPendingPlan({ plan, recalculate: requestPlan });
    } catch (error) {
      setPlanError(getErrorMessage(error));
    }
  }

  async function handleImport() {
    if (isPlanning || selectedUnmanagedNames.length === 0) return;
    const names = [...selectedUnmanagedNames];
    setPlanError(null);
    const requestPlan = () => planImport.mutateAsync({ names });
    try {
      const plan = await requestPlan();
      setPendingPlan({
        plan,
        recalculate: requestPlan,
        onApplied: () => {
          setSelectedForImport((current) => {
            const next = new Set(current);
            for (const name of names) next.delete(name);
            return next;
          });
        },
      });
    } catch (error) {
      setPlanError(getErrorMessage(error));
    }
  }

  async function handleRemoveConfirm(targetHarnesses?: HarnessId[]) {
    if (!removingServer || isPlanning) return;
    const name = removingServer.name;
    setRemoveError(null);
    const requestPlan = () =>
      planRemove.mutateAsync(
        targetHarnesses ? { name, harnesses: targetHarnesses } : { name },
      );
    try {
      const plan = await requestPlan();
      setRemovingServer(null);
      setPendingPlan({
        plan,
        recalculate: requestPlan,
        onApplied: () => {
          setSelectedForImport((current) => {
            if (!current.has(name)) return current;
            const next = new Set(current);
            next.delete(name);
            return next;
          });
        },
      });
    } catch (error) {
      setRemoveError(getErrorMessage(error));
    }
  }

  async function handleRecalculate() {
    if (!pendingPlan) return;
    setPlanError(null);
    try {
      const nextPlan = await pendingPlan.recalculate();
      setPendingPlan((current) =>
        current ? { ...current, plan: nextPlan } : null,
      );
    } catch (error) {
      setPendingPlan(null);
      setPlanError(getErrorMessage(error));
    }
  }

  const isLoading = harnessesQuery.isPending || serversQuery.isPending;
  const loadError = harnessesQuery.error ?? serversQuery.error;

  return (
    <Tooltip.Provider delayDuration={200}>
      <div className="mcp-page-header">
        <h1 className="page-title">{t("mcp")}</h1>
        <Link className="button mcp-link-button" to="/mcp/new">
          {t("mcpListAddServer")}
        </Link>
      </div>

      {planError && (
        <Card className="mcp-plan-error" role="alert">
          <div className="mcp-plan-error-body">
            <Icon name="error" className="error-icon" />
            <div>
              <p className="mcp-plan-error-title">
                {t("mcpListPlanErrorTitle")}
              </p>
              <p className="mcp-plan-error-message">{planError}</p>
            </div>
          </div>
          <Button
            variant="secondary"
            aria-label={t("mcpListDismissError")}
            onClick={() => setPlanError(null)}
          >
            {t("reviewDismiss")}
          </Button>
        </Card>
      )}

      {isLoading ? (
        <Card className="mcp-list-state">
          <Spinner />
        </Card>
      ) : loadError ? (
        <ErrorState
          title={t("mcpListErrorTitle")}
          description={loadError.message || t("mcpListErrorDescription")}
          onRetry={() => {
            void harnessesQuery.refetch();
            void serversQuery.refetch();
          }}
        />
      ) : servers.length === 0 ? (
        <EmptyState
          title={t("mcpEmptyTitle")}
          description={t("mcpEmptyDescription")}
          icon={<Icon name="mcp" />}
          action={
            <Link className="button mcp-link-button" to="/mcp/new">
              {t("mcpListAddServer")}
            </Link>
          }
        />
      ) : (
        <>
          {unmanagedServers.length > 0 && (
            <Card className="mcp-import-bar">
              <p className="mcp-import-hint">{t("mcpListImportHint")}</p>
              <Button
                variant="secondary"
                disabled={selectedUnmanagedNames.length === 0 || isPlanning}
                onClick={() => void handleImport()}
              >
                {selectedUnmanagedNames.length > 0
                  ? formatMessage("mcpListImportSelected", {
                      count: selectedUnmanagedNames.length,
                    })
                  : t("mcpListImportButton")}
              </Button>
            </Card>
          )}

          <Card className="mcp-table-card">
            <table className="mcp-table">
              <caption className="mcp-sr-only">
                {t("mcpListTableCaption")}
              </caption>
              <thead>
                <tr>
                  {unmanagedServers.length > 0 && (
                    <th scope="col" className="mcp-col-select">
                      <input
                        type="checkbox"
                        className="mcp-checkbox"
                        checked={allUnmanagedSelected}
                        ref={(element) => {
                          if (element) {
                            element.indeterminate = someUnmanagedSelected;
                          }
                        }}
                        aria-label={t("mcpListSelectAllExternal")}
                        disabled={isPlanning}
                        onChange={toggleAllUnmanaged}
                      />
                    </th>
                  )}
                  <th scope="col">{t("mcpListColumnServer")}</th>
                  {harnesses.map((harness) => (
                    <HarnessColumnHeader key={harness.id} harness={harness} />
                  ))}
                  <th scope="col" className="mcp-col-actions">
                    {t("mcpListColumnActions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {servers.map((entry) => {
                  const summary = formatTransportSummary(
                    entry.server.transport,
                  );
                  const transportLabel = getTransportLabel(
                    entry.server.transport,
                  );
                  return (
                    <tr key={entry.name}>
                      {unmanagedServers.length > 0 && (
                        <td className="mcp-col-select">
                          {!entry.managed && (
                            <input
                              type="checkbox"
                              className="mcp-checkbox"
                              checked={selectedForImport.has(entry.name)}
                              aria-label={formatMessage(
                                "mcpListSelectServerForImport",
                                { server: entry.name },
                              )}
                              disabled={isPlanning}
                              onChange={() => toggleServerSelection(entry.name)}
                            />
                          )}
                        </td>
                      )}
                      <td>
                        <div className="mcp-server-cell">
                          <div className="mcp-server-header">
                            <span className="mcp-server-name">
                              {entry.name}
                            </span>
                            <Badge
                              status={entry.managed ? "managed" : "external"}
                            />
                            <span className="badge mcp-transport-badge">
                              {transportLabel}
                            </span>
                            {entry.conflicts.length > 0 && (
                              <Badge status="conflict" />
                            )}
                          </div>
                          {entry.server.description && (
                            <p className="mcp-server-description">
                              {entry.server.description}
                            </p>
                          )}
                          <div>
                            <code className="mcp-server-summary">
                              {summary}
                            </code>
                          </div>
                          {entry.conflicts.length > 0 && (
                            <ul
                              className="mcp-conflicts"
                              aria-label={t("mcpListConflictsLabel")}
                            >
                              {entry.conflicts.map((conflict, index) => (
                                // biome-ignore lint/suspicious/noArrayIndexKey: Diagnostics have no stable unique id.
                                <li key={index}>{conflict.message}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </td>
                      {harnesses.map((harness) => {
                        const state =
                          entry.harnesses[harness.id]?.state ?? "absent";
                        const supportsTransport =
                          harness.capabilities.mcp.transports.includes(
                            entry.server.transport.type,
                          );
                        const switchDisabled =
                          isPlanning ||
                          !harness.installed ||
                          !supportsTransport;
                        const stateLabel = !harness.installed
                          ? t("mcpListHarnessNotInstalled")
                          : !supportsTransport
                            ? t("mcpListUnsupportedTransport")
                            : state === "enabled"
                              ? t("mcpListStateEnabled")
                              : state === "disabled"
                                ? t("mcpListStateDisabled")
                                : t("mcpListStateAbsent");
                        return (
                          <td key={harness.id} className="mcp-col-harness">
                            <div className="mcp-switch-cell">
                              <Switch
                                checked={state === "enabled"}
                                disabled={switchDisabled}
                                aria-label={formatMessage(
                                  "mcpListToggleServer",
                                  {
                                    server: entry.name,
                                    harness: harness.displayName,
                                  },
                                )}
                                onCheckedChange={(nextChecked) =>
                                  void handleToggle(
                                    entry.name,
                                    harness.id,
                                    nextChecked,
                                  )
                                }
                              />
                              <span className="mcp-cell-state">
                                {stateLabel}
                              </span>
                            </div>
                          </td>
                        );
                      })}
                      <td className="mcp-col-actions">
                        <div className="mcp-actions">
                          <Link
                            className="button mcp-link-button"
                            data-variant="secondary"
                            to={`/mcp/${encodeURIComponent(entry.name)}/edit`}
                            aria-label={formatMessage("mcpListEditServer", {
                              server: entry.name,
                            })}
                          >
                            {t("mcpListEdit")}
                          </Link>
                          <Button
                            variant="secondary"
                            disabled={isPlanning}
                            aria-label={formatMessage("mcpListRemoveServer", {
                              server: entry.name,
                            })}
                            onClick={() => {
                              setRemoveError(null);
                              setRemovingServer(entry);
                            }}
                          >
                            {t("mcpListRemove")}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {removingServer && (
        <RemoveServerDialog
          key={removingServer.name}
          server={removingServer}
          harnesses={harnesses}
          isPending={planRemove.isPending}
          error={removeError}
          onCancel={() => {
            setRemovingServer(null);
            setRemoveError(null);
          }}
          onConfirm={(targetHarnesses) =>
            void handleRemoveConfirm(targetHarnesses)
          }
        />
      )}

      {pendingPlan && (
        <ChangeReview
          plan={pendingPlan.plan}
          onApplied={() => {
            pendingPlan.onApplied?.();
            setPendingPlan(null);
          }}
          onCancel={() => setPendingPlan(null)}
          onRecalculate={() => void handleRecalculate()}
        />
      )}
    </Tooltip.Provider>
  );
}

export default function McpPage() {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient) {
    return (
      <SectionPlaceholder
        title={t("mcp")}
        emptyTitle={t("mcpEmptyTitle")}
        description={t("mcpEmptyDescription")}
        icon="mcp"
      />
    );
  }
  return <McpListView />;
}
