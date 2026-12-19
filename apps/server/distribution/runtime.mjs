import { createServer } from "node:http";
import assert from "node:assert/strict";
import health from "../api/health.js";

const smoke = process.argv[2] === "--smoke";
const server = createServer((req, res) => {
  if (req.url === "/api/health") return health(req, res);
  res.writeHead(404).end();
});
server.listen(smoke ? 0 : 8080, smoke ? "127.0.0.1" : "0.0.0.0", async () => {
  if (!smoke) return;
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    const response = await fetch(base + "/api/health");
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      service: "outpost-server", status: "unavailable", messaging: "disabled"
    });
    assert.equal((await fetch(base + "/api/health", {method:"POST"})).status, 405);
    assert.equal((await fetch(base + "/v1/messages", {method:"POST"})).status, 404);
  } finally {
    server.close();
  }
});
