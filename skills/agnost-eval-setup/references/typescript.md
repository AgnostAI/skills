# agnost-evals for TypeScript

- [Install and run](#install-and-run)
- [Experiment script](#experiment-script)
- [The trace](#the-trace)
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
    return { message: reply.text, trace: reply.messages };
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

## The trace

Return an object with exactly the keys `message` and `trace` to send the
agent's trace with its answer. Any other object, including one with an extra
key, is sent whole as the answer, the same as before.

- `trace` is the run as the framework records it, from the row's input to the
  final answer: the message list, steps, or run items the call already returns.
  Pass it unchanged; "Adapter shapes" below shows where each framework keeps it.
- It is sent as JSON: `toJSON()` methods apply, and functions and `undefined`
  values are dropped.
- Evaluators receive `agent_output` as `{ message, trace, error }`. Python
  evaluators read `agent_output["trace"]`, and LLM judges see the whole object.
- A trace larger than 262,144 bytes of JSON, or one that can't be converted to
  JSON, isn't sent: the row still reports its answer, and `trace not sent`
  under the row says why. Return a smaller part of the run, such as the
  messages without raw request bodies, rather than truncating it.
- A row that throws, times out, or is cancelled sends no trace.

## Read every answer

The printed lines cut each answer at 80 characters. While checking the rows
file, print the full results from the same run, then remove the line:

```ts
const result = await runExperiment<RowInput>({ adapter });
console.log(JSON.stringify(result.rows, null, 2)); // rowId, message, trace, error, durationMs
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
  const messages = [...input.history, { role: "user", content: input.message }];
  const { text, response } = await generateText({
    ...agentConfig, // the app's model, system prompt, tools, and step limit
    messages,
    abortSignal: signal,
  });
  return { message: text, trace: [...messages, ...response.messages] };
},
```

`response.messages` holds every assistant and tool message the call added,
tool calls and results included. With `streamText`, pass `abortSignal` the same
way and return `{ message: await result.text, trace: [...messages, ...(await result.response).messages] }`.
With an agent class such as `ToolLoopAgent`, pass it to the call:
`const { text, response } = await agent.generate({ messages, abortSignal: signal })`.
When agents call other agents as tools, each tool's `execute` receives
`{ abortSignal }`; forward it to the inner `generate` call so a timeout stops
the whole tree.

**OpenAI Agents SDK**

```ts
import { run } from "@openai/agents";

adapter: async (input, { signal }) => {
  const result = await run(supportAgent, input.message, { signal, context: { customerId: input.customer_id } });
  return { message: result.finalOutput, trace: result.history };
},
```

`result.history` is the input followed by every item the run produced: messages,
tool calls, tool results, and handoffs. For multi-turn rows, turn the history
into the SDK's input items the way the app already does.

**LangChain or LangGraph**

```ts
import { randomUUID } from "node:crypto";

adapter: async (input, { signal }) => {
  const state = await graph.invoke(
    { messages: [...input.history, { role: "user", content: input.message }] },
    { signal, configurable: { thread_id: randomUUID() } },
  );
  return { message: state.messages.at(-1)?.content, trace: state.messages };
},
```

`state.messages` is the whole conversation, tool messages included, in
LangChain's serialized form. A new `thread_id` per row keeps a persistent
checkpointer from resuming an earlier row's thread.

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
  return { message: body.reply, trace: body.messages };
},
```

Send the trace only when the endpoint already returns the run's messages or
steps; when it returns just the reply, return `body.reply`. For a streaming
endpoint, read the whole stream and return the final text.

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

| What the adapter does | Answer | Trace | Error |
| --- | --- | --- | --- |
| Returns a string | The string, even if empty | none | none |
| Returns `{ message, trace }` | `message`, like any returned value | `trace` as JSON | none |
| Returns any other value | The value as JSON | none | none |
| Returns `undefined` or `null` | none | none | The adapter returned no answer |
| Throws | none | none | The thrown error's message |
| Returns more than 100,000 characters | none | `trace`, if returned | The answer's length |
| Returns a trace over 262,144 bytes of JSON | The answer | none; `trace not sent` is printed | none |
| Runs past `timeoutMs` | none | none | `Timed out after 120s` |
| Is running when the run is cancelled | none | none | `Cancelled` |

Rows not reached after Ctrl+C are recorded as `Not run: cancelled`. In an
experiment run they are still reported, so every row in the run gets a
response. A second Ctrl+C exits immediately with code 130, without reporting
the rest.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Every row answered, and the run's verdict passed or there is none |
| `1` | At least one row failed |
| `2` | The run couldn't start, a response couldn't be reported to Agnost, or the run was cancelled |
| `3` | The run's verdict failed |
| `4` | The run's verdict is inconclusive, or scoring didn't finish before the SDK stopped waiting |

When several apply, the lowest code wins. Codes `3` and `4` need a verdict, so
they only happen when the experiment has a pass threshold or an evaluator has a
minimum, and the SDK waited for scores. A rows-file run never has a verdict.

## Run in CI

```yaml
# .github/workflows/agnost-experiment.yml
name: Agnost experiment
on:
  workflow_dispatch:
permissions:
  contents: read
jobs:
  experiment:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci # package.json includes agnost-evals >=0.1.1 and tsx
      - uses: AgnostAI/skills/actions/eval@main # pin to a reviewed commit SHA
        with:
          api-key: ${{ secrets.AGNOST_API_KEY }}
          experiment-id: ${{ vars.AGNOST_EXPERIMENT_ID }}
          # pass-threshold: "0.8" # optional additional overall floor
          command: npx tsx evals/experiment.ts --experiment-id "$AGNOST_EXPERIMENT_ID"
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }} # the agent's own keys
```

Install dependencies the way the repo already does in CI. Use `agnost-evals`
0.1.1 or later and a GitHub-hosted Ubuntu runner (Bash and Node 20+). Every run
creates a run in Agnost and spends model tokens on every row, so start with a
manual trigger and add `pull_request` or a schedule once the user wants it.

The action uploads responses through the SDK, waits for scores, writes a job
summary, and exports `run-id`, `verdict`, and `score` (the lower overall bound).
It fails when a row fails to answer or the run can't finish, including missing
scores and `--no-wait`. Configure the experiment's pass threshold or an evaluator
minimum in Agnost, or set `pass-threshold` from 0 to 1 in the workflow. An action
threshold is an additional floor: it cannot relax the experiment's requirements.
An inconclusive score never passes. Without any scoring policy the action fails.

The dashboard's switch saves the CI preference; commit this workflow to actually
install the PR check. Repository secrets are unavailable on fork PRs; run those
only after review through an approved trusted workflow. Do not switch to
`pull_request_target` to expose secrets to untrusted PR code.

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
  object, or an object with keys besides `message` and `trace`; return
  `{ message, trace }` with the text as `message`.
- **"trace not sent"**: see "The trace" above.
- **"Couldn't report row"**: Agnost didn't accept a response after retries. The
  rows already reported stay in that run; rerun to start a new one.
