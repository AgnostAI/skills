#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const skill = readFileSync(join(root, "skills/agnost-ai/SKILL.md"), "utf8");
const readme = readFileSync(join(root, "README.md"), "utf8");
const frameworks = readFileSync(join(root, "skills/agnost-ai/references/frameworks.md"), "utf8");

test("skill treats an existing supported OTel path as first-class", () => {
  assert.doesNotMatch(skill, /Use OTel only when the user explicitly requests OTel/);
  assert.match(skill, /existing OpenTelemetry/i);
  assert.match(skill, /supported span/i);
  assert.match(skill, /real (interaction|trace)/i);
  assert.doesNotMatch(readme, /uses OTel only when requested/i);
  assert.doesNotMatch(frameworks, /use OTel recipes\s+only when the user explicitly asks/i);
});

test("OTel validation covers Agnost conversation fidelity", () => {
  for (const required of [
    "agnost.user_id",
    "agnost.session_id",
    "parent",
    "gen_ai.usage.input_tokens",
    "gen_ai.usage.output_tokens",
    "user.*",
    "conversation.*",
    "event metadata",
  ]) {
    assert.ok(skill.includes(required), `missing OTel validation requirement: ${required}`);
  }
  assert.match(skill, /all (?:the )?conversations/i);
  assert.match(skill, /all (?:the )?(?:events|turns)/i);
  assert.match(skill, /tool spans/i);
});

test("LiveKit guidance maps users with user.id", () => {
  const livekitReference = frameworks.match(
    /## livekit agents: native OTLP[\s\S]*?(?=\n## )/,
  )?.[0];

  assert.ok(livekitReference, "missing LiveKit reference section");
  assert.match(livekitReference, /"user\.id": user_id/);
  assert.match(livekitReference, /"user\.id": userId/);
  assert.doesNotMatch(livekitReference, /enduser\.id/);
  assert.match(readme, /### Voice agents[\s\S]*?\| LiveKit Agents/);
  assert.match(skill, /Voice-agent routes:[\s\S]*?#livekit-agents-native-otlp/);
  assert.match(skill, /### Voice agents[\s\S]*?For `livekit-ts` or `livekit-py`/);
  assert.match(skill, /For `livekit-ts` or `livekit-py`[\s\S]*?Use `session\.id`,\n`user\.id`/);
});

test("Retell uses the final analyzed-call webhook instead of OTLP", () => {
  const retellReference = frameworks.match(
    /## retell: call_analyzed webhook[\s\S]*?(?=\n## )/,
  )?.[0];

  assert.ok(retellReference, "missing Retell webhook reference section");
  assert.match(skill, /Retell does not expose a documented OTLP export/);
  assert.match(skill, /enable `call_analyzed`/i);
  assert.match(skill, /do not add an OTel exporter/i);
  assert.match(retellReference, /\/api\/voice\/v1\/webhooks\/retell\?org_id=/);
  assert.match(retellReference, /acknowledges[\s\S]*?`transcript_updated`/i);
  assert.match(retellReference, /Never forward or\nlog the Retell call `access_token`/);
  assert.match(readme, /\| Retell \| `call_analyzed` webhook/);
});

test("conversation recipes fail clearly when SDK initialization did not produce an interaction", () => {
  const typescriptRecipe = frameworks.match(
    /## conversation-ts: agnostai[\s\S]*?(?=\n## )/,
  )?.[0];
  const pythonRecipe = frameworks.match(
    /## conversation-py: agnost[\s\S]*?(?=\n## )/,
  )?.[0];

  assert.ok(typescriptRecipe, "missing TypeScript conversation recipe");
  assert.ok(pythonRecipe, "missing Python conversation recipe");
  assert.match(typescriptRecipe, /if \(!interaction\)/);
  assert.match(typescriptRecipe, /Agnost is not initialized/);
  assert.match(pythonRecipe, /if interaction is None:/);
  assert.match(pythonRecipe, /Agnost is not initialized/);
});

test("AgentPhone uses the hosted-agent call_ended webhook instead of OTLP", () => {
  const agentphoneReference = frameworks.match(
    /## agentphone: agent\.call_ended webhook[\s\S]*?(?=\n## )/,
  )?.[0];

  assert.ok(agentphoneReference, "missing AgentPhone webhook reference section");
  assert.match(skill, /AgentPhone does not expose an OTLP export/);
  assert.match(skill, /`voiceMode: "hosted"`/);
  assert.match(agentphoneReference, /\/v1\/agents\/<agent-id>\/webhook/);
  assert.match(agentphoneReference, /\/api\/voice\/v1\/webhooks\/agentphone\?org_id=/);
  assert.match(agentphoneReference, /never point that webhook at Agnost/);
  assert.match(readme, /\| AgentPhone \(hosted voice mode\) \| `agent\.call_ended` per-agent webhook/);
});

test("Bolna uses the per-agent execution webhook instead of OTLP", () => {
  const bolnaReference = frameworks.match(
    /## bolna: execution webhook[\s\S]*?(?=\n## )/,
  )?.[0];

  assert.ok(bolnaReference, "missing Bolna webhook reference section");
  assert.match(skill, /Bolna does not expose an OTLP export/);
  assert.match(skill, /#bolna-execution-webhook/);
  assert.match(bolnaReference, /\/v2\/agent\/<agent-id>/);
  assert.match(bolnaReference, /"webhook_url"/);
  assert.match(bolnaReference, /\/api\/voice\/v1\/webhooks\/bolna\?org_id=/);
  assert.match(bolnaReference, /do not replace it/);
  assert.match(readme, /\| Bolna \| Per-agent execution webhook/);
});
