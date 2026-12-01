import { type KeyboardEvent, useRef } from "react";
import { type MessageKey, t } from "../../../i18n/index.js";

export const WIZARD_STEPS = [
  "source",
  "inspect",
  "harnesses",
  "review",
  "done",
] as const;

export type WizardStep = (typeof WIZARD_STEPS)[number];

const stepLabels = {
  source: "skillInstallStepSource",
  inspect: "skillInstallStepInspect",
  harnesses: "skillInstallStepHarnesses",
  review: "skillInstallStepReview",
  done: "skillInstallStepDone",
} as const satisfies Record<WizardStep, MessageKey>;

export interface StepperProps {
  current: WizardStep;
  busy?: boolean;
  onSelectStep: (step: WizardStep) => void;
}

export function Stepper({ current, busy = false, onSelectStep }: StepperProps) {
  const currentIndex = WIZARD_STEPS.indexOf(current);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function canNavigateTo(index: number): boolean {
    if (busy || current === "done") return false;
    return index < currentIndex;
  }

  function handleKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    const enabledIndices = WIZARD_STEPS.map((_, stepIndex) => stepIndex).filter(
      (stepIndex) => stepIndex === currentIndex || canNavigateTo(stepIndex),
    );
    const position = enabledIndices.indexOf(index);
    if (position < 0) return;

    let nextPosition: number | undefined;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextPosition = (position + 1) % enabledIndices.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextPosition =
        (position - 1 + enabledIndices.length) % enabledIndices.length;
    } else if (event.key === "Home") {
      nextPosition = 0;
    } else if (event.key === "End") {
      nextPosition = enabledIndices.length - 1;
    }

    if (nextPosition !== undefined) {
      event.preventDefault();
      const targetIndex = enabledIndices[nextPosition];
      buttonRefs.current[targetIndex]?.focus();
    }
  }

  return (
    <nav
      className="skill-install-stepper-nav"
      aria-label={t("skillInstallSteps")}
    >
      <ol className="skill-install-stepper">
        {WIZARD_STEPS.map((step, index) => {
          const isCurrent = step === current;
          const isCompleted = index < currentIndex;
          const clickable = canNavigateTo(index);
          const state = isCurrent
            ? "current"
            : isCompleted
              ? "completed"
              : "upcoming";

          return (
            <li key={step} className="skill-install-step" data-state={state}>
              <button
                ref={(element) => {
                  buttonRefs.current[index] = element;
                }}
                type="button"
                className="skill-install-step-button"
                aria-current={isCurrent ? "step" : undefined}
                disabled={!isCurrent && !clickable}
                onKeyDown={(event) => handleKeyDown(event, index)}
                onClick={() => {
                  if (clickable) onSelectStep(step);
                }}
              >
                <span className="skill-install-step-number" aria-hidden="true">
                  {isCompleted ? "✓" : index + 1}
                </span>
                <span className="skill-install-step-label">
                  {t(stepLabels[step])}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
