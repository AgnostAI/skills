# agnost-evals for TypeScript

- [Install and run](#install-and-run)
- [Experiment script](#experiment-script)
- [Read every answer](#read-every-answer)
- [Adapter shapes](#adapter-shapes)
- [Options](#options)
- [What each row records](#what-each-row-records)
- [Exit codes](#exit-codes)
- [Run in CI](#run-in-ci)
- [Troubleshooting](#troubleshooting)

## Install and run

Requires Node.js 20 or newer.

```bash
npm install --save-dev agnost-evals
```

Run the script with the TypeScript runner the repo already uses. If it has
none, add `tsx`, which also resolves `tsconfig.json` path aliases:

```bash
npm install --save-dev tsx
npx tsx evals/experiment.ts --rows-file evals/rows.json
AGNOST_API_KEY=agnost_... npx tsx evals/experiment.ts --experiment-id <experiment-id>
```

If the repo keeps commands in `package.json` scripts, add
`"experiment": "tsx evals/experiment.ts"` and use
`npm run experiment -- --rows-file evals/rows.json`. If the repo typechecks
through `tsconfig.json`'s `include`, add `evals` to it so the eval code is
checked too.

## Experiment script

```ts
// evals/experiment.ts
import "dotenv/config"; // first, so config is loaded before any app module reads it
import { runExperiment } from "agnost-evals";
import { createSupportAgent } from "../src/agent.js";
import { db } from "../src/db.js";

interface RowInput {
  customer_id: string;
  history: { role: "user" | "assistant"; content: string }[];
  message: string;
}

await runExperiment<RowInput>({
  adapter: async (input, { signal }) => {
    // A fresh agent per row; `db` holds no conversation state, so rows share it.
    const agent = createSupportAgent({ db, customerId: input.customer_id, history: input.history });
    const reply = await agent.reply(input.message, { signal });
    return reply.text;
  },
});
```

- Load config with the app's own mechanism, before any app module reads it.
  ES imports run before the script's own code, so use a side-effect import,
  such as `import "dotenv/config"`, as the first import. A
  `process.loadEnvFile()` call in the script body runs after the app modules
  have loaded, and throws when the file is missing, as it usually is in CI.
- Follow the repo's import style, such as `.js` or `.ts` extensions and path
  aliases.
- `runExperiment` reads `--rows-file` or `--experiment-id` from the command
  line, ignores flags it doesn't know, prints each row and a summary, and sets
  `process.exitCode`. A failed row doesn't make it throw.
- The adapter gets `(input, { rowId, metadata, signal })`, where `metadata` is
  the row's metadata object (`{}` when it has none). Read only the fields the
  agent needs, such as `metadata.tier as string | undefined`.
- The generic types `input`, but rows aren't checked against it at runtime;
  throw a clear error when a field the agent can't do without is missing.
- Top-level `await` needs an ES module. In a CommonJS project, name the file
  `experiment.mts`, or drop the `await`: `runExperiment` sets the exit code
  either way.
- Rows run one at a time, in order, by default. For a slow agent, pass
  `--concurrency <n>` (or `concurrency: n`) to run up to n rows at once; results
  keep dataset order. Only raise it when the agent is safe to run side by side
  and its model rate limits allow it.

## Read every answer

The printed lines cut each answer at 80 characters. While checking the rows
file, print the full results from the same run, then remove the line:

```ts
const result = await runExperiment<RowInput>({ adapter });
console.log(JSON.stringify(result.rows, null, 2)); // rowId, message, error, durationMs
```

To check that cancellation reaches the agent, run once with a small
`timeoutMs`, such as `1_000`: the timed-out rows should stop and the process
should exit promptly.

## Adapter shapes

Wrap the call that turns one user message into the reply, and pass `signal` to
everything that accepts one. It aborts when the row times out or the run is
cancelled; an agent that ignores it keeps running, and keeps the process open,
until it finishes.

When the app already wraps the framework call in its own function, call that
function instead of repeating its configuration.

**Vercel AI SDK**

```ts
import { generateText } from "ai";

adapter: async (input, { signal }) => {
  const { text } = await generateText({
    ...agentConfig, // the app's model, system prompt, tools, and step limit
    messages: [...input.history, { role: "user", content: input.message }],
    abortSignal: signal,
  });
  return text;
},
```

With `streamText`, pass `abortSignal` the same way and return `await result.text`.
With an agent class such as `ToolLoopAgent`, pass it to the call:
`const { text } = await agent.generate({ messages, abortSignal: signal })`.
When agents call other agents as tools, each tool's `execute` receives
`{ abortSignal }`; forward it to the inner `generate` call so a timeout stops
the whole tree.

**OpenAI Agents SDK**

```ts
import { run } from "@openai/agents";

adapter: async (input, { signal }) => {
  const result = await run(supportAgent, input.message, { signal, context: { customerId: input.customer_id } });
  return result.finalOutput;
},
```

For multi-turn rows, turn the history into the SDK's input items the way the app
already does.

**LangChain or LangGraph**

```ts
import { randomUUID } from "node:crypto";

adapter: async (input, { signal }) => {
  const state = await graph.invoke(
    { messages: [...input.history, { role: "user", content: input.message }] },
    { signal, configurable: { thread_id: randomUUID() } },
  );
  return state.messages.at(-1)?.content;
},
```

A new `thread_id` per row keeps a persistent checkpointer from resuming an
earlier row's thread.

**An agent behind a running server**

Start the server with test credentials first, then:

```ts
adapter: async (input, { signal }) => {
  const response = await fetch(`${process.env.AGENT_URL}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  if (!response.ok) throw new Error(`The agent answered ${response.status}: ${await response.text()}`);
  const body = await response.json();
  return body.reply;
},
```

For a streaming endpoint, read the whole stream and return the final text.

## Options

| Option | Default | |
| --- | --- | --- |
| `adapter` | required | Called once per row with `(input, { rowId, metadata, signal })` |
| `experimentId` | `--experiment-id` argument | The Agnost experiment to run |
| `apiKey` | `AGNOST_API_KEY` | The project's API key |
| `endpoint` | `AGNOST_ENDPOINT`, then `https://api.agnost.ai` | The Agnost API |
| `rowsFile` | `--rows-file` argument | JSON file of rows to run locally instead |
| `timeoutMs` | `120000` | How long one row may run |
| `signal` | none | An `AbortSignal` that cancels the run, like Ctrl+C |
| `argv` | `process.argv.slice(2)` | Arguments to read the two flags from |

Pass either an experiment ID or a rows file, not both. `runExperiment` resolves
to `{ exitCode, rows, runId }`, where `runId` is only set for an experiment run.

## What each row records

| What the adapter does | Answer | Error |
| --- | --- | --- |
| Returns a string | The string, even if empty | none |
| Returns any other value | The value as JSON | none |
| Returns `undefined` or `null` | none | The adapter returned no answer |
| Throws | none | The thrown error's message |
| Returns more than 100,000 characters | none | The answer's length |
| Runs past `timeoutMs` | none | `Timed out after 120s` |
| Is running when the run is cancelled | none | `Cancelled` |

Rows not reached after Ctrl+C are recorded as `Not run: cancelled`. In an
experiment run they are still reported, so every row in the run gets a
response. A second Ctrl+C exits immediately with code 130, without reporting
the rest.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Every row answered |
| `1` | At least one row failed |
| `2` | The run couldn't start, a response couldn't be reported to Agnost, or the run was cancelled |

## Run in CI

```yaml
# .github/workflows/agnost-experiment.yml
name: Agnost experiment
on:
  workflow_dispatch:
jobs:
  experiment:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npx tsx evals/experiment.ts --experiment-id "$AGNOST_EXPERIMENT_ID"
        env:
          AGNOST_API_KEY: ${{ secrets.AGNOST_API_KEY }}
          AGNOST_EXPERIMENT_ID: ${{ vars.AGNOST_EXPERIMENT_ID }}
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }} # the agent's own keys
```

Every run creates a run in Agnost and spends model tokens on every row, so
start with a manual trigger and add `pull_request` or a schedule once the user
wants it. The job fails when a row fails to answer or the run can't finish; it
doesn't wait for or gate on the scores, which appear in Agnost.

## Troubleshooting

- **401, "rejected the API key", or 404, "The experiment wasn't found"**: the key
  and the experiment must come from the same Agnost project and environment.
  Check `AGNOST_API_KEY`, the experiment ID, and `AGNOST_ENDPOINT`.
- **Every row times out**: the agent is stuck, often waiting on a missing
  environment variable, a human approval, or a service that isn't running. Call
  the entry point with one row's input directly to see where.
- **The summary printed but the process doesn't exit**: something ignores
  `signal`, or a long-lived handle such as a database pool or server is still
  open. Close long-lived clients after `await runExperiment(...)`.
- **"The adapter returned no answer"**: the adapter returned `undefined`; return
  the final text.
- **The answer is a large JSON object**: the adapter returned the whole response
  object; return its text.
- **"Couldn't report row"**: Agnost didn't accept a response after retries. The
  rows already reported stay in that run; rerun to start a new one.
