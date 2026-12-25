import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** @typedef {{ workflow: string, event_name: string, ref: string, run_id: string }} GithubContext */

const CI_WORKFLOW = join(resolve(import.meta.dir, '..'), '.github/workflows/ci.yml');

/**
 * @param {unknown} template
 * @param {GithubContext} github
 */
function evaluate(template, github) {
  const parts = String(template).split(/\$\{\{(.*?)\}\}/);
  if (parts.length === 3 && parts[0] === '' && parts[2] === '') return Function('github', `return ${parts[1]}`)(github);
  return parts.map((part, index) => (index % 2 === 0 ? part : Function('github', `return ${part}`)(github))).join('');
}

/** @typedef {{ run?: string, uses?: string, with?: Record<string, string> }} Step */
/** @typedef {{ concurrency: Record<string, unknown>, jobs: Record<string, { steps: Step[] }> }} Workflow */

const workflow = /** @type {Workflow} */ (Bun.YAML.parse(readFileSync(CI_WORKFLOW, 'utf8')));

/** @param {GithubContext} github */
function concurrencyOf(github) {
  const { concurrency } = workflow;
  return {
    group: evaluate(concurrency.group, github),
    cancels: String(evaluate(concurrency['cancel-in-progress'], github)) === 'true',
  };
}

describe('CI concurrency', () => {
  const push = { workflow: 'CI', event_name: 'push', ref: 'refs/heads/main', run_id: '1' };
  const pullRequest = { workflow: 'CI', event_name: 'pull_request', ref: 'refs/pull/7/merge', run_id: '1' };

  it('gives every push to main its own group, so neither a running nor a queued run is cancelled', () => {
    const first = concurrencyOf(push);
    expect(first.cancels).toBe(false);
    expect(concurrencyOf({ ...push, run_id: '2' }).group).not.toBe(first.group);
  });

  it('cancels a superseded run of the same pull request only', () => {
    const first = concurrencyOf(pullRequest);
    expect(first.cancels).toBe(true);
    expect(concurrencyOf({ ...pullRequest, run_id: '2' }).group).toBe(first.group);
    expect(concurrencyOf({ ...pullRequest, ref: 'refs/pull/8/merge' }).group).not.toBe(first.group);
    expect(concurrencyOf(push).group).not.toBe(first.group);
  });
});

describe('CI steps', () => {
  const { steps } = workflow.jobs.checks;
  const commands = steps.flatMap(({ run }) => (run ? [run] : []));

  it('restores the npm download cache', () => {
    const setupNode = steps.find(({ uses }) => uses?.startsWith('actions/setup-node@'));
    expect(setupNode?.with?.cache).toBe('npm');
  });

  it('builds the package once, in the pack check, before the steps that read dist', () => {
    expect(commands).toEqual([
      'npm ci --ignore-scripts',
      'npm run check:pack',
      'npm run typecheck',
      'npm test',
      'npm run check:release',
    ]);
  });
});
