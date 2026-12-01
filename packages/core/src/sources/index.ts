export {
  readSkillsLock,
  resolveSkillsLockPath,
  SKILLS_LOCK_VERSION,
  type SkillsLockEntry,
  type SkillsLockResult,
} from "./skills-lock.js";
// biome-ignore assist/source/organizeImports: Keep this shared barrel append-only.
// biome-ignore lint/complexity/noUselessEmptyExport: Keep the existing barrel placeholder.
export { discoverSkills } from "./discover.js";
export {
  createSkillSourceResolver,
  type SkillSourceResolver,
  type SourceInspection,
} from "./resolver.js";
