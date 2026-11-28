import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compileRules,
  localPropose,
  simulateStatic,
  foldEvents,
  parsePolicyLenient,
  lintPolicy,
  evaluateExecutePolicy,
  hostVerb,
  requiresApproval,
  intentDigest,
  policyDigest,
  ECHO_CAPABILITY,
  READ_CAPABILITY,
  FETCH_NO_ALLOW_RULE,
} from "./browser-api.ts";

describe("workbench binds to web/v0 exports", () => {
  it("compiles the six canonical sentences the instrument lists", () => {
    assert.equal(compileRules("Echo this message: ping").ok, true);
    assert.equal(
      compileRules("Write file notes.txt with contents hello").ok,
      true,
    );
    assert.equal(compileRules("Read file notes.txt").ok, true);
    assert.equal(
      compileRules("Append file notes.txt with contents more").ok,
      true,
    );
    assert.equal(compileRules("List files under notes").ok, true);
    assert.equal(compileRules("Fetch https://api.example.com").ok, true);
  });

  it("proposes a loose echo onto a canonical sentence", () => {
    const p = localPropose("say hello");
    assert.equal(p.ok, true);
    if (p.ok) assert.match(p.canonical, /^Echo this message:/);
  });

  it("dry-run previews write and default-denies fetch without allow rule", () => {
    const write = compileRules("Write file notes.txt with contents hello");
    assert.equal(write.ok, true);
    if (!write.ok) return;
    const preview = simulateStatic(write.ir);
    assert.equal(preview.effects_preview?.[0]?.kind, "write");

    const fetch = compileRules("Fetch https://api.example.com");
    assert.equal(fetch.ok, true);
    if (!fetch.ok) return;
    const denied = simulateStatic(fetch.ir);
    assert.equal(denied.effects_preview?.[0]?.kind, "denied");
    assert.equal(denied.effects_preview?.[0]?.reason, FETCH_NO_ALLOW_RULE);
  });

  it("folds compiled → simulated from the same helper the UI uses", () => {
    const folded = foldEvents([
      { kind: "IntentCompiled", payload: {} },
      { kind: "IntentSimulated", payload: { notes: [] } },
    ]);
    assert.equal(folded.status, "simulated");
  });

  it("lints an empty policy as usable", () => {
    const { policy, issues } = parsePolicyLenient("");
    assert.equal(issues.length, 0);
    assert.equal(policy.rules.length, 0);
    assert.equal(lintPolicy("").length, 0);
  });

  it("re-evaluates policy at execute time against the action text", () => {
    const write = compileRules("Write file notes.txt with contents password123");
    assert.equal(write.ok, true);
    if (!write.ok) return;
    const task = write.ir.tasks[0];
    const { policy } = parsePolicyLenient("deny containing password\n");

    // A policy tightened (or written) after the dry run still blocks execution.
    const denied = evaluateExecutePolicy(
      policy,
      task.capabilities[0],
      task.target_path,
      task.description,
    );
    assert.equal(denied.verb, "write");
    assert.equal(denied.text, "scratch/notes.txt password123");
    assert.equal(denied.decision.kind, "deny");
    if (denied.decision.kind === "deny") {
      assert.equal(denied.decision.reason, "deny containing password");
    }

    // Same path, innocuous payload: the rule matches the contents.
    const allowed = evaluateExecutePolicy(
      policy,
      task.capabilities[0],
      task.target_path,
      "hello",
    );
    assert.equal(allowed.decision.kind, "allow");

    // read/list carry the path alone, so payload text never leaks into them.
    const read = evaluateExecutePolicy(
      policy,
      READ_CAPABILITY,
      "scratch/notes.txt",
      "password123",
    );
    assert.equal(read.text, "scratch/notes.txt");
    assert.equal(read.decision.kind, "allow");
  });

  it("gates echo on its payload, like the CLI's execute path", () => {
    const { policy } = parsePolicyLenient("deny containing ping\n");
    assert.equal(hostVerb(ECHO_CAPABILITY), "echo");
    const echo = evaluateExecutePolicy(policy, ECHO_CAPABILITY, "", "ping");
    assert.equal(echo.text, "ping");
    assert.equal(echo.decision.kind, "deny");
    const clean = evaluateExecutePolicy(policy, ECHO_CAPABILITY, "", "pong");
    assert.equal(clean.decision.kind, "allow");
  });

  it("binds approvals to the intent bytes and the policy", async () => {
    const write = compileRules("Write file notes.txt with contents hello");
    assert.equal(write.ok, true);
    if (!write.ok) return;
    const before = await intentDigest(write.ir);
    // Editing the payload after approval changes the digest the token signed.
    const edited = {
      ...write.ir,
      tasks: [{ ...write.ir.tasks[0], description: "hello and more" }],
    };
    assert.notEqual(await intentDigest(edited), before);
    // Comments and blank lines are not part of the policy digest.
    const { policy: a } = parsePolicyLenient("deny read matching *.key\n");
    const { policy: b } = parsePolicyLenient("# note\n\ndeny read matching *.key\n");
    assert.equal(await policyDigest(a), await policyDigest(b));
    const { policy: c } = parsePolicyLenient("deny read matching *.pem\n");
    assert.notEqual(await policyDigest(c), await policyDigest(a));
  });

  it("surfaces require approval for the auto-approve gate", () => {
    const { policy } = parsePolicyLenient("require approval write\n");
    assert.equal(requiresApproval(policy, "write"), true);
    assert.equal(requiresApproval(policy, "read"), false);
  });
});
