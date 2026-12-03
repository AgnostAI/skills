---
name: agnost-eval-setup
description: USE to set up Agnost AI experiments (evals) in a customer's TypeScript or Python agent repo with the agnost-evals package. Finds the agent's real entry point, writes the adapter that runs the agent on one dataset row, checks it locally on a rows file, and hands over the command that runs an Agnost experiment from the developer's machine or CI. Use when the user wants to evaluate their agent on an Agnost dataset, run an Agnost experiment, write an agnost-evals adapter, or add Agnost evals to CI.
---

# Agnost experiment setup

An Agnost experiment pairs a dataset of rows with evaluators. The
`agnost-evals` package runs the customer's own agent on each row, on their
machine or in CI, and reports each answer and the agent's trace to Agnost,
which scores them. The agent only ever sees a row's `input`, never its expected
output.

The one piece of code to write is the **adapter**: a function that takes one
row's `input`, builds the agent for it, runs it, and returns the agent's final
answer with its trace. Fetching rows, timeouts, retries, reporting, printing,
and exit codes are the package's job; don't reimplement any of them.

Work from the target repo root. Before writing code, read the reference for the
agent's language:

- TypeScript: `references/typescript.md`
- Python: `references/python.md`

## Ask first

Ask only for what the repo can't tell you:

- Which agent to evaluate, if the repo has more than one.
- One or two rows from the experiment's dataset in Agnost, if it exists: each
  row's input and any metadata. They fix the shape the adapter must accept.
  Without them, you propose the shape in step 2.
- Whether adding a dev dependency is allowed.
- Which credentials and accounts the agent may use while evaluating (see
  "Side effects").

Don't ask for the Agnost API key or the experiment ID until the hand-off: the
local check needs neither. If the user has no experiment yet, they create one
in the Agnost dashboard, with a dataset and the evaluators that score answers;
the adapter can be built and checked before it exists.

## Workflow

Copy this checklist and track progress:

```text
- [ ] 1. Find the agent's entry point
- [ ] 2. Settle the row input shape
- [ ] 3. Install agnost-evals
- [ ] 4. Write the adapter and the experiment script
- [ ] 5. Write a starter rows file
- [ ] 6. Run the rows file until every row answers
- [ ] 7. Hand over the experiment command
```

### 1. Find the agent's entry point

Find the call that turns a user's message into the agent's reply: the code
behind the chat route, queue worker, CLI, or webhook, not the transport layer
itself. Trace inward from the HTTP handler, websocket, or event consumer until
you reach a call that takes the conversation and returns the reply. That call
is what the adapter wraps.

If that call only exists inline in a route handler, extract it into an exported
function that both the route and the adapter call, without changing behavior.
If it takes no cancellation signal (TypeScript), add an optional one and forward
it to the framework call, with a test if the repo has tests. Don't copy the
agent's prompts, model settings, or tools into the eval code: an eval of a copy
measures the copy.

Note everything the call needs that a real request supplies:

- Who is asking: the user, customer, tenant, or account ID.
- The conversation so far, if the agent is multi-turn, and the new message.
- Request context, such as locale, plan, feature flags, channel, or attachments.
- Long-lived dependencies, such as model clients, database pools, and config.
- How the app loads its secrets and config at startup, such as dotenv,
  `--env-file`, or a settings module. The experiment script is a new entry
  point, so it has to load them the same way, before importing app code that
  reads them.

Request values come from the row's input. Long-lived dependencies are created
once in the experiment script, outside the adapter, and shared by every row, as
long as they hold no conversation state.

If the agent can only be reached through a running server, the adapter can call
the server's API instead; the references show how. Prefer calling the code
directly when you can.

### 2. Settle the row input shape

A row is `{ "id": "...", "input": <any JSON>, "metadata": { ... } }`. The
adapter receives `input` exactly as the dataset stores it, and the row's
`metadata` object (`{}` when it has none) in its context. It never receives the
row's expected output.

- If the user shared dataset rows, accept their shape. Don't ask them to
  reshape the dataset to fit the code.
- Otherwise propose the smallest shape that carries the state from step 1, such
  as `{ "customer_id", "history", "message" }` for a multi-turn agent or a plain
  string for a single-turn one, and tell the user the dataset's row inputs must
  use it. Per-row setup that isn't part of the conversation, such as a customer
  tier, locale, or feature flag, can go in `metadata` instead.

Keep expected answers, grading notes, and labels out of both `input` and
`metadata`: the adapter sees both, and the agent must not see those. Read only
the metadata fields the agent needs; never pass the whole object to the agent.

### 3. Install agnost-evals

Add it as a dev dependency with the repo's own package manager, on the runtime
version the repo pins (`.nvmrc`, `engines`, `.python-version`):

- TypeScript (Node.js 20+): `npm install --save-dev agnost-evals`, or
  `pnpm add -D`, `yarn add -D`, `bun add -d`.
- Python (3.10+): `pip install agnost-evals`, or `uv add --dev`,
  `poetry add --group dev`.

### 4. Write the adapter and the experiment script

Put the eval code in its own folder, `evals/` by default, so it never ships
with the app. The experiment script holds the adapter and the
`runExperiment` / `run_experiment` call; the reference has the template.

Rules for the adapter:

- **A fresh agent per row.** Build a new agent, session, thread, or
  conversation from the row's input every time. State left over from one row,
  such as memory, a cart, a booking, or a thread ID, must not reach the next.
  Don't derive a thread or session ID from the row ID: the same row runs again
  in every run and would resume the old thread. Also look for module-level
  caches, singletons, or shared stores that tools write to: they carry state
  across rows even when the agent is new.
- **The production agent.** Same entry point, model, prompts, and tools.
- **Return the final answer and the agent's trace** as `{ message, trace }`.
  `message` is the text the user would see, as a string; make it structured
  JSON only when the experiment's evaluators expect it. `trace` is the agent's
  whole run as the framework already records it: every model turn, tool call,
  and tool result, such as LangGraph's `messages` or the OpenAI Agents SDK's run
  history. Don't build, filter, or reshape it; evaluators read the framework's
  own format. Never return logs. When the agent keeps no record of its run, such
  as a server that returns only the reply, return the text alone.
- **Let failures throw.** Don't catch an error and return its message: a thrown
  error is recorded as the row's error, while a returned message is scored as
  an answer.
- **Pass cancellation through.** TypeScript: pass `signal` to every model call,
  fetch, and tool that accepts one. Python: follow the reference's choice
  between an `async` and a plain adapter, and never block inside an `async` one.
- **Load config like the app; no secrets in code.** Load the agent's keys and
  config the way the app's entry point does (step 1). The Agnost API key comes
  from `AGNOST_API_KEY`.

### 5. Write a starter rows file

Write 3 to 5 rows to `evals/rows.json`, in the input shape from step 2, that
exercise the paths you found in step 1: a typical request, a follow-up that
depends on the history, and an edge case such as missing information or a
request the agent must refuse. Include the dataset rows the user shared.

```json
[
  { "id": "typical-request", "input": { "customer_id": "demo", "history": [], "message": "..." } }
]
```

Add a `metadata` object to rows when the adapter reads it. Row IDs must be
unique; give the user's rows short descriptive IDs. Check that
the customers and records the rows refer to exist in the data the agent runs
against, and tell the user when a shared row refers to one that doesn't: an
agent that answers "not found" to every row still exits 0. The rows file checks
the adapter; it doesn't replace the dataset in Agnost.

### 6. Run the rows file until every row answers

Settle "Side effects" below before the first run. Then run the experiment
script with `--rows-file evals/rows.json`, using the command in the reference.
A rows-file run sends nothing to Agnost and needs no Agnost API key, but the
agent still calls its own model and tools. It prints the
start of each row's answer or error, then exits with:

- `0`: every row answered. Read the answers anyway. Exit code 0 means every row
  produced an answer, not that the answers are good; check each one is what a
  user would see. The printed lines are cut at 80 characters, so print the full
  answers while you check, as the reference shows, instead of running the rows
  twice.
- `1`: at least one row failed. Read its error, fix the adapter or its setup,
  and rerun. `Timed out after 120s` means the row ran past the limit; find out
  why before raising `timeoutMs` / `timeout`.
- `2`: the run couldn't start, such as a bad rows file or conflicting flags, or
  it was cancelled. The message names the problem.

Check each row's trace in the same printout: it should hold the whole run, from
the row's input through every tool call and result to the final answer. A
`trace not sent` line under a row means its trace was over the size limit or
couldn't be converted to JSON; the reference says what to do.

Stop when every row answers with what a user would see. If an answer is wrong
because the agent itself gets it wrong, that's what the experiment measures:
report it to the user instead of changing the agent to pass.

### 7. Hand over the experiment command

Give the user the command for the real run, from the reference. For example:

```bash
export AGNOST_API_KEY=agnost_...   # the project's API key from the Agnost dashboard
npx tsx evals/experiment.ts --experiment-id <experiment-id>
```

Run it yourself only when the user asks and provides the key and the experiment
ID. Each command starts a new run in Agnost: the rows come from the
experiment's dataset, each answer and trace is reported as soon as its row
finishes, and Agnost scores them with the experiment's evaluators. The command
waits up to 10 minutes for the scores and prints them; they also appear in the
Agnost dashboard. Scores change the exit code only when the experiment has a
pass threshold or an evaluator has a minimum: a failed verdict exits `3`, and an
inconclusive verdict, or scoring that didn't finish in time, exits `4`.

The API key and the experiment must come from the same Agnost project. When
the user works with an Agnost environment other than the default, set
`AGNOST_ENDPOINT` to its API URL; otherwise its keys and experiments fail with
401 or 404.

For CI, offer the reference's GitHub Actions job: the same command, with
`AGNOST_API_KEY` from a secret. Add it only when the user wants it.

## Side effects

The adapter runs the real agent once per row, on every run. Before the first
run, check what the agent's tools do:

- Tools that act on the outside world, such as payments, emails, bookings,
  tickets, or writes to a shared database, must point at a sandbox or test
  account, or be stubbed in the experiment script. Ask the user which.
- Use the user's development model keys unless they say otherwise. Every run
  spends model tokens on every row.
- Each row's trace, including what its tools returned, is stored in Agnost and
  given to every LLM judge. Tell the user, and run the agent against test data
  rather than real customer records.

## Done when

- `evals/` holds the experiment script with the adapter, and the rows file.
- The rows-file run exits 0, every answer is what a user would see, and every
  row's trace holds the agent's whole run.
- The user has the `--experiment-id` command, knows it needs `AGNOST_API_KEY`,
  and knows the dataset's row inputs must match the shape the adapter accepts.
- The user knows what you found about the agent's side effects and about rows
  that refer to records the agent can't see, and any app code you changed.
