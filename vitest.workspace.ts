import { defineProject } from "vitest/config";

const projects = [
  "packages/contracts",
  "packages/config-io",
  "packages/core",
  "packages/adapter-claude-code",
  "packages/adapter-codex",
  "packages/testkit",
  "apps/server",
  "apps/web",
];

export default projects.map((path) =>
  defineProject({
    test: {
      name: `@agent-hub/${path.split("/")[1]}`,
      include: [`${path}/**/*.{test,spec}.{ts,tsx}`],
    },
  }),
);
