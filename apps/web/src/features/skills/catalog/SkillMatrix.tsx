import type {
  CatalogSkill,
  HarnessInfo,
  HarnessSkillState,
  PlanSkillAssignRequest,
  PlanSkillToggleRequest,
  PlanSkillUninstallRequest,
} from "@agent-hub/contracts";
import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "react-router";
import { Badge, type BadgeStatus } from "../../../components/ui/Badge.js";
import { Button } from "../../../components/ui/Button.js";
import { Switch } from "../../../components/ui/Switch.js";
import { type MessageKey, t } from "../../../i18n/index.js";

export type SkillAction =
  | { kind: "toggle"; input: PlanSkillToggleRequest }
  | { kind: "assign"; input: PlanSkillAssignRequest }
  | { kind: "uninstall"; input: PlanSkillUninstallRequest };

export const sourceLabels = {
  local: "skillsCatalogLocal",
  github: "skillsCatalogGitHub",
  "skills-cli": "skillsCatalogSkillsCli",
  unknown: "skillsCatalogUnknown",
} as const satisfies Record<CatalogSkill["source"]["kind"], MessageKey>;

export const stateLabels = {
  absent: "not-installed",
  enabled: "enabled",
  disabled: "disabled",
} as const satisfies Record<HarnessSkillState, BadgeStatus>;

export function skillState(
  skill: CatalogSkill,
  harnessId: string,
): HarnessSkillState {
  return skill.harnesses[harnessId]?.state ?? "absent";
}

function actionLabel(key: MessageKey, skill: string, harness = "") {
  const values: Record<string, string> = { skill, harness };
  return t(key).replace(
    /\{(skill|harness)\}/g,
    (_, field: string) => values[field],
  );
}

type ActionProps = {
  busy: boolean;
  onAction: (action: SkillAction) => void;
};

function HarnessCell({
  skill,
  harness,
  busy,
  onAction,
}: ActionProps & {
  skill: CatalogSkill;
  harness: HarnessInfo;
}) {
  const name = skill.name;
  const harnessId = harness.id;
  const state = skillState(skill, harnessId);
  const readOnly = skill.harnesses[harnessId]?.readOnly;
  const canAssign =
    skill.managed &&
    harness.installed &&
    harness.capabilities.skills.install &&
    !readOnly;
  const canToggle =
    state !== "absent" &&
    harness.installed &&
    harness.capabilities.skills.toggle &&
    !readOnly;

  return (
    <td>
      <div className="skills-catalog-cell">
        <div className="skills-catalog-activation">
          {canToggle && (
            <Switch
              aria-label={actionLabel(
                "skillsCatalogEnableLabel",
                name,
                harness.displayName,
              )}
              aria-disabled={busy || undefined}
              checked={state === "enabled"}
              onCheckedChange={(enabled) =>
                onAction({
                  kind: "toggle",
                  input: { name, harnessId, enabled },
                })
              }
            />
          )}
          <Badge status={stateLabels[state]} />
        </div>
        {readOnly && (
          <span className="skills-catalog-muted">
            {t("skillsCatalogReadOnly")}
          </span>
        )}
        {canAssign && (
          <Button
            variant="secondary"
            aria-disabled={busy || undefined}
            aria-label={actionLabel(
              state === "absent"
                ? "skillsCatalogAddLabel"
                : "skillsCatalogRemoveLabel",
              name,
              harness.displayName,
            )}
            onClick={() =>
              onAction({
                kind: "assign",
                input: { name, harnessId, installed: state === "absent" },
              })
            }
          >
            {t(state === "absent" ? "skillsCatalogAdd" : "skillsCatalogRemove")}
          </Button>
        )}
      </div>
    </td>
  );
}

function UninstallButton({
  name,
  busy,
  onAction,
}: ActionProps & { name: string }) {
  const label = actionLabel("skillsCatalogUninstallLabel", name);

  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button
          variant="secondary"
          aria-label={label}
          aria-disabled={busy || undefined}
          onClick={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          {t("skillsCatalogUninstall")}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="change-review-overlay" />
        <Dialog.Content className="change-review card skills-catalog-confirmation">
          <header className="change-review-header">
            <Dialog.Title>{label}</Dialog.Title>
            <Dialog.Description>
              {t("skillsCatalogUninstallDescription")}
            </Dialog.Description>
          </header>
          <div className="change-review-footer skills-catalog-confirm-actions">
            <Dialog.Close asChild>
              <Button variant="secondary">{t("reviewCancel")}</Button>
            </Dialog.Close>
            <Dialog.Close asChild>
              <Button
                onClick={() => onAction({ kind: "uninstall", input: { name } })}
              >
                {t("skillsCatalogReviewUninstall")}
              </Button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SkillMatrix({
  skills,
  harnesses,
  busy,
  onAction,
}: ActionProps & { skills: CatalogSkill[]; harnesses: HarnessInfo[] }) {
  return (
    <section
      className="skills-catalog-scroll card"
      aria-label={t("skills")}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll the matrix at narrow widths.
      tabIndex={0}
    >
      <table className="skills-catalog-table">
        <thead>
          <tr>
            <th scope="col">{t("skillsCatalogSkill")}</th>
            <th scope="col">{t("skillsCatalogSource")}</th>
            {harnesses.map((harness) => (
              <th scope="col" key={harness.id}>
                {harness.displayName}
              </th>
            ))}
            <th scope="col">{t("skillsCatalogActions")}</th>
          </tr>
        </thead>
        <tbody>
          {skills.map((skill) => (
            <tr key={skill.name}>
              <th scope="row">
                <Link
                  className="text-link skills-catalog-name"
                  to={`/skills/${encodeURIComponent(skill.name)}`}
                >
                  {skill.name}
                </Link>
                {skill.description && (
                  <p className="skills-catalog-muted skills-catalog-description">
                    {skill.description}
                  </p>
                )}
                <div className="skills-catalog-badges">
                  {skill.conflicts.length > 0 && <Badge status="conflict" />}
                  {skill.updateAvailable && (
                    <span className="badge" data-status="enabled">
                      {t("skillsCatalogUpdate")}
                    </span>
                  )}
                </div>
              </th>
              <td>
                <div className="skills-catalog-cell">
                  <span className="badge">
                    {t(sourceLabels[skill.source.kind])}
                  </span>
                  <Badge status={skill.managed ? "managed" : "external"} />
                </div>
              </td>
              {harnesses.map((harness) => (
                <HarnessCell
                  key={harness.id}
                  skill={skill}
                  harness={harness}
                  busy={busy}
                  onAction={onAction}
                />
              ))}
              <td>
                {skill.managed &&
                  !Object.values(skill.harnesses).some(
                    (entry) => entry.readOnly,
                  ) && (
                    <UninstallButton
                      name={skill.name}
                      busy={busy}
                      onAction={onAction}
                    />
                  )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
