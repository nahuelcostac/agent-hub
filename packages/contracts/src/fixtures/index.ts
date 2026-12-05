import type { HealthResponse } from "../api/routes.js";
import { backupDetailFixture, backupsFixture } from "./backups.js";
import { harnessesFixture } from "./harnesses.js";
import { mcpServersFixture } from "./mcp.js";
import { applyResultFixture, changePlanFixture } from "./plans.js";
import {
  inspectSkillSourceFixture,
  skillDetailFixture,
  skillDetailsFixture,
  skillsFixture,
  skillUpdatesFixture,
} from "./skills.js";

export const healthFixture: HealthResponse = {
  ok: true,
  version: "0.1.0",
  sandbox: true,
};

export const fixtures = {
  health: healthFixture,
  harnesses: harnessesFixture,
  skills: skillsFixture,
  skillDetail: skillDetailFixture,
  skillDetails: skillDetailsFixture,
  inspectSkillSource: inspectSkillSourceFixture,
  skillUpdates: skillUpdatesFixture,
  mcpServers: mcpServersFixture,
  changePlan: changePlanFixture,
  applyResult: applyResultFixture,
  backups: backupsFixture,
  backupDetail: backupDetailFixture,
} as const;

export { backupDetailFixture, backupsFixture } from "./backups.js";
export { harnessesFixture } from "./harnesses.js";
export { mcpServersFixture } from "./mcp.js";
export { applyResultFixture, changePlanFixture } from "./plans.js";
export {
  inspectSkillSourceFixture,
  skillDetailFixture,
  skillDetailsFixture,
  skillsFixture,
  skillUpdatesFixture,
} from "./skills.js";
