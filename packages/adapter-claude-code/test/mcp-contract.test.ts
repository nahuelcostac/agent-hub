import { runAdapterContractSuite } from "@agent-hub/core/testing";
import { fixtures } from "@agent-hub/testkit";
import { createClaudeCodeAdapter } from "../src/index.js";

runAdapterContractSuite(createClaudeCodeAdapter, {
  emptyHome: fixtures.emptyHome,
  populatedHome: fixtures.populatedHome,
});
