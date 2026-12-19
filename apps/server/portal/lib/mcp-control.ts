import "server-only";
import { activationApproved, centralAuthEnabled } from "../runtime/src/activation.mjs";

export const mcpPurpose = "outpost:mcp:clients:v1";
export const mcpEnabled = () => activationApproved() === true && centralAuthEnabled() === true;
