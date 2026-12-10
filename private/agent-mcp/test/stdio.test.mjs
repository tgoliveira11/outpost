import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { mcpNodeRequirementError } from "../../../agent-mcp/cli.mjs";

const cli = new URL("../../../agent-mcp/cli.mjs", import.meta.url).pathname;
const host = new URL("./fixtures/synthetic-host.mjs", import.meta.url).pathname;
const knownId = "11111111-1111-4111-8111-111111111111";
const ambiguousId = "44444444-4444-4444-8444-444444444444";
const missingId = "33333333-3333-4333-8333-333333333333";
const brokenId = "22222222-2222-4222-8222-222222222222";

/**
 * Child-process stdio against @modelcontextprotocol/client 2.4.0.
 * The host is synthetic. This file is not a database end-to-end test.
 */
describe("private agent stdio protocol", () => {
  it("negotiates stdio, projects results, and rejects extra fields", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cli, "--host-module", host],
      env: { PATH: process.env.PATH ?? "" },
      stderr: "pipe",
    });
    transport.stderr?.on("data", () => {});
    const client = new Client({ name: "outpost-agent-mcp-test", version: "0.0.0" });
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      const names = listed.tools.map((tool) => tool.name).sort();
      assert.deepEqual(names, ["outpost_action_status", "outpost_request_action"]);

      const requested = await client.callTool({
        name: "outpost_request_action",
        arguments: { action: "send_email", reference: "order-100" },
      });
      assert.notEqual(requested.isError, true);
      const requestBody = JSON.parse(textOf(requested));
      assert.deepEqual(requestBody, {
        id: knownId,
        state: "queued",
        channel: "email",
      });
      assert.equal(JSON.stringify(requestBody).includes("must-not-leak"), false);

      const message = await client.callTool({
        name: "outpost_request_action",
        arguments: { action: "post_message", reference: "held" },
      });
      assert.deepEqual(JSON.parse(textOf(message)), {
        id: knownId,
        state: "queued",
        reason: "suppressed",
        channel: "inbox",
      });

      const refused = await client.callTool({
        name: "outpost_request_action",
        arguments: { action: "refuse_action", reference: "order-100" },
      });
      assert.notEqual(refused.isError, true);
      const refusedBody = JSON.parse(textOf(refused));
      assert.deepEqual(refusedBody, { state: "refused", reason: "policy_refused" });
      assert.equal("id" in refusedBody, false);
      assert.equal(textOf(refused).includes("must-not-leak"), false);
      assert.equal(textOf(refused).includes("support-ticket"), false);

      const ambiguous = await client.callTool({
        name: "outpost_request_action",
        arguments: { action: "ambiguous_send", reference: "order-100" },
      });
      assert.notEqual(ambiguous.isError, true);
      const ambiguousBody = JSON.parse(textOf(ambiguous));
      assert.deepEqual(ambiguousBody, {
        id: ambiguousId,
        state: "acceptance_unknown",
        reason: "acceptance_uncertain",
        channel: "email",
      });
      assert.equal(textOf(ambiguous).includes("re_secret"), false);
      assert.equal(textOf(ambiguous).includes("transcript"), false);
      assert.equal(textOf(ambiguous).includes("sent"), false);

      const legacy = await client.callTool({
        name: "outpost_request_action",
        arguments: { action: "legacy_commit", reference: "order-100" },
      });
      assert.equal(legacy.isError, true);
      assert.deepEqual(JSON.parse(textOf(legacy)), { error: "unavailable" });
      assert.equal(textOf(legacy).includes("committed"), false);
      assert.equal(textOf(legacy).includes("must-not-leak"), false);

      const status = await client.callTool({
        name: "outpost_action_status",
        arguments: { id: knownId },
      });
      assert.deepEqual(JSON.parse(textOf(status)), {
        id: knownId,
        state: "available",
        channel: "inbox",
      });
      assert.equal(textOf(status).includes("transcript"), false);
      assert.equal(textOf(status).includes("free text"), false);
      assert.equal(textOf(status).includes("re_secret"), false);

      const missing = await client.callTool({
        name: "outpost_action_status",
        arguments: { id: missingId },
      });
      assert.notEqual(missing.isError, true);
      assert.deepEqual(JSON.parse(textOf(missing)), { result: "not_found" });

      const exploded = await client.callTool({
        name: "outpost_request_action",
        arguments: { action: "explode", reference: "order-100" },
      });
      assert.equal(exploded.isError, true);
      assert.deepEqual(JSON.parse(textOf(exploded)), { error: "unavailable" });
      assert.equal(textOf(exploded).includes("secret"), false);

      const statusExploded = await client.callTool({
        name: "outpost_action_status",
        arguments: { id: brokenId },
      });
      assert.equal(statusExploded.isError, true);
      assert.equal(textOf(statusExploded).includes("password"), false);

      const extra = await client.callTool({
        name: "outpost_request_action",
        arguments: {
          action: "send_email",
          reference: "order-100",
          tenant: "acme",
          to: "person@example.com",
          subject: "Hello",
          html: "<p>Hi</p>",
        },
      });
      assert.equal(extra.isError, true);
      assert.equal(textOf(extra).includes("must-not-leak"), false);
      assert.equal(textOf(extra).includes(knownId), false);

      const extraStatus = await client.callTool({
        name: "outpost_action_status",
        arguments: { id: knownId, secret: "nope" },
      });
      assert.equal(extraStatus.isError, true);
      assert.equal(textOf(extraStatus).includes("transcript"), false);

      const badAction = await client.callTool({
        name: "outpost_request_action",
        arguments: { action: "has space", reference: "order-100" },
      });
      assert.equal(badAction.isError, true);

      const badId = await client.callTool({
        name: "outpost_action_status",
        arguments: { id: "not-a-uuid" },
      });
      assert.equal(badId.isError, true);
      assert.equal(textOf(badId).includes("not_found"), false);
    } finally {
      await client.close();
    }
  });
});

/**
 * @param {{ content?: Array<{ type?: string, text?: string }> }} result
 */
describe("mcp node requirement", () => {
  it("requires Node 20 and names the root package engine", () => {
    assert.equal(mcpNodeRequirementError("v20.0.0"), null);
    assert.equal(mcpNodeRequirementError("v24.23.0"), null);
    const older = mcpNodeRequirementError("v18.17.0");
    assert.match(older ?? "", /Node\.js 20 or newer/);
    assert.match(older ?? "", /18\.17\.0/);
  });
});

function textOf(result) {
  const block = result.content?.find((item) => item.type === "text");
  assert.ok(block?.text);
  return block.text;
}
