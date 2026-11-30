import type { ChangePlan, FileChange } from "@agent-hub/contracts";
import { redactText } from "@agent-hub/core";
import { createTwoFilesPatch } from "diff";

export function toPlanDto(
  plan: ChangePlan,
  {
    registryPath,
    knownSecrets = [],
  }: {
    registryPath: string;
    knownSecrets?: readonly string[];
  },
): ChangePlan {
  const redact = (value: string) => redactText(value, knownSecrets);
  const isRestore = plan.operations.some(
    ({ kind }) => kind === "backup.restore",
  );

  return {
    ...plan,
    operations: plan.operations.map(({ summary, subject, ...operation }) => ({
      ...operation,
      summary: redact(summary),
      ...(subject !== undefined && { subject: redact(subject) }),
    })),
    diagnostics: plan.diagnostics.map(
      ({ message, path, field, ...diagnostic }) => ({
        ...diagnostic,
        message: redact(message),
        ...(path !== undefined && { path: redact(path) }),
        ...(field !== undefined && { field: redact(field) }),
      }),
    ),
    changes: plan.changes.map((change): FileChange => {
      const {
        before,
        after,
        diff: _diff,
        path,
        linkTarget,
        sourceDir,
        ...metadata
      } = change;
      const beforeText = typeof before === "string" ? redact(before) : before;
      const afterText = typeof after === "string" ? redact(after) : after;
      const safePath = redact(path);
      // Mask complete texts first so diff markers cannot split multiline secrets.
      const patch =
        typeof beforeText === "string" || typeof afterText === "string"
          ? createTwoFilesPatch(
              before === null ? "/dev/null" : safePath,
              after === null ? "/dev/null" : safePath,
              beforeText ?? "",
              afterText ?? "",
            )
          : undefined;

      const diffOnly = isRestore || path === registryPath;
      return {
        ...metadata,
        path: safePath,
        ...(linkTarget !== undefined && { linkTarget: redact(linkTarget) }),
        ...(sourceDir !== undefined && { sourceDir: redact(sourceDir) }),
        ...(!diffOnly && beforeText !== undefined && { before: beforeText }),
        ...(!diffOnly && afterText !== undefined && { after: afterText }),
        ...(patch !== undefined && { diff: patch }),
      };
    }),
  };
}
