# Agnost AI skills

Public agent skills for Agnost AI:

| Skill | What it's for |
| --- | --- |
| [`agnost-analytics`](skills/agnost-analytics/SKILL.md) | Answers AI-agent analytics questions through the connected Agnost MCP, including conversation topics, user needs, interesting conversations and tool failures |
| [`agnost-ai`](skills/agnost-ai/SKILL.md) | Adds Agnost AI analytics to Python and TypeScript customer apps |
| [`agnost-eval-setup`](skills/agnost-eval-setup/SKILL.md) | Sets up Agnost experiments (evals) on a customer's own Python or TypeScript agent with the `agnost-evals` package |

Most of this README covers `agnost-ai`; see
[agnost-eval-setup](#agnost-eval-setup) for experiment setup.

For analysis of existing data, install `npx skills add AgnostAI/skills --skill agnost-analytics`
and connect the hosted MCP at `https://mcp.agnost.ai/mcp`. The analytics skill is also
served as an MCP resource at `skill://agnost-analytics/SKILL.md`; resource support
does not itself imply automatic skill activation. It is separate from the
`agnost-ai` instrumentation workflow.

## Skill Route

Use the `skills/agnost-ai/` directory as the installed agent skill. An AI agent
or CLI tool loads `skills/agnost-ai/SKILL.md`, asks for missing project facts,
inspects existing telemetry, keeps an existing OTel path or Agnost SDK, prefers
the framework's OTel route when one is supported, otherwise chooses the matching
SDK/MCP route, and verifies the full conversation model with real customer-app
interactions after restart/deploy.

Do not make an npm package, global binary, or one-shot runner the product
surface. Bundled scripts are helpers after the route is chosen.

## Install

Once mirrored to the public `AgnostAI/skills` repo, install with:

```bash
npx skills add AgnostAI/skills --skill agnost-ai
```

There is no separate `skill.yml`. The skill manifest is the YAML frontmatter in
`skills/agnost-ai/SKILL.md`, which is what the Vercel Skills CLI discovers and
installs.

## Agent Helper Commands

From the target project root, an agent may call helpers by absolute path:

```bash
node "$SKILL_DIR/scripts/detect.mjs" --dir . --strategy <auto|sdk|otel> --json
node "$SKILL_DIR/scripts/instrument.mjs" --dir . --framework <framework> --project-id <project-id> --mode <local|prod> --env-mode <file|shell|manual> --json
node "$SKILL_DIR/scripts/send-demo.mjs" --project-id <project-id> --transport <ingest|otel> --mode <local|prod> --json
node "$SKILL_DIR/scripts/report.mjs" --dir . --step <step> [--status failed --reason <code>]
```

`send-demo.mjs` checks transport only. Real verification still requires a
customer chat, agent action, or MCP tool call after restart/deploy.

## Setup Telemetry

The skill reports anonymous setup progress to `POST /api/v1/setup-events` so
Agnost can see where setups stall. `detect.mjs`, `instrument.mjs`, and
`send-demo.mjs` report their own steps; the agent reports the rest with
`report.mjs`. Reports carry identifiers only: step, status, reason code,
framework, language, route, file count, and elapsed time. They never include
error text, file paths, code, or env values. Each report waits at most two
seconds and never changes a script's output or exit code. Set
`AGNOST_TELEMETRY=0` or `DO_NOT_TRACK=1` to turn reporting off.

## Supported Routes

Prefer OpenTelemetry whenever the target framework has a supported OTel route,
including apps with no OTel today. Inspect an existing OTel path before adding
another integration. When it emits a supported span family, keep it and fill
only proven identity, hierarchy, attribute, or metadata gaps. When the app
already uses an Agnost SDK or MCP wrapper, keep it. Dedicated MCP servers and
frameworks without a supported OTel route use the matching SDK/MCP route below,
which is also the fallback when an OTel route fails trace validation. Adding OTel
never removes an existing exporter, SDK, or wrapper.

### Application and agent frameworks

| Target | Path |
| --- | --- |
| TypeScript conversation app | `agnostai` SDK dependency/env plus real handler wrapping |
| Python conversation app | `agnost` SDK dependency/env plus real handler wrapping |
| TypeScript MCP server | `agnost` MCP wrapper dependency/env plus server patch |
| Python MCP/FastMCP server | `agnost-mcp` wrapper dependency/env plus server patch |
| Vercel AI SDK | Official Agnost OTel exporter setup plus modern AI SDK telemetry option |
| OpenAI SDK | Existing or selected OpenInference + OTLP dependency/env |
| Mastra | OTel dependency/env plus startup observability config |
| Spectrum TS | OTel dependency/env plus app-level message-loop span recipe |
| LangChain | LangSmith/OTLP dependency/env |
| AG2, Atomic Agents, AWS Strands Agents, Microsoft Agent Framework | Built-in GenAI OTel export to the Agnost collector |
| smolagents, Haystack, CAMEL-AI, PraisonAI | OpenInference instrumentation plus OTLP |
| Browser Use | Pydantic AI OTel spans plus a baggage processor for session and user |
| CopilotKit, Stagehand, Motia, Trigger.dev | Vercel AI SDK telemetry routed to the Agnost collector |
| Dify | Dify's built-in OpenTelemetry tracing provider |
| Inngest AgentKit | GenAI spans around `network.run()` and tool handlers |
| BAML, Letta | Agnost SDK around the real call |
| n8n | HTTP Request nodes to the Agnost ingest API |

### Voice agents

| Target | Path |
| --- | --- |
| LiveKit Agents (Python or TypeScript) | Native LiveKit traces through a standard OTel batch exporter |
| Retell | `call_analyzed` webhook to the Agnost voice endpoint |
| AgentPhone (hosted voice mode) | `agent.call_ended` per-agent webhook to the Agnost voice endpoint |
| Bolna | Per-agent execution webhook to the Agnost voice endpoint |
| ElevenLabs Agents | Post-call transcription webhook to the Agnost voice endpoint |
| Bland AI | Post-call webhook to the Agnost voice endpoint |
| Synthflow | Per-agent post-call webhook to the Agnost voice endpoint |
| Smallest AI Atoms | Post-conversation webhook to the Agnost voice endpoint |
| Cartesia | Call webhook to the Agnost voice endpoint |
| Ultravox | `call.ended` handler that records messages with the Python SDK |
| Deepgram Voice Agent API | Python SDK in the Voice Agent WebSocket client |
| Rasa | Custom event broker with the Python SDK |
| Voiceflow | Python SDK around Dialog API calls |
| Botpress | Studio hooks that post to the Agnost ingest API |

When a TypeScript package contains MCP code and regular app/agent/model code,
prefer its framework's OTel route and use the TypeScript conversation app path
only when no supported OTel route exists. Reserve the MCP wrapper path for
packages whose main surface is a dedicated MCP server.

For TypeScript MCP servers with OAuth, preserve the official transport request
path or explicitly pass `requestInfo`/`authInfo` through custom transports.
When available, attach non-secret `{ userId, tokenId }` on `req.auth.extra` so
Agnost can attribute the user and group stateless calls by OAuth grant.

Generic app rewrites stay recipe-driven until the real handler shape is known.

Input and output capture is on by default. Negative options such as
`disableInput` / `disableOutput` or `disable_input` / `disable_output` should
stay false or omitted unless the user explicitly wants redaction.

## Env Output

Agents may write `.env`, write shell export lines, or report manual env vars.
Prod integrations require the real dashboard org id.

## agnost-eval-setup

Sets up Agnost experiments on a customer's own agent. An Agnost experiment
pairs a dataset with evaluators; the `agnost-evals` package (npm and PyPI) runs
the customer's agent on each dataset row and reports each answer and the agent's
trace to Agnost, which scores them. The skill guides an agent to find the real
agent entry point, write the adapter that runs it on one row and returns its
answer and trace, check the adapter on a local rows
file, and hand over the `--experiment-id` command for local or CI runs.

Given a setup prompt from the Agnost dashboard, it also reads the experiment's
checks over the Agnost API, drafts test cases aimed at them (or imports the
repo's existing evals), uploads them to the experiment's dataset, and asks
Agnost to build one evaluator per check. It doesn't start a run: the person
reviews the evaluators in the dashboard and runs the experiment from there.
The API calls are in `references/setup-api.md`.

```bash
npx skills add AgnostAI/skills --skill agnost-eval-setup
```

The skill has no scripts: the adapter is the only code it writes, and the
`agnost-evals` package and Agnost's API do the rest.

## Skill Contents

```text
skills/
  agnost-ai/
    SKILL.md
    references/frameworks.md
    scripts/
      provision.mjs
      detect.mjs
      instrument.mjs
      run.mjs
      send-demo.mjs
      report.mjs
      lib/agnost.mjs
  agnost-eval-setup/
    SKILL.md
    references/typescript.md
    references/python.md
    references/setup-api.md
README.md
TEST-REPORT.md
```

Scripts use Node >= 18 and no runtime dependencies.

The routing, skill-contract, instrumentation, eval-setup contract, and telemetry
tests run without the local dev stack:

```bash
node --test test/detect-routing.mjs test/skill-contract.mjs test/livekit-instrumentation.mjs test/framework-instrumentation.mjs test/eval-setup-contract.mjs test/telemetry.mjs
```
