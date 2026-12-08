import { spawn } from 'node:child_process';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unit = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
const check = (condition, message) => { if (!condition) throw new Error(message); };
let dir;
let runId = '';
let verdict = 'error';
let score = '';
let threshold;
let reason;
try {
  const raw = (process.env.AGNOST_PASS_THRESHOLD ?? '').trim();
  threshold = raw === '' ? undefined : Number(raw);
  check(threshold === undefined || unit(threshold), 'pass-threshold must be a number from 0 to 1 (for example, 0.8).');
  check(UUID.test(process.env.AGNOST_EXPERIMENT_ID ?? ''), 'experiment-id must be an experiment UUID.');
  check(process.env.AGNOST_API_KEY?.trim(), 'Set api-key from the AGNOST_API_KEY GitHub secret.');
  check(process.env.AGNOST_COMMAND?.trim(), 'command must run your agnost-evals experiment script.');
  dir = await mkdtemp(join(tmpdir(), 'agnost-eval-'));
  const path = join(dir, 'result.json');
  // Inputs are passed as environment values, never interpolated into generated shell code.
  const child = spawn('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', process.env.AGNOST_COMMAND], {
    cwd: process.env.AGNOST_WORKING_DIRECTORY || process.cwd(), stdio: 'inherit',
    env: { ...process.env, AGNOST_EVAL_RESULT_PATH: path },
  });
  const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
  let result;
  try { result = JSON.parse(await readFile(path, 'utf8')); }
  catch { throw new Error('No valid SDK result. Use agnost-evals >=0.1.1, run exactly one experiment, and wait for scoring.'); }
  check(result.version === 1 && result.experiment_id === process.env.AGNOST_EXPERIMENT_ID && UUID.test(result.run_id), 'SDK result does not match this experiment.');
  runId = result.run_id;
  check(Number.isInteger(result.row_count) && result.row_count > 0 && result.row_errors === 0, 'The run has no rows or an agent row failed.');
  check(Number.isInteger(result.exit_code), 'Invalid SDK exit code.');
  const scores = result.scores;
  check(scores && ['completed', 'failed'].includes(scores.status), 'Scoring did not finish. Do not use --no-wait in CI.');
  check([null, 'passed', 'failed', 'inconclusive', 'pending'].includes(scores.verdict), 'Invalid run verdict.');
  check(scores.pass_threshold === null || unit(scores.pass_threshold), 'Invalid experiment threshold.');
  const range = scores.overall_score;
  if (range !== null) {
    check(range && unit(range.low) && unit(range.high) && range.low <= range.high, 'Invalid overall score.');
    score = String(range.low);
  }
  if (scores.verdict === 'failed' || scores.verdict === 'inconclusive') verdict = scores.verdict;
  check(code === 0 && result.exit_code === 0, `Experiment command or SDK failed (command ${code}, SDK ${result.exit_code}).`);
  check(scores.verdict !== 'failed' && scores.verdict !== 'inconclusive' && scores.verdict !== 'pending', `Experiment verdict is ${scores.verdict}.`);
  if (threshold !== undefined) {
    check(range, 'No overall score is available for pass-threshold.');
    verdict = range.low >= threshold - 1e-9 ? 'passed' : range.high < threshold - 1e-9 ? 'failed' : 'inconclusive';
    check(verdict === 'passed', `Overall score ${range.low}–${range.high} does not establish a pass at ${threshold}.`);
  } else {
    threshold = scores.pass_threshold ?? undefined;
    check(scores.verdict === 'passed', 'Set pass-threshold in the action or configure a pass threshold/evaluator minimum in Agnost.');
    verdict = 'passed';
  }
} catch (error) {
  reason = error.message;
  if (verdict === 'passed') verdict = 'error';
  // Prevent error text from becoming a second workflow command.
  console.error(`::error::${reason.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`);
  process.exitCode = 1;
} finally {
  try {
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `run-id=${runId}\nverdict=${verdict}\nscore=${score}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      // Only validated IDs/numbers and fixed labels enter the job summary.
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `### Agnost offline eval\n\n| Result | Value |\n| --- | --- |\n| Verdict | ${verdict} |\n| Run | ${runId || 'Not started'} |\n| Overall score (lower bound) | ${score === '' ? 'Unavailable' : `${Number(score) * 100}%`} |\n| Pass threshold | ${threshold === undefined || !unit(threshold) ? 'Experiment policy' : `${threshold * 100}%`} |\n\n${reason ? 'Check the error annotation and runner logs for details.\n' : ''}`);
    }
  } finally { if (dir) await rm(dir, { recursive: true, force: true }); }
}
