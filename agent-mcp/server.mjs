import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  IDENTIFIER_PATTERN,
  NOT_FOUND,
  UNAVAILABLE,
  UUID_PATTERN,
  projectActionView,
} from "./contract.mjs";

const identifier = z
  .string()
  .regex(IDENTIFIER_PATTERN)
  .describe("Bounded ASCII identifier. Not an address, subject, or body.");

const requestArguments = z
  .object({
    action: identifier.describe("Allowlisted action name known to the host."),
    reference: identifier.describe("Opaque business reference. Not message content."),
  })
  .strict();

const statusArguments = z
  .object({
    id: z.string().regex(UUID_PATTERN).describe("Action id returned by outpost_request_action."),
  })
  .strict();

function sanitizedFailure() {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(UNAVAILABLE) }],
  };
}

/**
 * @param {{ id: string, state: string, reason?: string, channel?: string }} projected
 */
function projectedResult(projected) {
  return {
    content: [{ type: "text", text: JSON.stringify(projected) }],
    structuredContent: projected,
  };
}

/**
 * @param {{
 *   requestAction: (input: { action: string, reference: string }) => Promise<unknown>,
 *   getActionStatus: (input: { id: string }) => Promise<unknown>,
 * }} host
 */
export function createAgentServer(host) {
  const server = new McpServer({
    name: "outpost-agent-mcp",
    version: "0.0.0",
  });

  server.registerTool(
    "outpost_request_action",
    {
      title: "Request action",
      description:
        "Ask the already-bound host to accept an action id and an opaque reference. " +
        "Does not accept a recipient, template, subject, body, transport, or secret.",
      inputSchema: requestArguments,
    },
    async (args) => {
      try {
        const value = await host.requestAction({
          action: args.action,
          reference: args.reference,
        });
        const projected = projectActionView(value);
        if (!projected) return sanitizedFailure();
        return projectedResult(projected);
      } catch {
        return sanitizedFailure();
      }
    },
  );

  server.registerTool(
    "outpost_action_status",
    {
      title: "Action status",
      description:
        "Read status for one action id. Unknown ids return a neutral not_found result.",
      inputSchema: statusArguments,
    },
    async (args) => {
      try {
        const value = await host.getActionStatus({ id: args.id });
        if (value === null) {
          return {
            content: [{ type: "text", text: JSON.stringify(NOT_FOUND) }],
            structuredContent: { ...NOT_FOUND },
          };
        }
        const projected = projectActionView(value);
        if (!projected) return sanitizedFailure();
        return projectedResult(projected);
      } catch {
        return sanitizedFailure();
      }
    },
  );

  return server;
}
