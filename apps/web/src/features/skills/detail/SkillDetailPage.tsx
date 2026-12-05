import type { ChangePlan } from "@agent-hub/contracts";
import { useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  useHarnesses,
  usePlanSkillAssign,
  usePlanSkillToggle,
  usePlanSkillUninstall,
  useSkill,
} from "../../../api/hooks/index.js";
import { ChangeReview } from "../../../components/change-review/index.js";
import { Icon } from "../../../components/Icon.js";
import { Badge } from "../../../components/ui/Badge.js";
import { Card } from "../../../components/ui/Card.js";
import { EmptyState } from "../../../components/ui/EmptyState.js";
import { ErrorState } from "../../../components/ui/ErrorState.js";
import { Spinner } from "../../../components/ui/Spinner.js";
import { t } from "../../../i18n/index.js";
import { type SkillAction, sourceLabels } from "../catalog/SkillMatrix.js";
import { SkillMarkdown } from "./SkillMarkdown.js";
import {
  formatDetailMessage,
  SkillDiagnosticsSection,
  SkillFilesSection,
  SkillFrontmatterSection,
  SkillHarnessesSection,
  SkillSourceSection,
  UninstallSkillDialog,
} from "./SkillSections.js";
import { parseSkillDocument } from "./skill-md.js";
import "./skill-detail.css";

function SkillDetailContent({ name }: { name: string }) {
  const navigate = useNavigate();
  const skillQuery = useSkill(name);
  const harnessesQuery = useHarnesses();
  const toggle = usePlanSkillToggle();
  const assign = usePlanSkillAssign();
  const uninstall = usePlanSkillUninstall();
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState(false);
  const [review, setReview] = useState<{
    plan: ChangePlan;
    action: SkillAction;
  }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const markdownHeadingId = useId();

  const skillMd = skillQuery.data?.skillMd ?? "";
  const parsedDocument = useMemo(() => parseSkillDocument(skillMd), [skillMd]);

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

  const backLink = (
    <Link className="text-link skill-detail-back" to="/skills">
      {t("skillDetailBackToCatalog")}
    </Link>
  );

  const isNotFound =
    name.length === 0 ||
    (skillQuery.isError && skillQuery.error.code === "NOT_FOUND");

  if (isNotFound) {
    return (
      <div className="skill-detail">
        <h1 className="page-title">{name || t("skillDetailHeading")}</h1>
        <EmptyState
          title={t("skillDetailNotFoundTitle")}
          description={
            name
              ? formatDetailMessage("skillDetailNotFoundDescription", {
                  skill: name,
                })
              : t("skillDetailNotFoundGenericDescription")
          }
          icon={<Icon name="skills" />}
          action={
            <Link className="button" to="/skills">
              {t("skillDetailBackToCatalog")}
            </Link>
          }
        />
      </div>
    );
  }

  if (skillQuery.isError || harnessesQuery.isError) {
    return (
      <div className="skill-detail">
        {backLink}
        <h1 className="page-title">{name || t("skillDetailHeading")}</h1>
        <ErrorState
          title={t("skillDetailLoadError")}
          description={t("skillDetailLoadErrorDescription")}
          onRetry={() => {
            void skillQuery.refetch();
            void harnessesQuery.refetch();
          }}
        />
      </div>
    );
  }

  if (skillQuery.isPending || harnessesQuery.isPending) {
    return (
      <div className="skill-detail">
        {backLink}
        <h1 className="page-title">{name || t("skillDetailHeading")}</h1>
        <Spinner />
      </div>
    );
  }

  const skill = skillQuery.data;
  const harnesses = harnessesQuery.data;
  const busy = planning || Boolean(review);
  const canUninstall =
    skill.managed &&
    !Object.values(skill.harnesses).some((entry) => entry.readOnly);

  function handleAction(action: SkillAction) {
    if (!planning && !review) {
      void prepare(action);
    }
  }

  return (
    <div className="skill-detail">
      {backLink}

      <header className="skill-detail-header">
        <div className="skill-detail-title-group">
          <h1 className="page-title" tabIndex={-1} ref={heading}>
            {skill.name}
          </h1>
          {skill.description && (
            <p className="skill-detail-description">{skill.description}</p>
          )}
          <div className="skill-detail-badges">
            <Badge status={skill.managed ? "managed" : "external"} />
            <span className="badge">{t(sourceLabels[skill.source.kind])}</span>
            {skill.conflicts.length > 0 && <Badge status="conflict" />}
            {skill.updateAvailable && (
              <span className="badge" data-status="enabled">
                {t("skillDetailUpdateAvailable")}
              </span>
            )}
          </div>
        </div>
        {canUninstall && (
          <div className="skill-detail-header-actions">
            <UninstallSkillDialog
              name={skill.name}
              busy={busy}
              onAction={handleAction}
            />
          </div>
        )}
      </header>

      {planning && <Spinner label={t("skillDetailPlanning")} />}
      {planError && (
        <p className="skill-detail-error" role="alert">
          {t("skillDetailPlanError")}
        </p>
      )}

      <SkillDiagnosticsSection
        diagnostics={skill.conflicts}
        harnesses={harnesses}
      />

      <SkillHarnessesSection
        skill={skill}
        harnesses={harnesses}
        busy={busy}
        onAction={handleAction}
      />

      <div className="skill-detail-grid">
        <SkillSourceSection source={skill.source} />
        <SkillFilesSection files={skill.files} />
      </div>

      <SkillFrontmatterSection document={parsedDocument} />

      <section aria-labelledby={markdownHeadingId}>
        <Card className="skill-detail-section">
          <h2 id={markdownHeadingId} className="skill-detail-section-title">
            {t("skillDetailMarkdownHeading")}
          </h2>
          <SkillMarkdown body={parsedDocument.body} />
        </Card>
      </section>

      {review && (
        <ChangeReview
          plan={review.plan}
          onCancel={() => setReview(undefined)}
          onApplied={() => {
            const wasUninstall = review.action.kind === "uninstall";
            setReview(undefined);
            if (wasUninstall) {
              void navigate("/skills", { replace: true });
              return;
            }
            requestAnimationFrame(() => {
              if (document.activeElement === document.body) {
                heading.current?.focus();
              }
            });
          }}
          onRecalculate={() => void prepare(review.action)}
        />
      )}
    </div>
  );
}

export default function SkillDetailPage() {
  const { name = "" } = useParams();
  return <SkillDetailContent key={name} name={name} />;
}
