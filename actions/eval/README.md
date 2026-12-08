# Agnost offline eval action

Run your existing Python or TypeScript experiment script in GitHub Actions. It
uses `agnost-evals >=0.1.1` to run your agent, report each answer and trace, wait
for scoring, and record the run with its commit and PR metadata in Agnost.

Install your agent's dependencies and runtime before this action. Use a
GitHub-hosted Ubuntu runner with Bash and Node 20+. For example:

```yaml
name: Agnost eval
on:
  pull_request:
  workflow_dispatch:
permissions:
  contents: read
jobs:
  eval:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci # includes agnost-evals >=0.1.1 and tsx
      - uses: AgnostAI/skills/actions/eval@main # pin to a reviewed commit SHA
        id: eval
        with:
          api-key: ${{ secrets.AGNOST_API_KEY }}
          experiment-id: ${{ vars.AGNOST_EXPERIMENT_ID }}
          command: npx tsx evals/experiment.ts --experiment-id "$AGNOST_EXPERIMENT_ID"
          pass-threshold: "0.8"
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
```

For Python, set up Python and install your app plus `agnost-evals>=0.1.1`, then
use `command: python -m evals.experiment --experiment-id "$AGNOST_EXPERIMENT_ID"`.
Use your actual module path and agent provider secrets. Run exactly one
experiment per action; never pass `--no-wait` or suppress SDK failures.

| Input | Meaning |
| --- | --- |
| `api-key` | Required project API key, supplied from a secret. |
| `experiment-id` | Required experiment UUID belonging to that project. |
| `command` | Required command that runs the SDK experiment script. |
| `pass-threshold` | Optional additional overall score floor, from 0 to 1. |
| `working-directory` | Agent directory relative to the workspace; defaults to `.`. |

The action sets `AGNOST_API_KEY` and `AGNOST_EXPERIMENT_ID` for the command.
To use another Agnost environment, set `AGNOST_ENDPOINT` through `env`.

With no `pass-threshold`, the experiment must have a saved pass threshold or
evaluator minimum and return a passing verdict. An action threshold adds a
floor; it never relaxes a saved threshold or evaluator minimum. Thresholds use
the normalized score (0.8 means 80%), with the same 1e-9 tolerance as Agnost.
An uncertain range passes only when its lower bound reaches the threshold.
Missing scores, unfinished scoring, failed agent responses, inconclusive
verdicts and commands without a valid SDK result fail the check.

The job summary shows the verdict, run ID, overall score lower bound and
threshold. Outputs are `run-id`, `verdict` (`passed`, `failed`, `inconclusive`,
`error`) and `score` (the lower bound from 0 to 1, or empty). The private temporary
SDK report contains only IDs, counts and scores, and is deleted after the check;
answers and traces go to Agnost through the existing SDK reporting path.

The dashboard switch saves a preference. Commit the workflow to install the
check, and make its job required in branch protection if it must block merges.
Fork PRs do not receive repository secrets. Use a reviewed, trusted workflow
for those; never expose keys to PR code with `pull_request_target`.

This action is maintained in Agnost's private source repository and mirrored
here by the existing public-skills sync. Its SDK changes must be published as
0.1.1 or later before customers use it.
