import type { ChangePlan } from "@agent-hub/contracts";
import { useRef, useState } from "react";
import { Link } from "react-router";
import {
  useHarnesses,
  usePlanSkillAssign,
  usePlanSkillToggle,
  usePlanSkillUninstall,
  useSkills,
} from "../../../api/hooks/index.js";
import { ChangeReview } from "../../../components/change-review/index.js";
import { Icon } from "../../../components/Icon.js";
import { Button } from "../../../components/ui/Button.js";
import { EmptyState } from "../../../components/ui/EmptyState.js";
import { ErrorState } from "../../../components/ui/ErrorState.js";
import { Spinner } from "../../../components/ui/Spinner.js";
import { t } from "../../../i18n/index.js";
import {
  type SkillAction,
  SkillMatrix,
  skillState,
  sourceLabels,
  type stateLabels,
} from "./SkillMatrix.js";
import "./skills-catalog.css";

const emptyFilters = { search: "", harness: "", state: "", source: "" };
const stateOptions = {
  absent: "statusNotInstalled",
  enabled: "statusEnabled",
  disabled: "statusDisabled",
} as const satisfies Record<keyof typeof stateLabels, string>;

export default function SkillsPage() {
  const harnessesQuery = useHarnesses();
  const skillsQuery = useSkills();
  const toggle = usePlanSkillToggle();
  const assign = usePlanSkillAssign();
  const uninstall = usePlanSkillUninstall();
  const [filters, setFilters] = useState(emptyFilters);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState(false);
  const [review, setReview] = useState<{
    plan: ChangePlan;
    action: SkillAction;
  }>();
  const heading = useRef<HTMLHeadingElement>(null);

  async function prepare(action: SkillAction) {
    setPlanning(true);
    setPlanError(false);
    setReview(undefined);
    try {
      let plan: ChangePlan;
      switch (action.kind) {
        case "toggle":
          plan = await toggle.mutateAsync(action.input);
          break;
        case "assign":
          plan = await assign.mutateAsync(action.input);
          break;
        case "uninstall":
          plan = await uninstall.mutateAsync(action.input);
          break;
      }
      setReview({ plan, action });
    } catch {
      setPlanError(true);
    } finally {
      setPlanning(false);
    }
  }

  const harnesses = harnessesQuery.data ?? [];
  const skills = skillsQuery.data ?? [];
  const search = filters.search.trim().toLowerCase();
  const harness = harnesses.find(({ id }) => id === filters.harness)?.id ?? "";
  const filterHarnesses = harness ? [harness] : harnesses.map(({ id }) => id);
  const filteredSkills = skills.filter((skill) => {
    if (
      search &&
      !skill.name.toLowerCase().includes(search) &&
      !skill.description.toLowerCase().includes(search)
    )
      return false;
    if (filters.source && skill.source.kind !== filters.source) return false;
    if (filters.state) {
      return filterHarnesses.some(
        (id) => skillState(skill, id) === filters.state,
      );
    }
    return !harness || skillState(skill, harness) !== "absent";
  });

  function updateFilter(key: keyof typeof filters, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  return (
    <div className="skills-catalog">
      <div className="skills-catalog-header">
        <h1 className="page-title" tabIndex={-1} ref={heading}>
          {t("skills")}
        </h1>
        <Link className="button skills-catalog-install" to="/skills/install">
          {t("skillsCatalogInstall")}
        </Link>
      </div>

      {harnessesQuery.isError || skillsQuery.isError ? (
        <ErrorState
          title={t("skillsCatalogLoadError")}
          description={t("skillsCatalogLoadErrorDescription")}
          onRetry={() => {
            void harnessesQuery.refetch();
            void skillsQuery.refetch();
          }}
        />
      ) : harnessesQuery.isPending || skillsQuery.isPending ? (
        <Spinner />
      ) : skills.length === 0 ? (
        <EmptyState
          title={t("skillsEmptyTitle")}
          description={t("skillsEmptyDescription")}
          icon={<Icon name="skills" />}
        />
      ) : (
        <>
          <div className="skills-catalog-filters">
            <label>
              {t("skillsCatalogSearch")}
              <input
                type="search"
                value={filters.search}
                onChange={(event) => updateFilter("search", event.target.value)}
              />
            </label>
            <label>
              {t("skillsCatalogHarness")}
              <select
                value={harness}
                onChange={(event) =>
                  updateFilter("harness", event.target.value)
                }
              >
                <option value="">{t("skillsCatalogAllHarnesses")}</option>
                {harnesses.map(({ id, displayName }) => (
                  <option key={id} value={id}>
                    {displayName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("skillsCatalogState")}
              <select
                value={filters.state}
                onChange={(event) => updateFilter("state", event.target.value)}
              >
                <option value="">{t("skillsCatalogAllStates")}</option>
                {Object.entries(stateOptions).map(([state, key]) => (
                  <option key={state} value={state}>
                    {t(key)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("skillsCatalogSource")}
              <select
                value={filters.source}
                onChange={(event) => updateFilter("source", event.target.value)}
              >
                <option value="">{t("skillsCatalogAllSources")}</option>
                {Object.entries(sourceLabels).map(([source, key]) => (
                  <option key={source} value={source}>
                    {t(key)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {planning && <Spinner label={t("skillsCatalogPlanning")} />}
          {planError && (
            <p className="skills-catalog-error" role="alert">
              {t("skillsCatalogPlanError")}
            </p>
          )}
          {filteredSkills.length ? (
            <SkillMatrix
              skills={filteredSkills}
              harnesses={harnesses}
              busy={planning || Boolean(review)}
              onAction={(action) => {
                if (!planning && !review) void prepare(action);
              }}
            />
          ) : (
            <EmptyState
              title={t("skillsCatalogNoMatches")}
              description={t("skillsCatalogNoMatchesDescription")}
              action={
                <Button
                  variant="secondary"
                  onClick={() => setFilters(emptyFilters)}
                >
                  {t("skillsCatalogClearFilters")}
                </Button>
              }
            />
          )}
        </>
      )}

      {review && (
        <ChangeReview
          plan={review.plan}
          onCancel={() => setReview(undefined)}
          onApplied={() => {
            setReview(undefined);
            requestAnimationFrame(() => {
              if (document.activeElement === document.body)
                heading.current?.focus();
            });
          }}
          onRecalculate={() => void prepare(review.action)}
        />
      )}
    </div>
  );
}
