# agnost-evals for Python

- [Install and run](#install-and-run)
- [Experiment script](#experiment-script)
- [The trace](#the-trace)
- [Read every answer](#read-every-answer)
- [Async or plain adapter](#async-or-plain-adapter)
- [Adapter shapes](#adapter-shapes)
- [Options](#options)
- [What each row records](#what-each-row-records)
- [Exit codes](#exit-codes)
- [Run in CI](#run-in-ci)
- [Troubleshooting](#troubleshooting)

## Install and run

Requires Python 3.10 or newer.

```bash
pip install agnost-evals          # or: uv add --dev agnost-evals / poetry add --group dev agnost-evals
```

Create an empty `evals/__init__.py`, then run the script as a module from the
repo root, so the app's imports resolve the way they do in its tests:

```bash
python -m evals.experiment --rows-file evals/rows.json
AGNOST_API_KEY=agnost_... python -m evals.experiment --experiment-id <experiment-id>
```

Prefix the commands with `uv run` or `poetry run` when the repo uses them.

## Experiment script

```python
# evals/experiment.py
from agnost_evals import AdapterContext, run_experiment
from dotenv import load_dotenv

load_dotenv()  # before the app imports, so module-level clients find their keys

from app.agent import SupportAgent  # noqa: E402
from app.db import db  # noqa: E402


async def adapter(input: dict, context: AdapterContext) -> dict:
    # A fresh agent per row; `db` holds no conversation state, so rows share it.
    agent = SupportAgent(db=db, customer_id=input["customer_id"], history=input["history"])
    reply = await agent.reply(input["message"])
    return {"message": reply.text, "trace": reply.messages}


if __name__ == "__main__":
    run_experiment(adapter)
```

- Load config with the app's own mechanism, before importing app modules that
  read it at import time, such as a module-level `OpenAI()` client.

- `run_experiment` reads `--rows-file` or `--experiment-id` from the command
  line, ignores flags it doesn't know, prints each row and a summary, and exits
  the process with the exit code.
- The adapter gets `(input, context)`: `context.row_id` is the row's ID,
  `context.metadata` is the row's metadata dict (`{}` when it has none), and
  `context.cancelled` is a `threading.Event`. Read only the metadata fields the
  agent needs, such as `context.metadata.get("tier")`.
- Rows aren't checked against any type; raise a clear error when a field the
  agent can't do without is missing.
- Call `run_experiment` from synchronous code, such as the bottom of the
  script, never from inside `asyncio.run` or a running event loop. It doesn't
  work in a notebook.
- Rows run one at a time, in order, by default. For a slow agent, pass
  `--concurrency <n>` (or `concurrency=n`) to run up to n rows at once; results
  keep dataset order. Only raise it when the agent is safe to run side by side
  and its model rate limits allow it.

## The trace

Return a dict with exactly the keys `message` and `trace` to send the agent's
trace with its answer. Any other dict, including one with an extra key, is sent
whole as the answer, the same as before.

- `trace` is the run as the framework records it, from the row's input to the
  final answer: the message list, steps, or run items the call already returns.
  Pass it unchanged; "Adapter shapes" below shows where each framework keeps it.
- It is sent as JSON. Pydantic v2 models, such as LangChain messages, and
  dataclasses are converted the same way as an answer.
- Evaluators receive `agent_output` as `{"message", "trace", "error"}`. Python
  evaluators read `agent_output["trace"]`, and LLM judges see the whole object.
- A trace larger than 262,144 bytes of JSON, or one that can't be converted to
  JSON, isn't sent: the row still reports its answer, and `trace not sent`
  under the row says why. Return a smaller part of the run, such as the
  messages without raw request bodies, rather than truncating it.
- A row that raises, times out, or is cancelled sends no trace.

## Read every answer

The printed lines cut each answer at 80 characters. While checking the rows
file, print the full results from the same run, then restore the plain call:

```python
import dataclasses
import json

result = run_experiment(adapter, exit=False)
print(json.dumps([dataclasses.asdict(row) for row in result.rows], ensure_ascii=False, indent=2))
```

To check that cancellation reaches an `async` agent, run once with a small
`timeout`, such as `1`: the timed-out rows should stop and the process should
exit promptly.

## Async or plain adapter

Match the agent's entry point:

- **The entry point is `async def`**: write an `async def` adapter. When a row
  times out or the run is cancelled, it is cancelled with
  `asyncio.CancelledError`. All `async` adapters run on one event loop for the
  whole run, so async clients created once, such as `AsyncOpenAI`, keep working
  from row to row. Never call blocking code inside it, such as a sync HTTP
  client, a sync database driver, or `time.sleep`: it stalls the event loop, so
  the timeout can't stop it, and an answer that arrives late is recorded as
  timed out. Wrap unavoidable blocking calls in `await asyncio.to_thread(...)`.
- **The entry point is a plain function**: write a plain adapter. It runs on its
  own thread, and a row that times out is recorded as timed out but isn't
  stopped; it keeps running in the background until it returns. Check
  `context.cancelled` between steps to stop it early.

## Adapter shapes

Wrap the call that turns one user message into the reply. When the app already
wraps the framework call in its own function, call that function instead of
repeating its configuration.

**OpenAI Agents SDK**

```python
from agents import Runner


async def adapter(input: dict, context: AdapterContext) -> dict:
    items = [*input["history"], {"role": "user", "content": input["message"]}]
    result = await Runner.run(support_agent, items, context=AppContext(customer_id=input["customer_id"]))
    return {"message": result.final_output, "trace": result.to_input_list()}
```

`result.to_input_list()` is the input followed by every item the run produced:
messages, tool calls, tool results, and handoffs.

**LangChain or LangGraph**

```python
import uuid


async def adapter(input: dict, context: AdapterContext) -> dict:
    messages = [*input["history"], {"role": "user", "content": input["message"]}]
    state = await graph.ainvoke({"messages": messages}, config={"configurable": {"thread_id": str(uuid.uuid4())}})
    return {"message": state["messages"][-1].content, "trace": state["messages"]}
```

`state["messages"]` is the whole conversation, tool messages included. A new
`thread_id` per row keeps a persistent checkpointer from resuming an earlier
row's thread. Pass the app's runtime `context=` the same way the app does.

**CrewAI**

```python
def adapter(input: dict, context: AdapterContext) -> dict:
    crew = build_crew()  # a fresh crew per row
    output = crew.kickoff(inputs=input)
    return {"message": output.raw, "trace": output.tasks_output}
```

`output.tasks_output` holds each task's output in order, with the agent that
produced it.

**An agent behind a running server**

Start the server with test credentials first, then:

```python
import os

import httpx


async def adapter(input: dict, context: AdapterContext) -> dict:
    async with httpx.AsyncClient(timeout=None) as client:
        response = await client.post(f"{os.environ['AGENT_URL']}/api/chat", json=input)
    response.raise_for_status()
    body = response.json()
    return {"message": body["reply"], "trace": body["messages"]}
```

Send the trace only when the endpoint already returns the run's messages or
steps; when it returns just the reply, return `body["reply"]`. For a streaming
endpoint, read the whole stream and return the final text.

## Options

| Option | Default | |
| --- | --- | --- |
| `adapter` | required | Called once per row with `(input, context)` |
| `experiment_id` | `--experiment-id` argument | The Agnost experiment to run |
| `api_key` | `AGNOST_API_KEY` | The project's API key |
| `endpoint` | `AGNOST_ENDPOINT`, then `https://api.agnost.ai` | The Agnost API |
| `rows_file` | `--rows-file` argument | JSON file of rows to run locally instead |
| `timeout` | `120` | Seconds one row may run |
| `cancel` | none | A `threading.Event` that cancels the run when set, like Ctrl+C |
| `exit` | `True` | Exit the process with the exit code; pass `False` to get the result |
| `argv` | `sys.argv[1:]` | Arguments to read the two flags from |

Pass either an experiment ID or a rows file, not both. With `exit=False`,
`run_experiment` returns a result with `exit_code`, `rows`, and `run_id`, where
`run_id` is only set for an experiment run.

## What each row records

| What the adapter does | Answer | Trace | Error |
| --- | --- | --- | --- |
| Returns a string | The string, even if empty | none | none |
| Returns `{"message": ..., "trace": ...}` | `message`, like any returned value | `trace` as JSON | none |
| Returns a Pydantic v2 model, dataclass, or other JSON value | The value as JSON | none | none |
| Returns `None` | none | none | The adapter returned no answer |
| Raises | none | none | The exception's type and message |
| Returns more than 100,000 characters | none | `trace`, if returned | The answer's length |
| Returns a trace over 262,144 bytes of JSON | The answer | none; `trace not sent` is printed | none |
| Runs past `timeout` | none | none | `Timed out after 120s` |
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
      - uses: actions/setup-python@v5
        with:
          python-version: "3.12"
      - run: pip install -r requirements.txt 'agnost-evals>=0.1.1'
      - uses: AgnostAI/skills/actions/eval@main # pin to a reviewed commit SHA
        with:
          api-key: ${{ secrets.AGNOST_API_KEY }}
          experiment-id: ${{ vars.AGNOST_EXPERIMENT_ID }}
          # pass-threshold: "0.8" # optional additional overall floor
          command: python -m evals.experiment --experiment-id "$AGNOST_EXPERIMENT_ID"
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
- **`ModuleNotFoundError` for the app**: run `python -m evals.experiment` from
  the repo root, with `evals/__init__.py` present, instead of
  `python evals/experiment.py`.
- **"can't run inside an event loop"**: `run_experiment` was called from async
  code; call it from the script's top level.
- **Every row times out**: the agent is stuck, often waiting on a missing
  environment variable, a human approval, or a service that isn't running, or
  an `async` adapter is blocking the event loop. Call the entry point with one
  row's input directly to see where.
- **"The adapter returned no answer"**: the adapter returned `None`; return the
  final text.
- **The answer is a large JSON object**: the adapter returned the whole result,
  or a dict with keys besides `message` and `trace`; return
  `{"message": ..., "trace": ...}` with the text as `message`.
- **"trace not sent"**: see "The trace" above.
- **"Couldn't report row"**: Agnost didn't accept a response after retries. The
  rows already reported stay in that run; rerun to start a new one.
