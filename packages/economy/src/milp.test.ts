import assert from "node:assert/strict";
import { it } from "node:test";
import { solveLp } from "./milp.js";

it("does not cycle between equivalent setups with a tiny high-value yield", () => {
  const result = solveLp([100, 0, 0], [[1, -1e-10, -1e-10], [0, 1, 1]], [1, 1]);
  assert.equal(result.status, "optimal");
  assert.equal(result.value, 100 * (1 + 1e-10));
});
