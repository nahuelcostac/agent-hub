#!/usr/bin/env node
import { execFileSync } from "node:child_process";
// Prints remaining quota per harness subscription so the orchestrator can balance delegations.
// Reads ONLY usage fields: ~/.claude.json → cachedUsageUtilization; latest Codex session rate_limits; `agy -p /usage`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = homedir();
const rows = [];
const iso = (d) =>
  d ? new Date(d).toISOString().replace(/\.\d+Z$/, "Z") : "?";

try {
  const u = JSON.parse(
    readFileSync(join(home, ".claude.json"), "utf8"),
  ).cachedUsageUtilization;
  rows.push([
    "claude-code",
    `${100 - u.utilization.five_hour.utilization}%`,
    iso(u.utilization.five_hour.resets_at),
    `${100 - u.utilization.seven_day.utilization}%`,
    iso(u.utilization.seven_day.resets_at),
    `as of ${iso(u.fetchedAtMs)}`,
  ]);
} catch (e) {
  rows.push(["claude-code", "?", "", "?", "", `unavailable: ${e.message}`]);
}

try {
  const walk = (d) =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? walk(join(d, e.name))
        : e.name.endsWith(".jsonl")
          ? [join(d, e.name)]
          : [],
    );
  const files = walk(join(home, ".codex", "sessions"))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
    .slice(0, 50);
  let found;
  for (const f of files) {
    const lines = readFileSync(f, "utf8")
      .split("\n")
      .filter((l) => l.includes('"used_percent"'));
    if (lines.length) {
      found = JSON.parse(lines.at(-1));
      break;
    }
  }
  const find = (o) => {
    if (o && typeof o === "object") {
      if (o.rate_limits?.primary) return o.rate_limits;
      for (const v of Object.values(o)) {
        const r = find(v);
        if (r) return r;
      }
    }
  };
  const r = find(found);
  const now = Date.now() / 1000;
  const left = (w) =>
    w.resets_at < now ? "100% (window reset)" : `${100 - w.used_percent}%`;
  rows.push([
    "codex",
    left(r.primary),
    iso(r.primary.resets_at * 1000),
    left(r.secondary),
    iso(r.secondary.resets_at * 1000),
    `plan ${r.plan_type}, as of ${found.timestamp}`,
  ]);
} catch (e) {
  rows.push(["codex", "?", "", "?", "", `unavailable: ${e.message}`]);
}

try {
  const out = JSON.parse(
    execFileSync(
      "agy",
      ["-p", "/usage", "--output-format", "json", "--print-timeout", "30s"],
      { encoding: "utf8" },
    ),
  );
  for (const line of out.response.trim().split("\n")) {
    const [group, kind, pct, reset] = line.split("\t");
    rows.push([
      `antigravity:${group}`,
      kind.includes("Five") ? pct : "",
      kind.includes("Five") ? reset : "",
      kind.includes("Weekly") ? pct : "",
      kind.includes("Weekly") ? reset : "",
      "live",
    ]);
  }
} catch (e) {
  rows.push(["antigravity", "?", "", "?", "", `unavailable: ${e.message}`]);
}

console.log(
  ["harness", "5h left", "5h reset", "week left", "week reset", "note"].join(
    "\t",
  ),
);
for (const r of rows) console.log(r.join("\t"));
