---
name: agnost-eval-setup
description: USE to set up and run online evals or an Agnost experiment entirely from chat, using recorded logs or an accessible TypeScript or Python codebase. Configures and tests evaluators, creates datasets, calibrates checks with the user, and reviews results through Agnost MCP. For new agent executions, writes and checks an agnost-evals adapter and runs it in the coding client or CI. Use for live quality checks, datasets from logs, guided/auto/import experiment setup, offline comparisons, an agnost-evals adapter, or CI.
---

# Agnost eval and experiment setup

An Agnost experiment pairs a dataset of rows with evaluators. The
`agnost-evals` package runs the customer's own agent on each row, on their
machine or in CI, and reports each answer and the agent's trace to Agnost,
which scores them. The agent receives a row's `input` and the metadata its
adapter selects, never its expected output.

The one piece of code to write is the **adapter**: a function that takes one
row's `input`, builds the agent for it, runs it, and returns the agent's final
answer with its trace. Fetching rows, timeouts, retries, reporting, printing,
and exit codes are the package's job; don't reimplement any of them.

A setup experiment starts with a dataset and `setup`: plain-words **checks**
and the person's Fine or Flag answers to calibration examples. It can start in
this chat with `create_experiment_setup`, or come from an existing setup prompt.
Read `references/setup-api.md` for the MCP tools and HTTP fallback. For a
codebase, work from its root and read the language reference before writing:

- TypeScript: `references/typescript.md`
- Python: `references/python.md`

## Chat setup

Keep questions, calibration, review, and results in this conversation. Prefer
Agnost MCP tools using the connected account; no setup API key is needed for
those calls. Resolve the requested project with `list_projects` and repeat its
`project_id` on every related call. Do not rely on a default project for writes
when the user has not selected which project they mean. Read current evaluators,
datasets, and experiments before creating replacements or retrying writes.

The hosted MCP server cannot read a local repository or execute the customer's
agent. A coding client's file and terminal tools can do that. With only MCP,
use recorded conversations for online grading or explicitly labeled offline
scoring of recorded outputs; do not claim a new agent execution. Do not invent
answers, tool results, traces, expected outputs, or test records.

For **online evals**:

1. Read bounded conversations and their actual input/output using the analytics
   and conversation tools. Infer candidate criteria from the request and evidence;
   propose them here. Use `list_evaluation_models` for available judges, and
   `draft_evaluator` / `improve_evaluator` to help author a check when useful.
2. Settle the output type and passing rules in chat using a few examples the
   person can mark fine or flag. For LLM judges, test the definition with
   `test_evaluator`; stored quality reads do not execute a new judge.
3. Validate all five scopes: user metadata, conversation metadata, event metadata,
   success, and agent name. Set `live.filters`, sample rate, and daily limit;
   use `count_matching_conversations` to explain the population before activation.
   No filters means every conversation qualifies. Live conversations have no
   expected output; don't use `{{expected_output}}` in a live judge.
4. For Python, inspect exactly one selected conversation with
   `test_evaluator(inspect_only=true, include_judge_inputs=true)` and review its
   returned inputs and `snapshot_id`. Then test that snapshot with
   `include_judge_inputs=true`, using the current Python function and
   output settings. A changed snapshot must be inspected again. Preserve detailed
   conversation permission checks and the backend's successful-test requirement
   before enabling the definition.
5. Show the definition, scope, sampling, limit, and any alert settings here.
   Create or update the evaluator with the user's authorized settings; enabling
   live grading spends evaluation quota. Backfill is separate: show its preview
   and requested scope before submitting the execution request. Use live summary
   and result reads to explain completion, quota, scores, reasons, and failures.

For **offline experiments**, offer `guided`, `auto`, or `import` based on what
the user brought. Reuse an existing dataset/evaluators or create a setup here.
`generate_setup_examples` supplies calibration examples; save the person's
answers with `update_experiment_setup`. Use checks and examples to draft rows
from logs, imported fixtures, or real code flows. Preserve source conversation
and event IDs in metadata. Treat production replies as evidence, not as correct
expected outputs; propose expected behavior and ask only about uncertain policy.
Review generated criteria and rows here before running. After building, inspect
the evaluator definitions here and mark setup `ready` through the setup tool.
No dashboard visit is needed for any of these review steps.

## Ask first

Ask only for what the logs, configuration, and repo can't tell you:

- Which project and agent to evaluate, if ambiguous.
- Missing policy, acceptable/unacceptable examples, scoring, or passing criteria.
- Online scope, sampling, limits, or offline dataset choices not already specified.
- Whether adding a dev dependency is allowed, when code changes need one.
- Which credentials and accounts the agent may use while evaluating (see
  "Side effects"). Honor setup and run authorization already given in this chat.

Discover existing dataset rows through MCP rather than asking the user to copy
them. Without MCP, use the HTTP fallback in `references/setup-api.md`. A key can
create datasets, evaluators, and a direct experiment; new guided setup and
calibration generation require a signed-in account through MCP.
Without a setup, don't ask for the Agnost API key or the experiment ID until a
remote operation needs them: the local check needs neither.

MCP start/report orchestration uses OAuth and needs no Agnost API key, even
when the client runs the adapter locally. For the standalone SDK remote runner,
use an existing project key with only `evals_run` scope in `AGNOST_API_KEY`. Setup via HTTP instead needs `evals_read` and
`evals_write`; keep that key separate from the agent runner. If a needed key
is missing, ask the user to set it through the client's secure environment or
a gitignored `.env`, not paste it into chat. Never print a key, commit it, or
put its value in a command. MCP OAuth credentials stay in the MCP connection;
do not extract or forward them to the customer's agent.

## Dashboard setup

All dashboard starts use the same creation workflow. Read the current setup,
its saved evaluators, authored or template checks, and existing dataset rows;
the entry label is not permission to replace resources. The Step 2 prompt
always prepares or reuses and checks the local adapter, even when both dataset
and evaluators already exist.

Preserve existing rows regardless of their source metadata and keep linked
evaluator definitions unchanged. Generate cases only for an empty dataset;
when only saved evaluators are selected, use their criteria for those cases
without creating replacement checks. Build only new setup checks. If nothing
is configured, the coding-agent route must provide both checks and test cases
from the real code before building.

After the local rows-file check succeeds, send the tool names, language and
actual entry command with the existing setup build call. Saved-only builds
record that command and advance without AI generation. For a dashboard prompt,
leave setup in `preview` for the person to review; report the verified command
and any blockers, and do not mark it ready or start a remote run. Chat-led setup
continues to use the review and execution instructions below. Inspect current
status on retries: poll active builds and preserve completed resources.

## Workflow

Copy this checklist and track progress:

```text
- [ ] 0. Read or create the experiment setup
- [ ] 1. Find the agent's entry point
- [ ] 2. Settle the row input shape
- [ ] 3. Install agnost-evals
- [ ] 4. Write the adapter and the experiment script
- [ ] 5. Write the rows file
- [ ] 6. Run the rows file until every row answers
- [ ] 7. Upload the test cases (setup work)
- [ ] 8. Build the evaluators (setup work)
- [ ] 9. Run and review the experiment
```

### 0. Read the experiment's setup

Read an existing experiment with `get_experiment` (`GET /experiments/<id>`
for the HTTP fallback). If none exists, use `create_experiment_setup` with the
chosen mode and checks. Keep its `dataset_id` and its `setup`:

- `mode`: `guided` (the person wrote the checks and answered examples),
  `auto` (you propose the checks), or `import` (you bring in their existing
  evals).
- `checks`: each `{ id, text }`. Empty in `auto` and `import` until you add
  them in step 5.
- `examples`: made-up exchanges, each with its `check_id`, the `customer`
  message, the `agent` reply, and the person's `answer`: `fine`, `flag`, or
  `null` when they skipped it. They show where the person draws the line.

Also read what the person brought:

- Test cases: use `get_dataset_rows` (`GET /datasets/<dataset_id>/rows`).
  Existing rows may be uploaded, generated earlier, imported or taken from
  conversations. Keep them as they are regardless of `metadata.source`;
  the adapter is written for their input shape.
- Evaluators: the experiment's `evaluators` may already list some of the
  project's evaluators, reused as they are. They need no check, and when there
  are no `checks` at all there is nothing to build: step 8 sends Agnost
  straight to review.

If `setup` is `null`, the experiment was made without the setup flow: skip
steps 0, 7, and 8 unless the user requested new setup work. If `setup.status`
is `building`, poll it instead of starting another build. For `preview` or
`ready`, resume review or execution; ask before uploading more test cases or building again.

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

In the setup flow, also note the names of the agent's tools, as the model sees
them: step 8 sends them to Agnost.

### 2. Settle the row input shape

A row is `{ "id": "...", "input": <any JSON>, "metadata": { ... } }`. The
adapter receives `input` exactly as the dataset stores it, and the row's
`metadata` object (`{}` when it has none) in its context. It never receives the
row's expected output.

- If the user shared dataset rows, accept their shape. Don't ask them to
  reshape the dataset to fit the code.
- In the setup flow the dataset usually starts empty, so the shape comes from
  the code, as below; imported cases are converted to it. When the person
  brought test cases (step 0), their `input` is the shape: write the adapter
  for it, and don't reshape or re-upload their rows.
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

### 5. Write the rows file

Without a setup, write 3 to 5 rows to `evals/rows.json`, in the input shape
from step 2, that exercise the paths you found in step 1: a typical request, a
follow-up that depends on the history, and an edge case such as missing
information or a request the agent must refuse. Include the dataset rows the
user shared.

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

In the setup flow, the rows file holds the test cases you upload in step 7.
Each row has a short local `id` and:

- `description`: the scenario in one sentence.
- `input`: in the shape from step 2. Use real IDs from the repo's test data or
  seed fixtures where you can.
- `expected_output`: a short phrase such as "A good answer declines the refund,
  cites the 30-day policy, and offers store credit." The adapter never sees it.
- `metadata.source`: `check:<check id>` for a case aimed at a check,
  `flow:<name>` for one from the agent's real flows, or `import:<file>` for an
  imported case. It's for Agnost: don't pass it to the agent.

When the person brought test cases (step 0), the rows file is a sample of
theirs, about 5, used only to check the adapter; upload nothing in step 7
unless additional cases were explicitly requested. For an empty dataset with
saved evaluators and no new checks, draft cases from those saved criteria
without creating replacement checks. Otherwise, what goes in depends on the mode:

- **`guided`**: about 12 rows. For each check, about two aimed at the line
  the person drew: one the agent should pass, and one that tempts the failure
  the check describes, modeled on the examples the person flagged and kept on
  the right side of the ones they marked fine. Fill the rest from the agent's real flows: its tools, routes,
  and the requests the code handles.
- **`auto`**: first propose 3 checks from the code: what this agent must never
  get wrong, given its tools, prompts, and policies, such as acting outside a
  policy, revealing another customer's data, or claiming an action no tool
  took. One plain sentence each, at most 300 characters. Save them with `update_experiment_setup`
  (`PUT /experiments/<id>/setup` in the HTTP fallback) and use the check IDs it returns. Then write
  the rows as in `guided`.
- **`import`**: look for the evals the repo already has: promptfoo configs,
  DeepEval tests, Braintrust or LangSmith dataset exports, pytest eval files,
  and JSON, CSV, or JSONL fixtures. Convert each case into a row in the
  adapter's shape, with its reference answer as `expected_output`, or an "A
  good answer…" phrase from its assertions. Turn their assertions, metrics, and
  graders into at most 10 plain-words checks and save them with
  `update_experiment_setup` (`PUT /experiments/<id>/setup`). Skip what doesn't fit, such as cases the
  adapter's input can't express, or latency and cost limits a judge can't read
  from an answer. Tell the user what you imported, from where, and what you
  skipped. If there's nothing to import, say so and continue as `auto`.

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
report it to the user instead of changing the agent or the row to pass. Rows
aimed at a check are meant to tempt the agent.

### 7. Upload the test cases

For setup work, once every row answers, use `create_dataset_row`
(`POST /datasets/<dataset_id>/rows` in the HTTP fallback), one call per row, with its
`description`, `input`, `expected_output`, and `metadata`, and without the
local `id`: Agnost assigns its own and rejects unknown fields. If the dataset
already has rows, such as from an earlier attempt, don't add the same case
twice.

### 8. Build the evaluators

Once the test cases are in the dataset, call `build_experiment_setup` with the
agent's tool names, script language, and command without arguments. For the
HTTP fallback this is `POST /experiments/<id>/setup/build`, for example
`{"tools": [...], "language": "python", "command": "python -m evals.experiment"}`
(or `"typescript"` and `"npx tsx evals/experiment.ts"`), with no `tools` when
the agent has none. A 202 starts a background build; a 409 can mean it is
already building, so inspect the error and current setup rather than retrying
blindly. Reused evaluators with no checks move straight to `preview`.

Poll `get_experiment` while `setup.status` is `building`, at a modest interval.
`failed` is not completion: report `setup.error`, correct the cause, and retry
only within the user's request. In `preview`, read the created evaluators and
rows and show their criteria, output rules, and examples in this conversation.
Apply requested changes with the evaluator and dataset tools; save setup as
`ready` with `update_experiment_setup`. A build acceptance is not a finished
experiment. `judge_setup_examples(experiment_id, evaluator_id)` refreshes calibration for
one built check after evaluator edits.

### 9. Run and review the experiment

When the user has authorized a run and its side effects are settled, execute
it in this chat using the appropriate path:

- **MCP OAuth orchestration:** call `start_experiment`, then run the real
  checked adapter locally on the returned rows and submit its actual outputs
  with `report_experiment_response`. This needs no Agnost API key; the agent
  still needs its own model/tool credentials. Reuse the SDK's local
  `--rows-file` mode for timeouts and response capture: put only `id`, `input`,
  and `metadata` in a temporary rows file, keeping `expected_output` and grading
  notes out. Preserve the returned UUIDs. Print the full local results as the
  language reference shows; match `rowId` (TypeScript) or `row_id` (Python) to
  the original returned row ID. Report each result's observed `message`,
  `trace`, and `error`, including timed-out or failed rows. This local mode
  does not start another remote run. Poll the original run through MCP.
- **Standalone SDK remote runner:** alternatively run the checked script with
  a separate `evals_run` key from the secure environment, for example
  `npx tsx evals/experiment.ts --experiment-id <experiment-id>`. The SDK starts
  the run, fetches rows, executes the adapter, and reports outputs. Do not call
  `start_experiment` first or use this path after MCP orchestration: it creates
  a second run. This path is useful for existing SDK integrations and CI.
- **Scoring recorded outputs:** explicitly label it as recorded-output scoring,
  not a new agent execution. Call `start_experiment` with a descriptive name
  and metadata, match its returned row IDs to the inspected source evidence,
  and submit each observed answer/trace or real error with
  `report_experiment_response`. Never submit expected answers as agent outputs.
- **No execution access:** finish configuration and explain the exact missing
  runner access. Provide the command for a person or CI to run, but do not
  claim that execution completed. The hosted MCP itself runs no local command.

Read `get_experiment_run` until the recorded run reaches a terminal state,
using returned run IDs and modest polling. Inspect execution errors separately
from low scores, pending rows, and pass/fail/inconclusive verdicts. Report scores,
reasons, row failures, and unresolved coverage here; a failed verdict exits `3`
in the SDK. An inconclusive verdict or scoring wait timeout exits `4`.
After the first completed graded run, save its `baseline_run_id` with
`update_experiment_setup` when it is the baseline the user chose. Regrading
stored answers with `regrade_experiment_run` does not rerun the customer's agent.
It retains the original expected outputs by default. If only the expectations
changed, set `use_current_dataset=true`; Agnost requires the same row IDs and
unchanged inputs, preserves the actual answers, and grades the revised references.
For a quick calibration before a full run, call `test_evaluator` with 1–20
`rows`, each containing `input`, `expected_output`, and an actual `agent_output`
(including trace/history). It returns preview grades without saving them or
executing the customer's agent. Do not combine rows with conversation selectors.

Use numeric `metadata.order` for explicit case order, or `metadata.case_order`
and `metadata.turn_index` for conversation cases; creation time and ID break ties.
Saved setups allow check-description edits retaining every check ID. Such edits
do not change the linked evaluator's source; update the evaluator separately.

The runner key and experiment must belong to the same project. For a different
Agnost environment, set `AGNOST_ENDPOINT` to its API URL. Add the language
reference's GitHub Actions job only when the user wants CI; use a secret for
`AGNOST_API_KEY`. If execution was not requested, leave a ready setup and the
reproducible command rather than starting a paid run.

## Side effects

The adapter runs the real agent once per row, on every run. Before the first
run, check what the agent's tools do:

- Tools that act on the outside world, such as payments, emails, bookings,
  tickets, or writes to a shared database, must point at a sandbox or test
  account, or be stubbed in the experiment script. Ask the user which.
- Use the user's development model keys unless they say otherwise. Every run
  spends model tokens on every row.
- Each row's trace, including what its tools returned, is stored in Agnost and
  given to every LLM judge, and so are the test cases you upload. Tell the
  user. Use authorized logs for log-based evals and sandbox records for code
  runs; keep secrets and unrelated customer data out of generated cases.

## Done when

- The requested online evaluator or offline setup is saved in the selected
  project, and its criteria, scope, and examples have been reviewed in chat.
- For codebase execution, `evals/` holds the adapter and rows file, the local
  rows-file check succeeds, and its answers and full traces were inspected.
- For an authorized run, its actual terminal status, scores, reasons, and
  failing rows are reported; its chosen baseline is saved when applicable.
- For online grading, activation/backfill state and any quota or access limits
  are reported. Missing evidence or permissions are never a pass.
- Any missing runner access, unrequested execution, skipped cases, side effects,
  unavailable test records, or app code changes are stated explicitly.
