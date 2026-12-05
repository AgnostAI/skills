# Agnost API for the setup flow

- [Base URL and key](#base-url-and-key)
- [Read the experiment](#read-the-experiment)
- [Save checks](#save-checks)
- [Add test cases](#add-test-cases)
- [Build the evaluators](#build-the-evaluators)

## Base URL and key

The calls go where `agnost-evals` sends runs, with the same key:
`AGNOST_ENDPOINT`, then `https://api.agnost.ai`, followed by `/dashboard/api`,
with the project's API key in the `x-api-key` header.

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
reason in `setup.error`, which the dashboard shows with a way to retry. Don't
wait for it, and don't start a run: the person runs the experiment from the
dashboard after reviewing.
