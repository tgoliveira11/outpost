import {test} from "node:test";
import assert from "node:assert/strict";
import {claimMetrics} from "../lib/claim-metrics.mjs";

test("sample counts null leases, never serializes results or errors",async()=>{
  const lines=[];
  const sample=claimMetrics("cron",1,line=>lines.push(line));
  await sample.query("legacy",()=>[]);
  await sample.query("project",()=>[{lease:null}]);
  await sample.query("project",()=>[{lease:"private"}]);
  await assert.rejects(sample.query("project",()=>{throw Error("private")}));
  sample.flush();
  assert.equal(lines.length,1);
  assert.ok(!lines[0].includes("private"));
  const {project,legacy}=JSON.parse(lines[0]).counts;
  assert.deepEqual([project.calls,project.empty,project.errors,legacy.empty],[3,1,1,1]);
});
