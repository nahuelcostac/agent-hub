import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export default async function setup() {
  const previousHome = process.env.HOME;
  const home = await mkdtemp(join(tmpdir(), "agent-hub-test-"));
  process.env.HOME = home;

  return async () => {
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    await rm(home, { recursive: true, force: true });
  };
}
