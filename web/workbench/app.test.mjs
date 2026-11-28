// Wiring test for the browser workbench, run headless with a DOM stub.
//
// `web/v0` locks kernel behavior; this locks the *screen's* wiring: that the
// policy edited into the textarea is the one bound into the token, that an
// edit to the rules between Approve and Execute is refused (while a
// comment-only edit is not), and that Execute re-evaluates the policy
// (including payload rules and fail-closed parse errors) before any effect.
// No browser, no install: `node --test` in this directory.
import assert from "node:assert/strict";
import test from "node:test";

class El {
  constructor() {
    this.value = "";
    this.textContent = "";
    this.innerHTML = "";
    this.hidden = false;
    this.disabled = false;
    this.title = "";
    this.style = {};
    this.className = "";
    this.onclick = null;
    this.children = [];
    this.classList = { add() {}, remove() {}, toggle() {} };
  }
  addEventListener() {}
  appendChild(child) {
    this.children.push(child);
  }
  querySelectorAll() {
    return [];
  }
  setAttribute() {}
}

const els = new Map();
globalThis.document = {
  getElementById(id) {
    if (!els.has(id)) els.set(id, new El());
    return els.get(id);
  },
  createElement() {
    return new El();
  },
};

const el = (id) => globalThis.document.getElementById(id);
const detail = () => el("detail").innerHTML;

await import("./app.js");

// Compile and simulate under `compilePolicy`, approve (binding the policy in
// the box at that moment), then hand back the execute handler so the caller
// can change the policy first.
async function prepare(sentence, compilePolicy, approvePolicy) {
  el("policy").value = compilePolicy;
  el("nl").value = sentence;
  el("btn-compile").onclick();
  el("a-sim").onclick();
  el("policy").value = approvePolicy;
  await el("a-appr").onclick();
  return el("a-exec").onclick;
}

test("an edit between approve and execute is refused", async () => {
  const exec = await prepare("Write file notes.txt with contents hello", "", "");
  el("policy").value = "deny containing password";
  await exec();
  assert.match(detail(), /policy modified since approval/);
  assert.match(el("scratch-list").innerHTML, /Empty/);
});

test("the policy gate denies a denied payload at execute", async () => {
  const policy = "deny containing password";
  const exec = await prepare(
    "Write file notes.txt with contents password123",
    "",
    policy,
  );
  el("policy").value = policy;
  await exec();
  assert.match(detail(), /policy: deny containing password/);
  assert.match(detail(), /PolicyEvaluated/);
  assert.match(el("scratch-list").innerHTML, /Empty/);
});

test("a clean payload under the same policy executes", async () => {
  const policy = "deny containing password";
  const exec = await prepare("Write file notes.txt with contents hello", policy, policy);
  el("policy").value = policy;
  await exec();
  assert.match(detail(), /output: wrote scratch\/notes.txt \(5 bytes\)/);
});

// The token binds the canonical rules, not the textarea bytes: comments and
// blank lines are not a policy change, so this must still execute. Without
// this case, hashing the raw text on both sides would pass every other test.
test("a comment-only policy edit is not a binding change", async () => {
  const policy = "deny containing password";
  const exec = await prepare("Write file notes.txt with contents hello", "", policy);
  el("policy").value = `# tightened after approval\n\n${policy}\n`;
  await exec();
  assert.match(detail(), /output: wrote scratch\/notes.txt \(5 bytes\)/);
});

test("an unparseable policy fails closed at execute", async () => {
  const exec = await prepare("Write file two.txt with contents hi", "", "");
  el("policy").value = "\nfrobnicate everything\n";
  await exec();
  assert.match(detail(), /Policy unloadable \(fail-closed\)/);
});

test("echo is gated on its payload", async () => {
  const policy = "deny containing ping";
  const exec = await prepare("Echo this message: ping", "", policy);
  el("policy").value = policy;
  await exec();
  assert.match(detail(), /policy: deny containing ping/);
  assert.ok(!detail().includes("output: ping"));
});

test("a clean echo executes", async () => {
  const exec = await prepare("Echo this message: pong", "", "");
  await exec();
  assert.match(detail(), /output: pong/);
});
