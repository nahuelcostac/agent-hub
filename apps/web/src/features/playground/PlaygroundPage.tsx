import * as Dialog from "@radix-ui/react-dialog";
import * as Tabs from "@radix-ui/react-tabs";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useState } from "react";
import { Icon } from "../../components/Icon.js";
import { Badge, type BadgeStatus } from "../../components/ui/Badge.js";
import { Button } from "../../components/ui/Button.js";
import { Card } from "../../components/ui/Card.js";
import { EmptyState } from "../../components/ui/EmptyState.js";
import { ErrorState } from "../../components/ui/ErrorState.js";
import { Spinner } from "../../components/ui/Spinner.js";
import { Switch } from "../../components/ui/Switch.js";
import { t } from "../../i18n/index.js";
import "./playground.css";

const statuses: BadgeStatus[] = [
  "enabled",
  "disabled",
  "not-installed",
  "managed",
  "external",
  "conflict",
];

export default function PlaygroundPage() {
  const [exampleReset, setExampleReset] = useState(false);

  return (
    <>
      <h1 className="page-title">{t("playground")}</h1>
      <Tabs.Root defaultValue="controls">
        <Tabs.List
          className="playground-tabs"
          aria-label={t("playgroundExamples")}
        >
          <Tabs.Trigger value="controls">
            {t("playgroundControls")}
          </Tabs.Trigger>
          <Tabs.Trigger value="feedback">
            {t("playgroundFeedback")}
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="controls">
          <Card className="playground-card grid gap-5">
            <div className="flex flex-wrap gap-2">
              {statuses.map((status) => (
                <Badge key={status} status={status} />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-6">
              <div className="flex items-center gap-2">
                <Switch
                  id="playground-switch"
                  aria-label={t("playgroundSwitch")}
                />
                <label htmlFor="playground-switch">
                  {t("playgroundSwitch")}
                </label>
              </div>
              <Button variant="secondary">
                {t("playgroundSecondaryAction")}
              </Button>
              <Button disabled>{t("playgroundDisabledAction")}</Button>
              <Dialog.Root>
                <Tooltip.Provider>
                  <Tooltip.Root>
                    <Dialog.Trigger asChild>
                      <Tooltip.Trigger asChild>
                        <Button>{t("playgroundDialogAction")}</Button>
                      </Tooltip.Trigger>
                    </Dialog.Trigger>
                    <Tooltip.Portal>
                      <Tooltip.Content
                        className="playground-tooltip"
                        sideOffset={6}
                      >
                        {t("playgroundDialogTooltip")}
                      </Tooltip.Content>
                    </Tooltip.Portal>
                  </Tooltip.Root>
                </Tooltip.Provider>
                <Dialog.Portal>
                  <Dialog.Overlay className="playground-overlay" />
                  <Dialog.Content className="playground-dialog card">
                    <Dialog.Title className="state-title">
                      {t("playgroundDialogTitle")}
                    </Dialog.Title>
                    <Dialog.Description className="state-description">
                      {t("playgroundDialogDescription")}
                    </Dialog.Description>
                    <Dialog.Close asChild>
                      <Button className="mt-4" variant="secondary">
                        {t("playgroundClose")}
                      </Button>
                    </Dialog.Close>
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>
            </div>
          </Card>
        </Tabs.Content>
        <Tabs.Content value="feedback" className="grid gap-4">
          <EmptyState
            title={t("playgroundEmptyTitle")}
            description={t("playgroundEmptyDescription")}
            icon={<Icon name="skills" />}
            action={
              <Button variant="secondary">{t("playgroundEmptyAction")}</Button>
            }
          />
          {exampleReset ? (
            <Card className="playground-card" role="status">
              {t("playgroundReset")}
            </Card>
          ) : (
            <ErrorState
              title={t("playgroundErrorTitle")}
              description={t("playgroundErrorDescription")}
              onRetry={() => setExampleReset(true)}
            />
          )}
          <Card className="playground-card">
            <Spinner />
          </Card>
        </Tabs.Content>
      </Tabs.Root>
    </>
  );
}
