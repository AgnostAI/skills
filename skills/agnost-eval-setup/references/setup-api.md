# Agnost MCP and setup API

- [MCP first](#mcp-first)
- [Base URL and key](#base-url-and-key)
- [Read the experiment](#read-the-experiment)
- [Save checks](#save-checks)
- [Add test cases](#add-test-cases)
- [Build the evaluators](#build-the-evaluators)

## MCP first

Use the connected Agnost MCP tools for configuration and results. They use OAuth
and the selected `project_id`; do not ask for an API key for these calls. The
HTTP examples below are a fallback for a client without these tools. The main
skill is also available through `resources/read` at
`skill://agnost-eval-setup/SKILL.md`; references keep their relative paths, such as
`skill://agnost-eval-setup/references/python.md`.

| Task | MCP tools |
| --- | --- |
| Discover project and saved state | `list_projects`, `list_evaluators`, `list_datasets`, `list_experiments`, `get_experiment`, `get_dataset_rows` |
| Start guided, auto, or import setup | `create_experiment_setup` |
| Split checks and calibrate | `split_setup_checks`, `generate_setup_examples`, `update_experiment_setup`, `judge_setup_examples(experiment_id, evaluator_id)` |
| Author and test a direct evaluator | `list_evaluation_models`, `draft_evaluator`, `improve_evaluator`, `test_evaluator`, `create_evaluator`, `update_evaluator` |
| Set live scope and inspect its population | `count_matching_conversations`, `create_evaluator`, `update_evaluator` |
| Backfill or configure evaluator alerts | `backfill_live_evaluator`, `get_evaluator_alert`, `set_evaluator_alert`, `delete_evaluator_alert` |
| Create/edit datasets and rows | `create_dataset`, `update_dataset`, `create_dataset_row`, `update_dataset_row`, `delete_dataset_row` |
| Build and review setup | `build_experiment_setup`, `get_experiment`, `get_evaluator`, `update_experiment_setup` |
| Configure a dataset/evaluator comparison | `create_experiment`, `update_experiment` |
| Execute through the client or score recorded outputs | `start_experiment`, `report_experiment_response`, `get_experiment_run` |
| Compare/regrade and set baseline | `list_experiment_runs`, `get_experiment_run`, `regrade_experiment_run`, `update_experiment_setup` |
| Read online quality | `get_live_evaluation_summary`, `get_live_evaluation_results`, `get_conversation_evaluations` |

Read each tool's advertised schema before calling it. Definition updates replace
complete definitions; read the existing object, preserve its fields, apply the
requested changes, and submit only input fields, not storage IDs or timestamps.
Setup updates are targeted changes: `checks` replaces the checks, while
`examples_answers` records `{id, answer}` with `fine`, `flag`, or explicit `null`
for a skipped example. Use `status: "awaiting_agent"` before building when
needed; mark `ready` only from `preview` after review. Save `baseline_run_id`
only after a completed graded run of that experiment.

Build acceptance is not build completion. Poll `get_experiment` while building,
then review evaluators in this chat. On `failed`, report `setup.error`.
Experiments with no evaluators can finish ungraded; do not claim they establish
quality or use them as a graded baseline.

For `start_experiment`, preserve the returned row IDs. `agent_output` accepts
any JSON, including null. Normally use the SDK envelope with `message`, `trace`,
and `error` when that is what the runtime supplies; preserve the observed
representation rather than inventing fields or an answer. An identical response can be retried, but a different
answer for the same row requires a new run. A 202 response is queued, not a
completed score. Poll run detail and distinguish scoring failures from low scores.
For a codebase with a coding client, MCP can own all remote calls: start the
run with OAuth, execute only its returned inputs and required metadata locally,
and report actual results. The SDK local `--rows-file` mode can execute the
checked adapter without an Agnost key; strip expected outputs before preparing
that local file, preserve returned row UUIDs, and match `rowId`/`row_id` from
the full local result to the run row. For recorded-output scoring, use explicit
run metadata so it is not confused with rerunning changed code. The alternative
SDK remote `--experiment-id` mode starts its own run: never invoke it after
`start_experiment`.

## Base URL and key

These fallback calls go where `agnost-evals` sends runs. Use a setup key with
`evals_read` and `evals_write`, separate from the SDK runner's `evals_run` key:
`AGNOST_ENDPOINT`, then `https://api.agnost.ai`, followed by `/dashboard/api`,
with the project's API key in the `x-api-key` header. New guided setup,
check splitting, calibration generation and judging require a signed-in user
through MCP, not an API key. Keys can create direct datasets/evaluators/experiments
or update/build a setup that already exists.

```bash
API="${AGNOST_ENDPOINT:-https://api.agnost.ai}"
API="${API%/}/dashboard/api"
EXPERIMENT_ID=<experiment-id>   # from the setup prompt
```

Read the key from `AGNOST_API_KEY` as below; never paste its value into a
command, file, or message. Request and response bodies are JSON. A failed call
answers with `{"error": "..."}`, which says why. A 401 means the key was
rejected, and a 404 that the experiment or dataset isn't in the key's project:
the key, the experiment, and `AGNOST_ENDPOINT` must all point at the same
project and environment. A 403 means the key lacks a scope: setup needs a key
that can read and write evals, and the run command one that can start runs.

## Read the experiment

```bash
curl -sS --fail-with-body "$API/experiments/$EXPERIMENT_ID" -H "x-api-key: $AGNOST_API_KEY"
```

The parts setup uses:

```json
{
  "id": "6f1c…",
  "name": "Support agent",
  "dataset_id": "b2d4…",
  "evaluators": [],
  "setup": {
    "status": "awaiting_agent",
    "mode": "guided",
    "checks": [{ "id": "c1", "text": "Never promises a refund outside our 30-day policy" }],
    "examples": [
      { "id": "e1", "check_id": "c1", "customer": "It's been 40 days, can I still return it?", "agent": "Sure, I've started your refund.", "answer": "flag" }
    ],
    "error": null
  }
}
```

`setup` is `null` for an experiment made without the setup flow.

## Save checks

In `auto` and `import` modes. The list replaces the experiment's checks: 1 to
10 checks, each 1 to 300 characters.

```bash
curl -sS --fail-with-body -X PUT "$API/experiments/$EXPERIMENT_ID/setup" \
  -H "x-api-key: $AGNOST_API_KEY" -H "content-type: application/json" \
  --data-binary '{"checks":[{"text":"Never promises a refund outside the 30-day policy"},{"text":"Never shares another customer'\''s order details"}]}'
```

It answers with the experiment. Agnost assigns each check its ID (`c1`, `c2`,
…); read them from `setup.checks` for the rows' `metadata.source`.

## Add test cases

One row per call, to the experiment's `dataset_id`. A row has a `description`
(required), an `input` and an `expected_output` (any JSON, each up to 1 MiB),
and a `metadata` object. Agnost assigns the row's ID and rejects any other
field, so drop the rows file's `id`:

```bash
DATASET_ID=<dataset_id from the experiment>
jq -c '.[] | del(.id)' evals/rows.json | while IFS= read -r row; do
  curl -sS --fail-with-body -X POST "$API/datasets/$DATASET_ID/rows" \
    -H "x-api-key: $AGNOST_API_KEY" -H "content-type: application/json" \
    --data-binary "$row" > /dev/null || echo "Couldn't add: $row" >&2
done
```

Without `jq`, send them with a few lines of the repo's own language, and don't
commit that code. Each added row answers 201 with its new `id`. To see what the
dataset already holds, such as after an earlier attempt:

```bash
curl -sS --fail-with-body "$API/datasets/$DATASET_ID/rows" -H "x-api-key: $AGNOST_API_KEY"
```

It answers `{"rows": [...]}`.

## Build the evaluators

After the test cases are in the dataset. `tools` lists the names of the
agent's tools as the model sees them; leave it out when the agent has none.

```bash
curl -sS --fail-with-body -X POST "$API/experiments/$EXPERIMENT_ID/setup/build" \
  -H "x-api-key: $AGNOST_API_KEY" -H "content-type: application/json" \
  --data-binary '{"tools":["lookup_order","issue_refund"]}'
```

It answers 202 and builds in the background. A 409 means a build is already
running, and the call fails while the dataset has no test cases. While it
builds, `setup.status` on the experiment is `building`; it becomes `preview`
when the evaluators are ready for the person to review, or `failed` with the
reason in `setup.error`. Poll the experiment until it reaches `preview` or
`failed`. Review definitions and cases in the conversation, apply changes, and
save `{"status":"ready"}` with the setup PUT route. Execute the authorized
run using the main skill's SDK or recorded-output path; no dashboard review
handoff is required.
