import type {
  ApplyResult,
  ChangePlan,
  HarnessId,
  InspectSkillSourceResponse,
} from "@agent-hub/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  useHarnesses,
  useInspectSkillSource,
  usePlanSkillInstall,
  useSkills,
} from "../../../api/hooks/index.js";
import { ChangeReview } from "../../../components/change-review/index.js";
import { Button } from "../../../components/ui/Button.js";
import { Card } from "../../../components/ui/Card.js";
import { t } from "../../../i18n/index.js";
import { DoneStep } from "./DoneStep.js";
import { HarnessesStep } from "./HarnessesStep.js";
import { InspectStep } from "./InspectStep.js";
import { SourceStep } from "./SourceStep.js";
import { Stepper, type WizardStep } from "./Stepper.js";
import {
  classifyDiscoveredSkills,
  type LocalInstallMode,
  type SourceKind,
} from "./validation.js";
import "./skill-install.css";

export default function SkillInstallPage() {
  const harnessesQuery = useHarnesses();
  const skillsQuery = useSkills();
  const inspectMutation = useInspectSkillSource();
  const planMutation = usePlanSkillInstall();

  const [step, setStep] = useState<WizardStep>("source");
  const [sourceKind, setSourceKind] = useState<SourceKind>("github");
  const [githubInput, setGithubInput] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [localMode, setLocalMode] = useState<LocalInstallMode>("copy");

  const [inspected, setInspected] = useState<InspectSkillSourceResponse>();
  const [selectedSkillNames, setSelectedSkillNames] = useState<string[] | null>(
    null,
  );
  const [selectedHarnessIds, setSelectedHarnessIds] = useState<
    HarnessId[] | null
  >(null);
  const [plan, setPlan] = useState<ChangePlan>();
  const [applyResult, setApplyResult] = useState<ApplyResult>();
  const [installedSnapshot, setInstalledSnapshot] = useState<{
    skills: string[];
    harnessIds: HarnessId[];
  }>();

  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const previousStepRef = useRef<WizardStep>("source");

  useEffect(() => {
    if (step === previousStepRef.current) return;
    previousStepRef.current = step;
    if (step === "review") return;
    const frame = requestAnimationFrame(() => {
      stepHeadingRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [step]);

  const harnesses = harnessesQuery.data ?? [];
  const existingSkills = skillsQuery.data ?? [];

  const harnessNameMap = useMemo(
    () =>
      new Map(harnesses.map((harness) => [harness.id, harness.displayName])),
    [harnesses],
  );

  const compatibleHarnessIds = useMemo(
    () =>
      harnesses
        .filter(
          (harness) => harness.installed && harness.capabilities.skills.install,
        )
        .map((harness) => harness.id),
    [harnesses],
  );

  const effectiveHarnessIds = useMemo(() => {
    if (selectedHarnessIds === null) return compatibleHarnessIds;
    const allowed = new Set(compatibleHarnessIds);
    return selectedHarnessIds.filter((id) => allowed.has(id));
  }, [compatibleHarnessIds, selectedHarnessIds]);

  const classifiedSkills = useMemo(
    () =>
      inspected
        ? classifyDiscoveredSkills(
            inspected.skills,
            existingSkills,
            harnessNameMap,
          )
        : [],
    [inspected, existingSkills, harnessNameMap],
  );

  const selectableSkillNames = useMemo(
    () =>
      classifiedSkills
        .filter((item) => item.selectable)
        .map((item) => item.skill.name),
    [classifiedSkills],
  );

  const effectiveSelectedSkills = useMemo(() => {
    if (selectedSkillNames === null) return selectableSkillNames;
    const allowed = new Set(selectableSkillNames);
    return selectedSkillNames.filter((name) => allowed.has(name));
  }, [selectableSkillNames, selectedSkillNames]);

  async function handleInspect(
    request:
      | { kind: "github"; input: string }
      | { kind: "local"; path: string },
  ) {
    planMutation.reset();
    try {
      const result = await inspectMutation.mutateAsync({ source: request });
      setInspected(result);
      setSelectedSkillNames(null);
      setPlan(undefined);
      setApplyResult(undefined);
      setInstalledSnapshot(undefined);
      setStep("inspect");
    } catch {
      // Error is exposed via inspectMutation.error.
    }
  }

  function handleToggleSkill(name: string) {
    const current =
      selectedSkillNames === null
        ? selectableSkillNames
        : effectiveSelectedSkills;
    const next = current.includes(name)
      ? current.filter((item) => item !== name)
      : [...current, name];
    setSelectedSkillNames(next);
  }

  function handleToggleHarness(id: HarnessId) {
    const current = effectiveHarnessIds;
    const next = current.includes(id)
      ? current.filter((item) => item !== id)
      : [...current, id];
    setSelectedHarnessIds(next);
  }

  async function prepareInstallPlan() {
    if (!inspected || effectiveSelectedSkills.length === 0) return;
    try {
      const nextPlan = await planMutation.mutateAsync({
        sourceId: inspected.sourceId,
        skills: effectiveSelectedSkills,
        harnesses: effectiveHarnessIds,
        ...(sourceKind === "local" ? { mode: localMode } : {}),
      });
      setPlan(nextPlan);
      setStep("review");
    } catch {
      setPlan(undefined);
      setStep("harnesses");
    }
  }

  function handleStepSelect(target: WizardStep) {
    if (target === "review" || target === "done") return;
    setPlan(undefined);
    planMutation.reset();
    setStep(target);
  }

  function handleReset() {
    inspectMutation.reset();
    planMutation.reset();
    setInspected(undefined);
    setSelectedSkillNames(null);
    setSelectedHarnessIds(null);
    setPlan(undefined);
    setApplyResult(undefined);
    setInstalledSnapshot(undefined);
    setGithubInput("");
    setLocalPath("");
    setLocalMode("copy");
    setSourceKind("github");
    setStep("source");
  }

  const installedHarnesses = useMemo(() => {
    const ids = new Set(installedSnapshot?.harnessIds ?? effectiveHarnessIds);
    return harnesses.filter((harness) => ids.has(harness.id));
  }, [harnesses, installedSnapshot, effectiveHarnessIds]);

  return (
    <div className="skill-install">
      <div className="skill-install-header">
        <h1 className="page-title">{t("skillInstallTitle")}</h1>
        <Link className="text-link" to="/skills">
          {t("skillInstallBackToCatalog")}
        </Link>
      </div>

      <Stepper
        current={step}
        busy={inspectMutation.isPending || planMutation.isPending}
        onSelectStep={handleStepSelect}
      />

      {step === "source" && (
        <SourceStep
          headingRef={stepHeadingRef}
          sourceKind={sourceKind}
          githubInput={githubInput}
          localPath={localPath}
          localMode={localMode}
          inspecting={inspectMutation.isPending}
          inspectError={inspectMutation.error}
          onSourceKindChange={(kind) => {
            setSourceKind(kind);
            inspectMutation.reset();
          }}
          onGithubInputChange={setGithubInput}
          onLocalPathChange={setLocalPath}
          onLocalModeChange={setLocalMode}
          onInspect={(request) => {
            void handleInspect(request);
          }}
        />
      )}

      {step === "inspect" && inspected && (
        <InspectStep
          headingRef={stepHeadingRef}
          inspected={inspected}
          localMode={localMode}
          classifiedSkills={classifiedSkills}
          selectedNames={effectiveSelectedSkills}
          catalogError={skillsQuery.isError}
          onRetryCatalog={() => {
            void skillsQuery.refetch();
          }}
          onToggleSkill={handleToggleSkill}
          onSelectAll={() => setSelectedSkillNames(selectableSkillNames)}
          onClearSelection={() => setSelectedSkillNames([])}
          onBack={() => setStep("source")}
          onNext={() => {
            planMutation.reset();
            setStep("harnesses");
          }}
        />
      )}

      {step === "harnesses" && inspected && (
        <HarnessesStep
          headingRef={stepHeadingRef}
          harnesses={harnesses}
          harnessesLoading={harnessesQuery.isPending}
          harnessesError={harnessesQuery.isError}
          selectedHarnessIds={effectiveHarnessIds}
          selectedSkills={effectiveSelectedSkills}
          sourceKind={sourceKind}
          localMode={localMode}
          planning={planMutation.isPending}
          planError={planMutation.error}
          onRetryHarnesses={() => {
            void harnessesQuery.refetch();
          }}
          onToggleHarness={handleToggleHarness}
          onBack={() => {
            planMutation.reset();
            setStep("inspect");
          }}
          onBackToSource={() => {
            planMutation.reset();
            inspectMutation.reset();
            setStep("source");
          }}
          onReview={() => {
            void prepareInstallPlan();
          }}
        />
      )}

      {step === "review" && inspected && plan && (
        <Card className="skill-install-panel">
          <header className="skill-install-panel-header">
            <h2
              ref={stepHeadingRef}
              tabIndex={-1}
              className="skill-install-heading"
            >
              {t("skillInstallReviewHeading")}
            </h2>
            <p className="skill-install-description">
              {t("skillInstallReviewDescription")}
            </p>
          </header>
          <div className="skill-install-footer">
            <Button
              variant="secondary"
              onClick={() => {
                setPlan(undefined);
                setStep("harnesses");
              }}
            >
              {t("skillInstallBack")}
            </Button>
          </div>
          <ChangeReview
            plan={plan}
            onCancel={() => {
              setPlan(undefined);
              setStep("harnesses");
            }}
            onRecalculate={() => {
              void prepareInstallPlan();
            }}
            onApplied={(result) => {
              setInstalledSnapshot({
                skills: [...effectiveSelectedSkills],
                harnessIds: [...effectiveHarnessIds],
              });
              setApplyResult(result);
              setPlan(undefined);
              setStep("done");
            }}
          />
        </Card>
      )}

      {step === "done" && inspected && applyResult && (
        <DoneStep
          headingRef={stepHeadingRef}
          installedSkills={installedSnapshot?.skills ?? effectiveSelectedSkills}
          targetHarnesses={installedHarnesses}
          resolvedSource={inspected.resolved}
          localMode={localMode}
          applyResult={applyResult}
          onReset={handleReset}
        />
      )}
    </div>
  );
}
