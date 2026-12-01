import type { FileChange } from "@agent-hub/contracts";
import { useId, useState } from "react";
import { type MessageKey, t } from "../../i18n/index.js";
import { Button } from "../ui/Button.js";

const previewLines = 60;

const kinds = {
  create: { label: "reviewFileCreate", icon: "M12 5v14M5 12h14" },
  modify: {
    label: "reviewFileModify",
    icon: "m5 19 4-.8L20 7l-4-4L5 14zM13 6l4 4",
  },
  delete: { label: "reviewFileDelete", icon: "M5 12h14" },
  symlink: {
    label: "reviewFileLink",
    icon: "M9 15l6-6m-7 9-1 1a3 3 0 0 1-4-4l4-4a3 3 0 0 1 4 0m5-5 1-1a3 3 0 0 1 4 4l-4 4a3 3 0 0 1-4 0",
  },
  unlink: {
    label: "reviewFileUnlink",
    icon: "m8 16-2 2a3 3 0 0 1-4-4l4-4m10-2 2-2a3 3 0 0 1 4 4l-4 4M9 9l6 6",
  },
  mkdir: {
    label: "reviewDirCreate",
    icon: "M3 19V5h7l2 3h9v11zM12 10v6m-3-3h6",
  },
  "copy-dir": {
    label: "reviewDirCopy",
    icon: "M6 20V9h6l2 2h7v9zM3 15V4h6l2 2h7v2",
  },
  "remove-dir": {
    label: "reviewDirRemove",
    icon: "M3 19V5h7l2 3h9v11zM9 13h6",
  },
} as const satisfies Record<
  FileChange["kind"],
  { label: MessageKey; icon: string }
>;

function Diff({ diff }: { diff: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const lines = diff.replace(/\r?\n$/, "").split(/\r?\n/);
  const visible = expanded ? lines : lines.slice(0, previewLines);
  let offset = 0;
  let inHunk = false;

  return (
    <>
      <pre id={id} className="change-review-diff">
        <code>
          {visible.map((line) => {
            const start = offset;
            offset += line.length + 1;
            if (line.startsWith("@@")) inHunk = true;
            const kind = !inHunk
              ? "context"
              : line.startsWith("+")
                ? "addition"
                : line.startsWith("-")
                  ? "removal"
                  : "context";
            return (
              <span key={start} data-line={kind}>
                {line}
                {"\n"}
              </span>
            );
          })}
        </code>
      </pre>
      {lines.length > previewLines && (
        <Button
          className="change-review-more"
          variant="secondary"
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? "reviewShowLess" : "reviewShowMore")}
        </Button>
      )}
    </>
  );
}

export function FileChangeRow({ change }: { change: FileChange }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { label, icon } = kinds[change.kind];
  const details = Boolean(change.diff || change.linkTarget || change.sourceDir);
  const file = (
    <>
      <span className="change-review-kind">
        <svg
          aria-hidden="true"
          className="icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d={icon} />
        </svg>
        {t(label)}
      </span>
      <code className="change-review-path">{change.path}</code>
    </>
  );

  return (
    <li>
      {details ? (
        <button
          type="button"
          className="change-review-file"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {file}
          <span className="change-review-chevron" aria-hidden="true" />
        </button>
      ) : (
        <div className="change-review-file">{file}</div>
      )}
      {details && (
        <div id={id} hidden={!open}>
          {open && (
            <>
              {change.linkTarget && (
                <p className="change-review-file-detail">
                  {t("reviewLinkTarget")} <code>{change.linkTarget}</code>
                </p>
              )}
              {change.sourceDir && (
                <p className="change-review-file-detail">
                  {t("reviewCopySource")} <code>{change.sourceDir}</code>
                </p>
              )}
              {change.diff && <Diff diff={change.diff} />}
            </>
          )}
        </div>
      )}
    </li>
  );
}
