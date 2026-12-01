import type {
  CatalogMcpServer,
  ChangePlan,
  HarnessInfo,
} from "@agent-hub/contracts";
import { type FormEvent, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  useHarnesses,
  useMcpServers,
  usePlanMcpUpsert,
} from "../../../api/hooks/index.js";
import { ChangeReview } from "../../../components/change-review/index.js";
import { Button } from "../../../components/ui/Button.js";
import { ErrorState } from "../../../components/ui/ErrorState.js";
import { Spinner } from "../../../components/ui/Spinner.js";
import { type MessageKey, t } from "../../../i18n/index.js";
import { TextField, ValueFields } from "./Fields.js";
import {
  createDraft,
  type Draft,
  type FieldErrors,
  validateDraft,
} from "./form-draft.js";
import "./mcp-form.css";

export default function McpFormPage() {
  const { name } = useParams();
  const harnesses = useHarnesses();
  const servers = useMcpServers();
  const entry = servers.data?.find((server) => server.name === name);

  return (
    <section className="mcp-form-page">
      <h1 className="page-title">
        {t(name === undefined ? "mcpFormCreate" : "mcpFormEdit")}
      </h1>
      {harnesses.data && servers.data ? (
        name !== undefined && !entry ? (
          <>
            <ErrorState
              title={t("mcpFormMissingTitle")}
              description={t("mcpFormMissingHelp")}
            />
            <CancelLink />
          </>
        ) : (
          <McpForm
            key={name === undefined ? "create" : `edit-${name}`}
            entry={entry}
            harnesses={harnesses.data}
            servers={servers.data}
          />
        )
      ) : harnesses.isError || servers.isError ? (
        <ErrorState
          title={t("mcpFormLoadError")}
          description={t("mcpFormLoadHelp")}
          onRetry={() => {
            if (harnesses.isError) void harnesses.refetch();
            if (servers.isError) void servers.refetch();
          }}
        />
      ) : (
        <Spinner />
      )}
    </section>
  );
}

function CancelLink() {
  return (
    <Link to="/mcp" className="button" data-variant="secondary">
      {t("mcpFormCancel")}
    </Link>
  );
}

interface McpFormProps {
  entry: CatalogMcpServer | undefined;
  harnesses: HarnessInfo[];
  servers: CatalogMcpServer[];
}

function McpForm({ entry, harnesses, servers }: McpFormProps) {
  const [draft, setDraft] = useState(() => createDraft(entry));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [plan, setPlan] = useState<ChangePlan>();
  const reviewButton = useRef<HTMLButtonElement>(null);
  const nextRowId = useRef(
    Math.max(draft.args.length, draft.env.length, draft.headers.length),
  );
  const planning = useRef(false);
  const planner = usePlanMcpUpsert();
  const navigate = useNavigate();

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function review() {
    if (planning.current) return;
    setPlan(undefined);
    planner.reset();
    const result = validateDraft(draft, entry !== undefined, servers);
    if (!result.request) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    planning.current = true;
    planner.mutate(result.request, {
      onSuccess: setPlan,
      onSettled: () => {
        planning.current = false;
      },
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    reviewButton.current?.focus();
    review();
  }

  const stdio = draft.type === "stdio";
  const record = stdio ? "env" : "headers";

  return (
    <>
      <form className="card mcp-form" onSubmit={submit} noValidate>
        <fieldset className="mcp-form-editor" disabled={planner.isPending}>
          <div className="mcp-form-basics">
            <TextField
              label="mcpFormName"
              error={errors.name}
              value={draft.name}
              readOnly={entry !== undefined}
              onChange={(event) => update("name", event.target.value)}
              required
            />
            <TextField
              label="mcpFormDescription"
              value={draft.description}
              onChange={(event) => update("description", event.target.value)}
            />
            <div className="mcp-form-field">
              <label htmlFor="mcp-form-transport">
                {t("mcpFormTransport")}
              </label>
              <select
                id="mcp-form-transport"
                value={draft.type}
                onChange={(event) =>
                  update(
                    "type",
                    event.target.value === "http" ? "http" : "stdio",
                  )
                }
              >
                <option value="stdio">{t("mcpFormStdio")}</option>
                <option value="http">{t("mcpFormHttp")}</option>
              </select>
            </div>
          </div>
          {stdio ? (
            <>
              <TextField
                label="mcpFormCommand"
                error={errors.command}
                value={draft.command}
                onChange={(event) => update("command", event.target.value)}
                required
              />
              <fieldset className="mcp-form-list">
                <legend>{t("mcpFormArguments")}</legend>
                {draft.args.map((arg) => (
                  <div className="mcp-form-argument" key={arg.id}>
                    <TextField
                      label="mcpFormArgument"
                      error={errors[`arg-${arg.id}`]}
                      hint={
                        arg.hidden && !arg.value
                          ? "mcpFormRedactedField"
                          : undefined
                      }
                      type={arg.hidden ? "password" : "text"}
                      value={arg.value}
                      onChange={(event) =>
                        update(
                          "args",
                          draft.args.map((item) =>
                            item.id === arg.id
                              ? { ...item, value: event.target.value }
                              : item,
                          ),
                        )
                      }
                    />
                    <Button
                      variant="secondary"
                      onClick={() =>
                        update(
                          "args",
                          draft.args.filter((item) => item.id !== arg.id),
                        )
                      }
                    >
                      {t("mcpFormRemoveArgument")}
                    </Button>
                  </div>
                ))}
                <Button
                  variant="secondary"
                  onClick={() =>
                    update("args", [
                      ...draft.args,
                      { id: nextRowId.current++, value: "" },
                    ])
                  }
                >
                  {t("mcpFormAddArgument")}
                </Button>
              </fieldset>
              <TextField
                label="mcpFormCwd"
                value={draft.cwd}
                onChange={(event) => update("cwd", event.target.value)}
              />
            </>
          ) : (
            <>
              <TextField
                label="mcpFormUrl"
                error={errors.url}
                hint={
                  draft.urlHidden && !draft.url
                    ? "mcpFormRedactedField"
                    : undefined
                }
                type={draft.urlHidden ? "password" : "text"}
                inputMode="url"
                value={draft.url}
                onChange={(event) => update("url", event.target.value)}
                required
              />
              <TextField
                label="mcpFormBearer"
                value={draft.bearer}
                onChange={(event) => update("bearer", event.target.value)}
              />
            </>
          )}
          <ValueFields
            key={record}
            heading={stdio ? "mcpFormEnv" : "mcpFormHeaders"}
            keyLabel={stdio ? "mcpFormEnvKey" : "mcpFormHeader"}
            addLabel={stdio ? "mcpFormAddEnv" : "mcpFormAddHeader"}
            removeLabel={stdio ? "mcpFormRemoveEnv" : "mcpFormRemoveHeader"}
            rows={draft[record]}
            errors={errors}
            onAdd={() =>
              update(record, [
                ...draft[record],
                {
                  id: nextRowId.current++,
                  key: "",
                  mode: "literal",
                  value: "",
                },
              ])
            }
            onChange={(rows) => update(record, rows)}
          />
          <HarnessFields
            draft={draft}
            harnesses={harnesses}
            error={errors.targets}
            onToggle={(id, checked) => {
              const targets = { ...draft.targets };
              if (checked)
                targets[id] = {
                  enabled: entry?.harnesses[id]?.state !== "disabled",
                };
              else delete targets[id];
              update("targets", targets);
            }}
          />
        </fieldset>
        {Object.keys(errors).length > 0 && (
          <p className="mcp-form-error" role="alert">
            {t(errors.form ?? "mcpFormInvalid")}
          </p>
        )}
        {planner.isError && (
          <p className="mcp-form-error" role="alert">
            {t("mcpFormPlanError")}
          </p>
        )}
        <div className="mcp-form-actions">
          <CancelLink />
          <Button
            ref={reviewButton}
            type="submit"
            aria-disabled={planner.isPending || undefined}
          >
            {t(planner.isPending ? "mcpFormPlanning" : "mcpFormReview")}
          </Button>
        </div>
      </form>
      {plan && (
        <ChangeReview
          plan={plan}
          onApplied={() => navigate("/mcp")}
          onCancel={() => {
            setPlan(undefined);
            planner.reset();
          }}
          onRecalculate={review}
        />
      )}
    </>
  );
}

interface HarnessFieldsProps {
  draft: Draft;
  harnesses: HarnessInfo[];
  error: MessageKey | undefined;
  onToggle: (id: string, checked: boolean) => void;
}

function HarnessFields({
  draft,
  harnesses,
  error,
  onToggle,
}: HarnessFieldsProps) {
  return (
    <fieldset
      className="mcp-form-list"
      aria-describedby={error ? "mcp-form-target-error" : undefined}
    >
      <legend>{t("mcpFormHarnesses")}</legend>
      {harnesses.length === 0 && <p>{t("mcpFormNoHarnesses")}</p>}
      {harnesses.map((harness) => {
        const { id } = harness;
        const target = Object.hasOwn(draft.targets, id)
          ? draft.targets[id]
          : undefined;
        const warnings: MessageKey[] = [];
        if (!harness.capabilities.mcp.transports.includes(draft.type)) {
          warnings.push("mcpFormUnsupportedTransport");
        }
        if (target && draft.type === "stdio") {
          if (id === "claude-code" && draft.cwd.trim())
            warnings.push("mcpFormClaudeCwd");
          if (
            id === "codex" &&
            draft.env.some(
              (row) =>
                row.mode === "env" && row.value.trim() && row.key !== row.value,
            )
          ) {
            warnings.push("mcpFormCodexEnv");
          }
        }
        if (
          target &&
          id === "claude-code" &&
          draft.type === "http" &&
          draft.bearer.trim() &&
          draft.headers.some(({ key }) => /^authorization$/i.test(key))
        ) {
          warnings.push("mcpFormAuthorizationConflict");
        }
        const warningId = `mcp-form-warnings-${id}`;
        return (
          <div key={id}>
            <label className="mcp-form-harness">
              <input
                type="checkbox"
                checked={target !== undefined}
                disabled={!harness.installed && !target}
                aria-describedby={warnings.length > 0 ? warningId : undefined}
                onChange={(event) => onToggle(id, event.target.checked)}
              />
              <span>
                {harness.displayName}
                {target?.enabled === false && ` ${t("mcpFormDisabled")}`}
                {!harness.installed && ` ${t("mcpFormUnavailable")}`}
              </span>
            </label>
            {warnings.length > 0 && (
              <div id={warningId} className="mcp-form-warning" role="status">
                {warnings.map((warning) => (
                  <p key={warning}>{t(warning)}</p>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {error && (
        <p id="mcp-form-target-error" className="mcp-form-error">
          {t(error)}
        </p>
      )}
    </fieldset>
  );
}
