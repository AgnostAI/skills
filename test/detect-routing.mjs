#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const detectScript = join(root, "skills/agnost-ai/scripts/detect.mjs");
process.env.AGNOST_TELEMETRY = "0";

const cases = [
  {
    name: "plain TypeScript app uses conversation SDK",
    pkg: { dependencies: {} },
    wantFramework: "conversation-ts",
  },
  {
    name: "dedicated TypeScript MCP server uses MCP wrapper",
    pkg: { dependencies: { "@modelcontextprotocol/sdk": "*" } },
    wantFramework: "mcp-ts",
  },
  {
    name: "mixed TypeScript app with MCP dependency prefers OpenInference OTel",
    pkg: { dependencies: { "@modelcontextprotocol/sdk": "*", openai: "*" } },
    wantFramework: "openai-ts",
    wantTransport: "otel",
  },
  {
    name: "Vercel AI app without OTel prefers a new OTel setup",
    pkg: { dependencies: { ai: "*", "@ai-sdk/openai": "*" } },
    wantFramework: "vercel-ai",
    wantTransport: "otel",
  },
  {
    name: "OpenAI TypeScript app without OTel prefers OpenInference OTel",
    pkg: { dependencies: { openai: "*", express: "*" } },
    wantFramework: "openai-ts",
    wantTransport: "otel",
  },
  {
    name: "app already using the conversation SDK keeps it",
    pkg: { dependencies: { ai: "*", agnostai: "*" } },
    wantFramework: "conversation-ts",
    wantTransport: "ingest",
  },
  {
    name: "MCP server already using the Agnost wrapper keeps it",
    pkg: { dependencies: { "@modelcontextprotocol/sdk": "*", agnost: "*", openai: "*" } },
    wantFramework: "mcp-ts",
    wantTransport: "ingest",
  },
  {
    name: "Vercel AI app with existing OTel setup keeps native telemetry",
    pkg: {
      dependencies: {
        ai: "*",
        "@opentelemetry/sdk-node": "*",
        "@opentelemetry/exporter-trace-otlp-proto": "*",
      },
    },
    wantFramework: "vercel-ai",
    wantTransport: "otel",
  },
];

for (const testCase of cases) {
  const dir = mkdtempSync(join(tmpdir(), "agnost-detect-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "agnost-detect-test",
        version: "1.0.0",
        type: "module",
        ...testCase.pkg,
      }, null, 2) + "\n"
    );

    const result = JSON.parse(execFileSync(
      process.execPath,
      [detectScript, "--dir", dir, "--json"],
      { encoding: "utf8" }
    ));

    if (result.framework !== testCase.wantFramework) {
      throw new Error(`${testCase.name}: got ${result.framework}, want ${testCase.wantFramework}`);
    }
    if (testCase.wantTransport && result.transport !== testCase.wantTransport) {
      throw new Error(`${testCase.name}: got ${result.transport}, want ${testCase.wantTransport}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

{
  const dir = mkdtempSync(join(tmpdir(), "agnost-detect-sdk-override-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "agnost-detect-sdk-override",
        version: "1.0.0",
        type: "module",
        dependencies: {
          ai: "*",
          "@opentelemetry/sdk-node": "*",
        },
      }, null, 2) + "\n"
    );

    const result = JSON.parse(execFileSync(
      process.execPath,
      [detectScript, "--dir", dir, "--strategy", "sdk", "--json"],
      { encoding: "utf8" }
    ));

    if (result.framework !== "conversation-ts" || result.transport !== "ingest") {
      throw new Error(`explicit SDK override: got ${result.framework}/${result.transport}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

{
  const dir = mkdtempSync(join(tmpdir(), "agnost-detect-python-otel-"));
  try {
    writeFileSync(
      join(dir, "requirements.txt"),
      "openai\nopentelemetry-sdk\nopentelemetry-exporter-otlp-proto-http\n"
    );

    const result = JSON.parse(execFileSync(
      process.execPath,
      [detectScript, "--dir", dir, "--json"],
      { encoding: "utf8" }
    ));

    if (result.framework !== "openai-py" || result.transport !== "otel") {
      throw new Error(`Python existing OTel route: got ${result.framework}/${result.transport}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const pythonCases = [
  {
    name: "OpenAI Python app without OTel prefers OpenInference OTel",
    requirements: "openai\nfastapi\n",
    wantFramework: "openai-py",
    wantTransport: "otel",
  },
  {
    name: "LangChain Python app without OTel prefers LangSmith OTel mode",
    requirements: "langchain\nlanggraph\n",
    wantFramework: "langchain-py",
    wantTransport: "otel",
  },
  {
    name: "Python MCP server keeps the MCP wrapper",
    requirements: "fastmcp\nopenai\n",
    wantFramework: "mcp-py",
    wantTransport: "ingest",
  },
  {
    name: "Python app already using the conversation SDK keeps it",
    requirements: "agnost\nopenai\n",
    wantFramework: "conversation-py",
    wantTransport: "ingest",
  },
  {
    name: "plain Python app uses conversation SDK",
    requirements: "requests\n",
    wantFramework: "conversation-py",
    wantTransport: "ingest",
  },
];

for (const testCase of pythonCases) {
  const dir = mkdtempSync(join(tmpdir(), "agnost-detect-python-"));
  try {
    writeFileSync(join(dir, "requirements.txt"), testCase.requirements);
    const result = JSON.parse(execFileSync(
      process.execPath,
      [detectScript, "--dir", dir, "--json"],
      { encoding: "utf8" }
    ));

    if (result.framework !== testCase.wantFramework || result.transport !== testCase.wantTransport) {
      throw new Error(`${testCase.name}: got ${result.framework}/${result.transport}, want ${testCase.wantFramework}/${testCase.wantTransport}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const liveKitCases = [
  {
    name: "LiveKit Agents TypeScript uses native OTLP",
    file: "package.json",
    content: JSON.stringify({
      name: "livekit-ts-test",
      version: "1.0.0",
      type: "module",
      dependencies: { "@livekit/agents": "*" },
    }, null, 2) + "\n",
    wantFramework: "livekit-ts",
    wantLanguage: "node",
  },
  {
    name: "LiveKit Agents Python uses native OTLP",
    file: "requirements.txt",
    content: "livekit-agents[openai]\n",
    wantFramework: "livekit-py",
    wantLanguage: "python",
  },
];

for (const testCase of liveKitCases) {
  const dir = mkdtempSync(join(tmpdir(), "agnost-detect-livekit-"));
  try {
    writeFileSync(join(dir, testCase.file), testCase.content);
    const result = JSON.parse(execFileSync(
      process.execPath,
      [detectScript, "--dir", dir, "--strategy", "otel", "--json"],
      { encoding: "utf8" }
    ));

    if (result.framework !== testCase.wantFramework || result.language !== testCase.wantLanguage) {
      throw new Error(`${testCase.name}: got ${result.framework}/${result.language}, want ${testCase.wantFramework}/${testCase.wantLanguage}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`PASS: ${cases.length + pythonCases.length + liveKitCases.length + 2} detect-routing cases`);

// A root with no manifest must discover real apps without choosing an ambiguous target.
for (const fixture of [
  { name: "nested Python", files: { "backend/requirements.txt": "openai\n" }, framework: "openai-py", target: "backend" },
  { name: "nested TypeScript", files: { "services/api/package.json": '{"dependencies":{"ai":"*"}}' }, framework: "vercel-ai", target: "services/api" },
  { name: "source-only Python", files: { "app.py": "print('hello')" }, framework: "conversation-py", target: "." },
  { name: "multiple apps", files: { "api/requirements.txt": "openai", "web/package.json": "{}" }, reason: "ambiguous_project" },
  { name: "ignored dependencies", files: { "node_modules/example/package.json": "{}", ".venv/pkg/requirements.txt": "openai" }, reason: "no_project_found" },
]) {
  const dir = mkdtempSync(join(tmpdir(), "agnost-discovery-"));
  try {
    for (const [path, content] of Object.entries(fixture.files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    let stdout;
    try { stdout = execFileSync(process.execPath, [detectScript, "--dir", dir, "--json"], { encoding: "utf8" }); }
    catch (error) { stdout = error.stdout; }
    const result = JSON.parse(stdout);
    if (fixture.reason) {
      if (result.reason !== fixture.reason) throw new Error(`${fixture.name}: expected ${fixture.reason}, got ${stdout}`);
      if (fixture.reason === "ambiguous_project" && result.candidates.length !== 2) throw new Error("missing candidate directories");
    } else {
      if (result.framework !== fixture.framework || result.project_dir !== resolve(dir, fixture.target)) {
        throw new Error(`${fixture.name}: wrong detection ${stdout}`);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
