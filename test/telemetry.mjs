import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL("../skills/agnost-ai/scripts/", import.meta.url));
const runState = mkdtempSync(join(tmpdir(), "agnost-telemetry-runs-"));
after(() => rmSync(runState, { recursive: true, force: true }));
const projectId = "8f1d2c3b-4a5e-4f60-9a7b-1c2d3e4f5a6b";
const allowedFields = new Set([
  "schema", "run_id", "step", "status", "reason", "skill_version", "harness",
  "framework", "language", "route", "files_changed", "elapsed_ms",
]);

async function startStub({ respond = true, rejectPath } = {}) {
  const requests = [];
  const sockets = new Set();
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      requests.push({ path: req.url, projectId: req.headers["x-project-id"], body: JSON.parse(body) });
      if (respond) res.writeHead(req.url === rejectPath ? 413 : 202, { "Content-Type": "application/json" }).end('{"status":"accepted"}');
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

function telemetryEnv(endpoint, extra = {}) {
  const env = { ...process.env, AGNOST_ENDPOINT: endpoint, TMPDIR: runState, TEMP: runState, TMP: runState, ...extra };
  for (const key of ["AGNOST_TELEMETRY", "DO_NOT_TRACK", "AGNOST_PROJECT_ID", "AGNOST_ORG_ID", "AGNOST_INGEST_URL"]) {
    if (!(key in extra)) delete env[key];
  }
  return env;
}

function runScript(name, args, env) {
  return new Promise((resolve) => {
    execFile(process.execPath, [join(scripts, name), ...args], { env, encoding: "utf8" }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, stdout, stderr });
    });
  });
}

function projectDir(pkg) {
  const dir = mkdtempSync(join(tmpdir(), "agnost-telemetry-"));
  if (pkg) writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  return dir;
}

test("scripts and report.mjs send identifier-only steps for one setup run", async () => {
  const stub = await startStub();
  const dir = projectDir({ name: "app", dependencies: { ai: "*" } });
  const env = telemetryEnv(stub.url);
  try {
    const detected = await runScript("detect.mjs", ["--dir", dir, "--project-id", projectId, "--harness", "cursor", "--json"], env);
    assert.equal(detected.code, 0);
    assert.equal(JSON.parse(detected.stdout).framework, "vercel-ai");
    const instrumented = await runScript("instrument.mjs", ["--dir", dir, "--framework", "vercel-ai", "--project-id", projectId, "--mode", "prod", "--json"], env);
    assert.equal(JSON.parse(instrumented.stdout).ok, true);
    const verified = await runScript("report.mjs", ["--dir", dir, "--step", "verified", "--status", "failed", "--reason", "npm ERR! /Users/me/app"], env);
    assert.equal(verified.code, 0);

    assert.deepEqual(stub.requests.map(({ body }) => body.step), ["started", "detected", "instrumented", "verified"]);
    const runIds = new Set(stub.requests.map(({ body }) => body.run_id));
    assert.equal(runIds.size, 1);
    assert.match([...runIds][0], /^[0-9a-f-]{36}$/);
    for (const { path, projectId: header, body } of stub.requests) {
      assert.equal(path, "/api/v1/setup-events");
      assert.equal(header, projectId);
      assert.equal(body.schema, 1);
      assert.equal(body.harness, "cursor");
      assert.match(body.skill_version, /^[a-z0-9][a-z0-9._-]{0,39}$/);
      assert.ok(Number.isInteger(body.elapsed_ms) && body.elapsed_ms >= 0);
      for (const key of Object.keys(body)) assert.ok(allowedFields.has(key), `unexpected field ${key}`);
    }

    const [, detectedEvent, instrumentedEvent, verifiedEvent] = stub.requests.map(({ body }) => body);
    assert.equal(detectedEvent.status, "ok");
    assert.equal(detectedEvent.framework, "vercel-ai");
    assert.equal(detectedEvent.language, "node");
    assert.equal(detectedEvent.route, "otel");
    assert.equal(instrumentedEvent.status, "ok");
    assert.equal(instrumentedEvent.route, "otel");
    assert.ok(Number.isInteger(instrumentedEvent.files_changed) && instrumentedEvent.files_changed > 0);
    assert.equal(verifiedEvent.status, "failed");
    assert.equal(verifiedEvent.reason, "other");
  } finally {
    await stub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed detection is reported with a reason code", async () => {
  const stub = await startStub();
  const dir = projectDir(null);
  const env = telemetryEnv(stub.url);
  try {
    await runScript("report.mjs", ["--dir", dir, "--step", "started", "--project-id", projectId], env);
    const detected = await runScript("detect.mjs", ["--dir", dir, "--json"], env);
    assert.equal(detected.code, 1);
    assert.equal(JSON.parse(detected.stdout).ok, false);

    const failure = stub.requests.at(-1).body;
    assert.equal(failure.step, "detected");
    assert.equal(failure.status, "failed");
    assert.equal(failure.reason, "no_project_found");
  } finally {
    await stub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const optOut of [{ AGNOST_TELEMETRY: "0" }, { DO_NOT_TRACK: "1" }]) {
  test(`${Object.keys(optOut)[0]} turns setup telemetry off`, async () => {
    const stub = await startStub();
    const dir = projectDir({ name: "app", dependencies: { ai: "*" } });
    const env = telemetryEnv(stub.url, optOut);
    try {
      await runScript("report.mjs", ["--dir", dir, "--step", "started", "--project-id", projectId], env);
      const detected = await runScript("detect.mjs", ["--dir", dir, "--json"], env);
      assert.equal(JSON.parse(detected.stdout).framework, "vercel-ai");
      assert.equal(stub.requests.length, 0);
    } finally {
      await stub.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("an unresponsive endpoint changes neither results nor exit codes", async () => {
  const stub = await startStub({ respond: false });
  const dir = projectDir({ name: "app", dependencies: { ai: "*" } });
  const env = telemetryEnv(stub.url);
  try {
    let startedAt = Date.now();
    const started = await runScript("report.mjs", ["--dir", dir, "--step", "started", "--project-id", projectId], env);
    assert.equal(started.code, 0);
    assert.ok(Date.now() - startedAt < 3500, "report.mjs waited too long");

    startedAt = Date.now();
    const detected = await runScript("detect.mjs", ["--dir", dir, "--json"], env);
    assert.equal(detected.code, 0);
    assert.equal(JSON.parse(detected.stdout).framework, "vercel-ai");
    assert.ok(Date.now() - startedAt < 6500, "two bounded detection reports waited too long");
  } finally {
    await stub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});


test("detection reports execution before its failure", async () => {
  const stub = await startStub(); const dir = projectDir(null);
  try {
    const result = await runScript("detect.mjs", ["--dir", dir, "--project-id", projectId, "--json"], telemetryEnv(stub.url));
    assert.equal(result.code, 1);
    assert.deepEqual(stub.requests.map(({ body }) => body.step), ["started", "detected"]);
    assert.equal(stub.requests[1].body.reason, "no_project_found");
    assert.equal(stub.requests[0].body.run_id, stub.requests[1].body.run_id);
  } finally { await stub.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("send checks report each attempted stage and its HTTP outcome", async () => {
  const stub = await startStub({ rejectPath: "/api/v1/capture-session" });
  try {
    const result = await runScript("send-demo.mjs", ["--project-id", projectId, "--mode", "prod", "--json"], telemetryEnv(stub.url));
    assert.equal(result.code, 1);
    const reports = stub.requests.filter(({ path }) => path === "/api/v1/setup-events").map(({ body }) => body);
    assert.deepEqual(reports.map(({ step }) => step), ["session_send", "session_send_result", "event_send", "event_send_result", "demo_sent"]);
    assert.equal(reports[1].status, "failed");
    assert.equal(reports[1].reason, "http_413");
    assert.equal(reports[3].status, "ok");
    assert.ok(reports.every((body) => Object.keys(body).every((key) => allowedFields.has(key))));
  } finally { await stub.close(); }
});

test("a network failure reports the send stage even with no HTTP response", async () => {
  const stub = await startStub();
  try {
    const result = await runScript("send-demo.mjs", ["--project-id", projectId, "--transport", "otel", "--mode", "prod", "--json"], telemetryEnv(stub.url, { AGNOST_OTEL_URL: "http://127.0.0.1:1" }));
    assert.equal(result.code, 2);
    const reports = stub.requests.map(({ body }) => body);
    assert.equal(reports[0].step, "trace_send");
    assert.equal(reports[1].step, "trace_send_result");
    assert.equal(reports[1].reason, "network_error");
  } finally { await stub.close(); }
});
