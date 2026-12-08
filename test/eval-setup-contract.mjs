#!/usr/bin/env node
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "skills/agnost-eval-setup");
const skill = readFileSync(join(dir, "SKILL.md"), "utf8");
const typescript = readFileSync(join(dir, "references/typescript.md"), "utf8");
const python = readFileSync(join(dir, "references/python.md"), "utf8");
const setupApi = readFileSync(join(dir, "references/setup-api.md"), "utf8");
const readme = readFileSync(join(root, "README.md"), "utf8");

function frontmatter(text) {
  const block = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
  assert.ok(block, "SKILL.md has no YAML frontmatter");
  return Object.fromEntries(block.split("\n").map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
}

function section(text, heading) {
  const start = text.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, `missing section: ${heading}`);
  const level = heading.match(/^#+/)[0];
  const rest = text.slice(start + heading.length + 2);
  const end = rest.search(new RegExp(`\\n#{1,${level.length}} `));
  return end < 0 ? rest : rest.slice(0, end);
}

test("the manifest names the skill and says when to use it", () => {
  const { name, description } = frontmatter(skill);
  assert.equal(name, "agnost-eval-setup");
  assert.ok(description.length <= 1024, "description is over 1,024 characters");
  for (const term of ["agnost-evals", "adapter", "Agnost experiment", "CI"]) {
    assert.ok(description.includes(term), `description doesn't mention ${term}`);
  }
  assert.ok(skill.split("\n").length < 500, "SKILL.md should stay under 500 lines");
});

test("SKILL.md routes to a reference for each language and for the setup API", () => {
  assert.match(skill, /`references\/typescript\.md`/);
  assert.match(skill, /`references\/python\.md`/);
  assert.match(skill, /`references\/setup-api\.md`/);
  assert.deepEqual(readdirSync(join(dir, "references")).sort(), ["python.md", "setup-api.md", "typescript.md"]);
});

test("the adapter is checked locally before upload and the scored experiment", () => {
  const rowsFile = skill.indexOf("### 6. Run the rows file until every row answers");
  const upload = skill.indexOf("### 7. Upload the test cases");
  const build = skill.indexOf("### 8. Build the evaluators");
  const handOver = skill.indexOf("### 9. Run and review the experiment");
  assert.ok(rowsFile > 0 && upload > rowsFile, "the rows-file check must come before the upload");
  assert.ok(build > upload && handOver > build, "the build must follow the upload and precede the run");
  assert.match(section(skill, "### 6. Run the rows file until every row answers"), /sends nothing to Agnost/);
  assert.match(section(skill, "## Ask first"), /Ask only for what the logs, configuration, and repo can.t tell you/);
  assert.match(section(skill, "### 9. Run and review the experiment"), /When the user has authorized a run/);
});

test("the adapter rules keep rows isolated, honest, and cancellable", () => {
  const rules = section(skill, "### 4. Write the adapter and the experiment script");
  for (const rule of [
    "A fresh agent per row",
    "Don't derive a thread or session ID from the row ID",
    "The production agent",
    "Return the final answer and the agent's trace",
    "Let failures throw",
    "Pass cancellation through",
    "Load config like the app; no secrets in code",
    "module-level\n  caches, singletons, or shared stores",
  ]) {
    assert.ok(rules.includes(rule), `missing adapter rule: ${rule}`);
  }
  const entryPoint = section(skill, "### 1. Find the agent's entry point");
  assert.match(entryPoint, /Don't copy the\s+agent's prompts, model settings, or tools/);
  assert.match(entryPoint, /The experiment script is a new entry\s+point, so it has to load them the same way, before importing app code/);
  assert.match(entryPoint, /If it takes no cancellation signal \(TypeScript\), add an optional one/);
  const shape = section(skill, "### 2. Settle the row input shape");
  assert.match(shape, /Keep expected answers, grading notes, and labels out of both `input` and\s+`metadata`/);
  assert.match(shape, /never pass the whole object to the agent/);
  assert.match(section(skill, "### 5. Write the rows file"), /an\s+agent that answers "not found" to every row still exits 0/);
});

test("the adapter sends the framework's own trace with the final answer", () => {
  const rules = section(skill, "### 4. Write the adapter and the experiment script");
  assert.match(rules, /Don't build, filter, or reshape it/);
  assert.match(rules, /Never return logs/);
  assert.match(section(skill, "### 6. Run the rows file until every row answers"), /trace not sent/);
  assert.match(section(skill, "## Side effects"), /stored in Agnost and\s+given to every LLM judge/);
  assert.match(section(typescript, "## Experiment script"), /return \{ message: reply\.text, trace: reply\.messages \};/);
  assert.match(python, /return \{"message": reply\.text, "trace": reply\.messages\}/);
  for (const text of [typescript, python]) {
    assert.match(section(text, "## The trace"), /exactly the keys `message` and `trace`/);
    assert.match(section(text, "## What each row records"), /262,144 bytes/);
    assert.match(section(text, "## Adapter shapes"), /trace:|"trace":/);
  }
});

test("the references load config before app code and show full answers", () => {
  assert.match(typescript, /import "dotenv\/config"; \/\/ first/);
  assert.ok(
    typescript.indexOf('import "dotenv/config"') < typescript.indexOf('from "../src/agent.js"'),
    "the TypeScript template must load config before importing app code",
  );
  assert.ok(
    python.indexOf("load_dotenv()  #") < python.indexOf("from app.agent import"),
    "the Python template must load config before importing app code",
  );
  assert.match(section(typescript, "## Read every answer"), /console\.log\(JSON\.stringify\(result\.rows/);
  assert.match(section(python, "## Read every answer"), /run_experiment\(adapter, exit=False\)/);
  assert.match(section(skill, "### 6. Run the rows file until every row answers"), /cut at 80 characters/);
});

test("exit codes and the meaning of 0 match the package", () => {
  for (const text of [typescript, python]) {
    const table = section(text, "## Exit codes");
    assert.match(table, /\| `0` \| Every row answered, and the run's verdict passed or there is none \|/);
    assert.match(table, /\| `1` \| At least one row failed \|/);
    assert.match(table, /\| `2` \| The run couldn't start, a response couldn't be reported to Agnost, or the run was cancelled \|/);
    assert.match(table, /\| `3` \| The run's verdict failed \|/);
    assert.match(table, /\| `4` \| The run's verdict is inconclusive, or scoring didn't finish before the SDK stopped waiting \|/);
  }
  assert.match(section(skill, "### 9. Run and review the experiment"), /a failed verdict exits `3`/);
  assert.match(skill, /Exit code 0 means every row\s+produced an answer, not that the answers are good/);
});

test("dashboard starts share adapter preparation and preserve prefilled resources", () => {
  const setup = section(skill, "## Dashboard setup");
  assert.match(setup, /same creation workflow/);
  assert.match(setup, /saved evaluators/);
  assert.match(setup, /existing dataset/);
  assert.match(setup, /local adapter/);
  assert.match(setup, /both checks and test cases/);
  assert.match(setup, /leave setup in `preview`/);
});

test("a setup prompt reads the experiment's setup first, and no setup keeps the old flow", () => {
  const read = section(skill, "### 0. Read the experiment's setup");
  assert.match(read, /`setup` is `null`/);
  assert.match(read, /skip\s+steps 0, 7, and 8/);
  for (const mode of ["guided", "auto", "import"]) assert.ok(read.includes(`\`${mode}\``), `step 0 doesn't name mode ${mode}`);
  for (const field of ["checks", "examples", "dataset_id"]) assert.ok(read.includes(`\`${field}\``), `step 0 doesn't read ${field}`);
  assert.match(read, /ask before uploading more test cases or building again/);
});

test("the skill reports no setup progress", () => {
  for (const [file, text] of [["SKILL.md", skill], ["setup-api.md", setupApi], ["README.md", readme]]) {
    assert.doesNotMatch(text, /setup\/progress|Report progress|reports its\s+progress/, `${file} still reports setup progress`);
    for (const step of ["found_agent", "input_shape", "wrote_files", "drafted_cases", "ran_agent"]) {
      assert.ok(!text.includes(step), `${file} still names progress step ${step}`);
    }
  }
});

test("setup test cases are aimed at the checks, carry their source, and are checked before upload", () => {
  const rows = section(skill, "### 5. Write the rows file");
  for (const field of ["`description`", "`input`", "`expected_output`", "`metadata.source`", "`check:<check id>`", "`flow:<name>`", "`import:<file>`"]) {
    assert.ok(rows.includes(field), `rows section doesn't describe ${field}`);
  }
  assert.match(rows, /A good answer/);
  assert.match(rows, /about 12 rows/);
  assert.match(rows, /tempts the failure/);
  assert.match(rows, /PUT \/experiments\/<id>\/setup/);
  for (const source of ["promptfoo", "DeepEval", "Braintrust", "LangSmith", "pytest", "JSONL"]) {
    assert.ok(rows.includes(source), `import mode doesn't look for ${source}`);
  }
  assert.match(rows, /what you\s+skipped/);
  const upload = section(skill, "### 7. Upload the test cases");
  assert.match(upload, /POST \/datasets\/<dataset_id>\/rows/);
  assert.match(upload, /without the\s+local `id`/);
});

test("setup builds, reviews, and runs in chat without a dashboard handoff", () => {
  const build = section(skill, "### 8. Build the evaluators");
  assert.match(build, /get_experiment/);
  assert.match(build, /building/);
  assert.match(build, /preview/);
  assert.match(build, /failed/);
  assert.match(build, /setup.error/);
  assert.match(build, /in this conversation/);
  assert.match(build, /ready/);
  const run = section(skill, "### 9. Run and review the experiment");
  assert.match(run, /recorded outputs/);
  assert.match(run, /new agent execution/);
  assert.match(run, /baseline_run_id/);
  assert.match(run, /get_experiment_run/);
  assert.doesNotMatch(skill, /You don't run the experiment|With a setup, don't run it|you started no run in Agnost|person reviews the evaluators in the dashboard/);
  assert.match(setupApi, /MCP/);
  assert.match(setupApi, /fallback/i);
});

test("chat setup covers online scope, Python activation, and honest execution boundaries", () => {
  const chat = section(skill, "## Chat setup");
  for (const term of ["user metadata", "conversation metadata", "event metadata", "success", "agent name", "sample", "daily"]) assert.ok(chat.includes(term), `missing online scope: ${term}`);
  assert.match(chat, /snapshot/);
  assert.match(chat, /current Python/);
  assert.match(chat, /cannot read a local repository or execute/);
  assert.match(chat, /expected outputs/);
  assert.match(chat, /production replies/);
  assert.match(chat, /fine.*flag/i);
  assert.match(chat, /guided.*auto.*import/);
  assert.match(skill, /evals_run/);
  assert.doesNotMatch(skill, /export AGNOST_API_KEY=agnost_/);
});

test("new agent executions can use MCP OAuth without an Agnost runner key", () => {
  const run = section(skill, "### 9. Run and review the experiment");
  assert.match(run, /MCP OAuth orchestration/);
  assert.match(run, /start_experiment/);
  assert.match(run, /report_experiment_response/);
  assert.match(run, /no Agnost API key/);
  assert.match(run, /--rows-file/);
  assert.match(run, /only `id`, `input`,\s+and `metadata`/);
  assert.match(run, /expected_output/);
  assert.match(run, /rowId.*row_id/);
});

test("the setup API reference matches the SDK's base URL and key header", () => {
  assert.match(setupApi, /\$\{AGNOST_ENDPOINT:-https:\/\/api\.agnost\.ai\}/);
  assert.match(setupApi, /\/dashboard\/api/);
  assert.match(setupApi, /x-api-key: \$AGNOST_API_KEY/);
  assert.doesNotMatch(setupApi, /Authorization: Bearer/);
  for (const call of [
    "GET \"$API/experiments/$EXPERIMENT_ID\"",
    "PUT \"$API/experiments/$EXPERIMENT_ID/setup\"",
    "POST \"$API/datasets/$DATASET_ID/rows\"",
    "POST \"$API/experiments/$EXPERIMENT_ID/setup/build\"",
  ]) {
    assert.ok(setupApi.includes(call.replace(/^(\w+) /, "-X $1 ")) || setupApi.includes(call.replace(/^GET /, "")), `missing call: ${call}`);
  }
});

test("side effects are handled before the first run", () => {
  const sideEffects = section(skill, "## Side effects");
  assert.match(sideEffects, /sandbox or test\s+account, or be stubbed/);
  assert.match(sideEffects, /spends model tokens/);
});

test("the TypeScript reference matches agnost-evals' API", () => {
  assert.match(typescript, /npm install --save-dev agnost-evals/);
  assert.match(typescript, /import \{ runExperiment \} from "agnost-evals";/);
  assert.match(typescript, /adapter: async \(input, \{ signal \}\)/);
  assert.match(typescript, /--rows-file evals\/rows\.json/);
  assert.match(typescript, /--experiment-id <experiment-id>/);
  for (const option of ["adapter", "experimentId", "apiKey", "endpoint", "rowsFile", "timeoutMs", "signal", "argv"]) {
    assert.match(section(typescript, "## Options"), new RegExp(`\\| \`${option}\` \\|`), `missing option: ${option}`);
  }
  assert.match(typescript, /`AGNOST_ENDPOINT`, then `https:\/\/api\.agnost\.ai`/);
  assert.match(typescript, /abortSignal: signal/);
  assert.match(typescript, /\(input, \{ rowId, metadata, signal \}\)/);
});

test("the Python reference matches agnost-evals' API", () => {
  assert.match(python, /pip install agnost-evals/);
  assert.match(python, /from agnost_evals import AdapterContext, run_experiment/);
  assert.match(python, /python -m evals\.experiment --rows-file evals\/rows\.json/);
  assert.match(python, /python -m evals\.experiment --experiment-id <experiment-id>/);
  assert.match(python, /evals\/__init__\.py/);
  assert.match(python, /`context\.metadata` is the row's metadata dict/);
  for (const option of ["adapter", "experiment_id", "api_key", "endpoint", "rows_file", "timeout", "cancel", "exit", "argv"]) {
    assert.match(section(python, "## Options"), new RegExp(`\\| \`${option}\` \\|`), `missing option: ${option}`);
  }
  const asyncOrPlain = section(python, "## Async or plain adapter");
  assert.match(asyncOrPlain, /asyncio\.CancelledError/);
  assert.match(asyncOrPlain, /Never call blocking code inside it/);
  assert.match(asyncOrPlain, /`context\.cancelled`/);
  assert.match(python, /never from inside `asyncio\.run`/);
});

test("the README lists the skill and its install command", () => {
  assert.match(readme, /npx skills add AgnostAI\/skills --skill agnost-eval-setup/);
  assert.match(readme, /test\/eval-setup-contract\.mjs/);
});

test("nothing private ships in the public skill", () => {
  for (const [file, text] of [["SKILL.md", skill], ["typescript.md", typescript], ["python.md", python], ["setup-api.md", setupApi]]) {
    assert.doesNotMatch(text, /agnostai-internal|sdks\/evals|staging|localhost:\d+|127\.0\.0\.1/, `${file} mentions an internal path or host`);
    assert.doesNotMatch(text, /agnost_[0-9a-f]{32,}/, `${file} contains what looks like an API key`);
  }
});
