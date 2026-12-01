import type { AgentHubError } from "@agent-hub/contracts";
import * as Tabs from "@radix-ui/react-tabs";
import { type FormEvent, type RefObject, useId, useState } from "react";
import { Button } from "../../../components/ui/Button.js";
import { Card } from "../../../components/ui/Card.js";
import { ErrorState } from "../../../components/ui/ErrorState.js";
import { Spinner } from "../../../components/ui/Spinner.js";
import { type MessageKey, t } from "../../../i18n/index.js";
import {
  describeInspectError,
  type LocalInstallMode,
  type SourceKind,
  validateGithubInput,
  validateLocalPath,
} from "./validation.js";

export interface SourceStepProps {
  headingRef: RefObject<HTMLHeadingElement | null>;
  sourceKind: SourceKind;
  githubInput: string;
  localPath: string;
  localMode: LocalInstallMode;
  inspecting: boolean;
  inspectError: AgentHubError | null;
  onSourceKindChange: (kind: SourceKind) => void;
  onGithubInputChange: (value: string) => void;
  onLocalPathChange: (value: string) => void;
  onLocalModeChange: (mode: LocalInstallMode) => void;
  onInspect: (
    request:
      | { kind: "github"; input: string }
      | { kind: "local"; path: string },
  ) => void;
}

export function SourceStep({
  headingRef,
  sourceKind,
  githubInput,
  localPath,
  localMode,
  inspecting,
  inspectError,
  onSourceKindChange,
  onGithubInputChange,
  onLocalPathChange,
  onLocalModeChange,
  onInspect,
}: SourceStepProps) {
  const [githubErrorKey, setGithubErrorKey] = useState<MessageKey | null>(null);
  const [localErrorKey, setLocalErrorKey] = useState<MessageKey | null>(null);

  const githubInputId = useId();
  const githubHintId = useId();
  const githubErrorId = useId();
  const localInputId = useId();
  const localHintId = useId();
  const localErrorId = useId();

  function submitGithub() {
    const result = validateGithubInput(githubInput);
    if (!result.ok) {
      setGithubErrorKey(result.errorKey);
      return;
    }
    setGithubErrorKey(null);
    onInspect({ kind: "github", input: result.value });
  }

  function submitLocal() {
    const result = validateLocalPath(localPath);
    if (!result.ok) {
      setLocalErrorKey(result.errorKey);
      return;
    }
    setLocalErrorKey(null);
    onInspect({ kind: "local", path: result.value });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inspecting) return;
    if (sourceKind === "github") {
      submitGithub();
    } else {
      submitLocal();
    }
  }

  const errorDetails = inspectError
    ? describeInspectError(inspectError, sourceKind)
    : null;

  return (
    <Card className="skill-install-panel">
      <header className="skill-install-panel-header">
        <h2 ref={headingRef} tabIndex={-1} className="skill-install-heading">
          {t("skillInstallSourceHeading")}
        </h2>
        <p className="skill-install-description">
          {t("skillInstallSourceDescription")}
        </p>
      </header>

      <Tabs.Root
        value={sourceKind}
        onValueChange={(value) => {
          setGithubErrorKey(null);
          setLocalErrorKey(null);
          onSourceKindChange(value as SourceKind);
        }}
      >
        <Tabs.List
          className="skill-install-tabs"
          aria-label={t("skillInstallSourceTabs")}
        >
          <Tabs.Trigger value="github" disabled={inspecting}>
            {t("skillInstallTabGithub")}
          </Tabs.Trigger>
          <Tabs.Trigger value="local" disabled={inspecting}>
            {t("skillInstallTabLocal")}
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="github" className="skill-install-tab-panel">
          <form
            className="skill-install-form"
            onSubmit={handleSubmit}
            noValidate
          >
            <div className="skill-install-field">
              <label htmlFor={githubInputId}>
                {t("skillInstallGithubLabel")}
              </label>
              <input
                id={githubInputId}
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder={t("skillInstallGithubPlaceholder")}
                value={githubInput}
                disabled={inspecting}
                aria-invalid={githubErrorKey ? true : undefined}
                aria-describedby={
                  githubErrorKey
                    ? `${githubErrorId} ${githubHintId}`
                    : githubHintId
                }
                onChange={(event) => {
                  onGithubInputChange(event.target.value);
                  if (githubErrorKey) setGithubErrorKey(null);
                }}
              />
              {githubErrorKey && (
                <p
                  id={githubErrorId}
                  className="skill-install-field-error"
                  role="alert"
                >
                  {t(githubErrorKey)}
                </p>
              )}
              <p id={githubHintId} className="skill-install-hint">
                {t("skillInstallGithubHint")}
              </p>
            </div>

            <div className="skill-install-actions">
              <Button type="submit" disabled={inspecting}>
                {t("skillInstallInspectAction")}
              </Button>
              {inspecting && (
                <Spinner label={t("skillInstallInspectingGithub")} />
              )}
            </div>
          </form>
        </Tabs.Content>

        <Tabs.Content value="local" className="skill-install-tab-panel">
          <form
            className="skill-install-form"
            onSubmit={handleSubmit}
            noValidate
          >
            <div className="skill-install-field">
              <label htmlFor={localInputId}>
                {t("skillInstallLocalLabel")}
              </label>
              <input
                id={localInputId}
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder={t("skillInstallLocalPlaceholder")}
                value={localPath}
                disabled={inspecting}
                aria-invalid={localErrorKey ? true : undefined}
                aria-describedby={
                  localErrorKey ? `${localErrorId} ${localHintId}` : localHintId
                }
                onChange={(event) => {
                  onLocalPathChange(event.target.value);
                  if (localErrorKey) setLocalErrorKey(null);
                }}
              />
              {localErrorKey && (
                <p
                  id={localErrorId}
                  className="skill-install-field-error"
                  role="alert"
                >
                  {t(localErrorKey)}
                </p>
              )}
              <p id={localHintId} className="skill-install-hint">
                {t("skillInstallLocalHint")}
              </p>
            </div>

            <fieldset
              className="skill-install-mode-group"
              disabled={inspecting}
            >
              <legend>{t("skillInstallLocalModeLegend")}</legend>
              <div className="skill-install-mode-options">
                <label
                  className="skill-install-mode-card"
                  data-selected={localMode === "copy" || undefined}
                >
                  <input
                    type="radio"
                    name="skill-install-local-mode"
                    value="copy"
                    checked={localMode === "copy"}
                    onChange={() => onLocalModeChange("copy")}
                  />
                  <span className="skill-install-mode-text">
                    <strong>{t("skillInstallModeCopy")}</strong>
                    <span>{t("skillInstallModeCopyDescription")}</span>
                  </span>
                </label>

                <label
                  className="skill-install-mode-card"
                  data-selected={localMode === "link" || undefined}
                >
                  <input
                    type="radio"
                    name="skill-install-local-mode"
                    value="link"
                    checked={localMode === "link"}
                    onChange={() => onLocalModeChange("link")}
                  />
                  <span className="skill-install-mode-text">
                    <strong>{t("skillInstallModeLink")}</strong>
                    <span>{t("skillInstallModeLinkDescription")}</span>
                  </span>
                </label>
              </div>
            </fieldset>

            <div className="skill-install-actions">
              <Button type="submit" disabled={inspecting}>
                {t("skillInstallInspectAction")}
              </Button>
              {inspecting && (
                <Spinner label={t("skillInstallInspectingLocal")} />
              )}
            </div>
          </form>
        </Tabs.Content>
      </Tabs.Root>

      {errorDetails && !inspecting && (
        <div className="skill-install-error-wrap">
          <ErrorState
            title={errorDetails.title}
            description={errorDetails.description}
            onRetry={sourceKind === "github" ? submitGithub : submitLocal}
          />
          {inspectError?.diagnostics && inspectError.diagnostics.length > 0 && (
            <ul className="skill-install-diagnostics">
              {inspectError.diagnostics.map((diagnostic, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: Diagnostics do not carry unique ids.
                <li key={index} data-severity={diagnostic.severity}>
                  <p>{diagnostic.message}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
