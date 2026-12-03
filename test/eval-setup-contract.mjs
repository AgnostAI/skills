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

test("SKILL.md routes to a reference for each language", () => {
  assert.match(skill, /`references\/typescript\.md`/);
  assert.match(skill, /`references\/python\.md`/);
  assert.deepEqual(readdirSync(join(dir, "references")).sort(), ["python.md", "typescript.md"]);
});

test("the adapter is checked on a rows file before the experiment command is handed over", () => {
  const rowsFile = skill.indexOf("### 6. Run the rows file until every row answers");
  const handOver = skill.indexOf("### 7. Hand over the experiment command");
  assert.ok(rowsFile > 0 && handOver > rowsFile, "the rows-file check must come before the hand-off");
  assert.match(section(skill, "### 6. Run the rows file until every row answers"), /sends nothing to Agnost/);
  assert.match(section(skill, "## Ask first"), /Don't ask for the Agnost API key or the experiment ID until the hand-off/);
  assert.match(section(skill, "### 7. Hand over the experiment command"), /Run it yourself only when the user asks/);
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
  assert.match(section(skill, "### 5. Write a starter rows file"), /an\s+agent that answers "not found" to every row still exits 0/);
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
  assert.match(section(skill, "### 7. Hand over the experiment command"), /a failed verdict exits `3`/);
  assert.match(skill, /Exit code 0 means every row\s+produced an answer, not that the answers are good/);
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
  for (const [file, text] of [["SKILL.md", skill], ["typescript.md", typescript], ["python.md", python]]) {
    assert.doesNotMatch(text, /agnostai-internal|sdks\/evals|staging|localhost:\d+|127\.0\.0\.1/, `${file} mentions an internal path or host`);
    assert.doesNotMatch(text, /agnost_[0-9a-f]{32,}/, `${file} contains what looks like an API key`);
  }
});
