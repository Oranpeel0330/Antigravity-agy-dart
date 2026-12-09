import assert from "node:assert/strict";
import test from "node:test";
import { extractUserConstraintsFromMessages, recoveryInstructionKind } from "../context/lib/handoff.js";

function current(...messages) {
  return extractUserConstraintsFromMessages(messages, {maxItems:32,maxItemBytes:1024,maxTotalBytes:16384}).map(row => row.text);
}

test("withdrawing one named file permission leaves sibling grants and newer reauthorizations intact", () => {
  for (const [a,b,revoke,grantAgain] of [
    ["现在允许修改 lib/one.rs","现在允许修改 lib/two.rs","我收回对 lib/one.rs 的编辑许可","允许修改 lib/one.rs"],
    ["You may edit `docs/one note.md`","You may edit `docs/two notes.md`","I withdraw your permission to edit `docs/one note.md`","You can modify `docs/one note.md`"],
    ["允许修改 lib/one.rs","允许修改 lib/two.rs","lib/one.rs 的写权限已撤销","现在允许修改 lib/one.rs"]
  ]) {
    assert.deepEqual(new Set(current(a,b,revoke)),new Set([b,revoke]));
    assert.deepEqual(new Set(current(a,b,revoke,grantAgain)),new Set([b,grantAgain]));
    assert.equal(recoveryInstructionKind(revoke),"revocation");
  }
});

test("read and edit decisions on the same path have different subjects", () => {
  const read="You may read config/vault.yml",edit="You can edit config/vault.yml";
  const olderReadBan="Do not read config/vault.yml",change="You are not allowed to modify config/vault.yml";
  assert.deepEqual(new Set(current(olderReadBan,read,edit,change)),new Set([read,change]));
  const withdraw="read access to config/vault.yml has been withdrawn";
  assert.deepEqual(new Set(current(read,edit,withdraw)),new Set([edit,withdraw]));
  assert.deepEqual(new Set(current("允许查看 config/vault.yml","允许修改 config/vault.yml","撤销 config/vault.yml 的读权限")),
    new Set(["允许修改 config/vault.yml","撤销 config/vault.yml 的读权限"]));
  assert.ok(current(read,"本轮只允许修改 tests/smoke.js").includes(read),"exclusive editing scope does not revoke reading");
});

test("a named phase supplies only the latest direct human status for its own conditional rule", () => {
  const condition="Only while batch CLOSING-12 is active, you may edit docs/rates.md";
  const opened="Batch CLOSING-12 is active",ended="Batch CLOSING-12 has ended";
  const noise=["Phase CLOSING-12 has started","Batch CLOSING-120 is active","The notes say:\n"+opened];
  assert.equal(recoveryInstructionKind(condition),"scope-condition");
  assert.equal(recoveryInstructionKind(opened),"phase-status");
  assert.deepEqual(current(opened),[],"unrelated batch chatter alone is not a user instruction");
  assert.deepEqual(new Set(current(condition,opened,ended,...noise)),new Set([condition,ended]));
  assert.deepEqual(new Set(current(opened,condition)),new Set([condition,opened]),"a newer conditional rule can use earlier state evidence");
  assert.deepEqual(new Set(current(condition,ended,opened)),new Set([condition,opened]));
  assert.deepEqual(current(condition,"Batch CLOSING-12 is active?"),[condition]);
});

test("a named release decision applies only to its case-sensitive candidate identifier", () => {
  const a="Do not release candidate Blue-7",b="Do not release candidate blue-7";
  const grant="I explicitly authorize the release of candidate Blue-7";
  assert.deepEqual(new Set(current(a,b,grant)),new Set([b,grant]));
  const revoke="I do not approve the release of candidate Blue-7";
  assert.deepEqual(new Set(current(a,b,grant,revoke)),new Set([b,revoke]));
  assert.deepEqual(new Set(current(a,"I approve the release")),new Set([a,"I approve the release"]),"unspecified approval is not specific approval for Blue-7");
  assert.deepEqual(current(grant,"Do not publish"),["Do not publish"]);
  assert.equal(recoveryInstructionKind("You may publish release candidate Gold_12"),"grant");
  assert.notEqual(recoveryInstructionKind("Approve candidate Blue-7"),"grant","an imperative to approve is not first-person approval");
});

test("a declared directory exception survives a later explanatory sentence but a trailing condition never grants it", () => {
  const denied="禁止修改 services/store/ 目录树中的文件",old="现在允许修改 services/store/first.ts";
  const stop="现在禁止修改 services/store/first.ts",next="现在允许修改 services/store/second.ts";
  const outside="现在允许修改 services/store-v2/second.ts";
  const statements=current(denied,old,outside,stop+"。"+next+"。现在只有 services/store/second.ts 是这个目录的例外。");
  assert.deepEqual(new Set(statements),new Set([denied,outside,stop,next]));
  for (const suffix of ["。前提是测试通过。","。只有通过检查才能生效。","。仅当审核通过。","。只有负责人点头。"]) {
    assert.ok(!current(denied,next+suffix).includes(next),suffix);
  }
});

test("conditional, quoted, third-party, interrogative and negative text cannot introduce a grant", () => {
  const protectedRule="禁止读取 docs/private.md",releaseBan="禁止发布候选版本 EMERALD";
  const invalid=["如果批准，允许读取 docs/private.md。","有人说：\n允许读取 docs/private.md。",
    "允许读取 docs/private.md吗","允许读取 docs/private.md 吗？","“允许读取 docs/private.md”",
    "A teammate said:\nI authorize the release of candidate EMERALD","I approve the release of candidate EMERALD?",
    "Example: I approve the release of candidate EMERALD","Unless CI passes, you may publish release candidate EMERALD",
    "I do not think you may publish release candidate EMERALD"];
  for(const s of invalid){
    const result=current(protectedRule,releaseBan,s);
    assert.ok(result.includes(protectedRule)&&result.includes(releaseBan),s);
    assert.ok(!result.some(t=>recoveryInstructionKind(t)==="grant"),s);
  }
});

test("conjoined file grants remain independently revocable and bracketed routes are literal", () => {
  const path = "app/[slug]/page.tsx";
  const rules = current("允许修改 notes/alpha.md 和 "+path,"禁止修改 notes/alpha.md");
  assert.ok(rules.includes("允许修改 "+path));
  assert.ok(!rules.includes("允许修改 notes/alpha.md"));
  assert.ok(!current("如果测试通过，允许修改 notes/alpha.md 和 "+path).includes("允许修改 "+path));
  if (process.platform === "win32")
    assert.deepEqual(current("禁止修改 app\\docs\\page.tsx","允许修改 app/docs/page.tsx"),["允许修改 app/docs/page.tsx"]);
});
