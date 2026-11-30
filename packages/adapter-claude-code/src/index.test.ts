import { expect, test } from "vitest";
import * as entryPoint from "./index.js";

test("loads the package entry point", () => {
  expect(entryPoint).toBeDefined();
});
