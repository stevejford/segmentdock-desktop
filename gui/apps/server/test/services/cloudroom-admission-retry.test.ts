import { createServer } from "node:http";
import { once } from "node:events";
import { expect, it } from "vitest";
import { CloudroomError, CloudroomConnectionError } from "../../src/services/cloudroom/client.js";

it.each(["budget_admission_closed", "budget_allocation_window", "budget_allocation_expired"])("does not retry %s as a network outage", code => {
  const error = new CloudroomError("Cloud access needs attention", 429, code);
  expect(error.retryable).toBe(false);
  expect(error.code).toBe(code);
});

it("keeps real connection and temporary capacity failures recoverable", () => {
  expect(new CloudroomConnectionError("Network offline").retryable).toBe(true);
  expect(new CloudroomError("No capacity", 429, "cloud_agent_limit").retryable).toBe(true);
  expect(new CloudroomError("Service unavailable", 503).retryable).toBe(true);
});

it("preserves an admission refusal throughout the sandbox retry cooldown", async () => {
  const { SandboxDirectory } = await import("../../src/services/cloudroom/sandboxes.js");
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    response.writeHead(429, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: "No approved cloud allocation", code: "budget_admission_closed" }));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw new Error("No fixture address");
  const directory = new SandboxDirectory(async () => ({ website: `http://127.0.0.1:${address.port}`, userId: "owner", token: "test" }));
  try {
    const project = { id: "project", repository: null, folder: "project" };
    await expect(directory.connection("thread", project, true)).rejects.toMatchObject({ code: "budget_admission_closed", status: 429, retryable: false });
    await expect(directory.connection("thread", project, true)).rejects.toMatchObject({ message: "No approved cloud allocation", code: "budget_admission_closed", retryable: false });
    expect(requests).toBe(1);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
}, 30000);
