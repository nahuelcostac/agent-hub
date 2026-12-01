import { AgentHubError, apiRoutes } from "@agent-hub/contracts";
import type { Hono } from "hono";
import { readJsonBody } from "../errors.js";
import type { ServerServices } from "../services.js";

const MAX_SKILL_FILES = 200;
const updatesUnavailable = new AgentHubError(
  "INTERNAL",
  "Skill updates are not implemented yet.",
).toApiError();

export function mountSkillRoutes(
  app: Hono,
  { catalog, skills, plans }: ServerServices,
): void {
  const {
    listSkills,
    getSkill,
    listSkillUpdates,
    inspectSkillSource,
    planSkillInstall,
    planSkillToggle,
    planSkillAssign,
    planSkillUninstall,
    planSkillUpdate,
  } = apiRoutes;

  app.get(listSkills.path, async (c) => c.json(await catalog.skills()));
  app.get(listSkillUpdates.path, (c) => c.json(updatesUnavailable, 501));
  app.get(getSkill.path, async (c) => {
    const skill = await catalog.skill(c.req.param("name"));
    return c.json({ ...skill, files: skill.files.slice(0, MAX_SKILL_FILES) });
  });

  app.post(inspectSkillSource.path, async (c) => {
    const { source } = await readJsonBody(c, inspectSkillSource.request);
    return c.json(await skills.inspectSource(source));
  });
  app.post(planSkillInstall.path, async (c) => {
    const input = await readJsonBody(c, planSkillInstall.request);
    return c.json(await plans.toDto(await skills.planInstall(input)));
  });
  app.post(planSkillToggle.path, async (c) => {
    const input = await readJsonBody(c, planSkillToggle.request);
    return c.json(await plans.toDto(await skills.planToggle(input)));
  });
  app.post(planSkillAssign.path, async (c) => {
    const input = await readJsonBody(c, planSkillAssign.request);
    return c.json(await plans.toDto(await skills.planAssign(input)));
  });
  app.post(planSkillUninstall.path, async (c) => {
    const input = await readJsonBody(c, planSkillUninstall.request);
    return c.json(await plans.toDto(await skills.planUninstall(input)));
  });
  app.post(planSkillUpdate.path, async (c) => {
    await readJsonBody(c, planSkillUpdate.request);
    return c.json(updatesUnavailable, 501);
  });
}
