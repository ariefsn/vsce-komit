import { KomitError } from '../core/errors';
import { exec } from '../core/exec';
import type { GitAPI, GitRepository } from '../git/api';
import { gitError } from '../git/commit';
import { runGit } from '../git/run';
import { CLI, cliError, QUIET, repoArg } from './cli';
import type { PrPlan } from './types';

/** The body goes in over stdin or as a single argument, never through a shell. */
export function createArgs(plan: Pick<PrPlan, 'forge' | 'title' | 'body' | 'base' | 'head' | 'draft'>): { args: string[]; input?: string } {
	const { forge, title, body, base, head, draft } = plan;
	if (forge.kind === 'github') {
		return {
			args: [
				'pr', 'create', '--repo', repoArg(forge), `--head=${head}`, `--base=${base}`,
				`--title=${title}`, '--body-file=-', ...(draft ? ['--draft'] : []),
			],
			input: body,
		};
	}
	return {
		args: [
			'mr', 'create', '--repo', repoArg(forge), `--source-branch=${head}`, `--target-branch=${base}`,
			`--title=${title}`, `--description=${body || ' '}`, ...(draft ? ['--draft'] : []), '--yes',
		],
	};
}

/** Pushes when needed, then opens the PR. Call only after the user has agreed to the plan. */
export async function createPr(api: GitAPI, repo: GitRepository, plan: PrPlan): Promise<string> {
	const cwd = repo.rootUri.fsPath;
	const now = (await runGit(api.git.path, cwd, ['rev-parse', 'HEAD'])).trim();
	const branch = (await runGit(api.git.path, cwd, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')).trim();
	if (now !== plan.headCommit || branch !== plan.head) {
		throw new KomitError('The branch changed while the confirmation was open. Nothing was pushed or created; try again.');
	}

	if (plan.needsPush) {
		try {
			await repo.push(plan.forge.remote, plan.head, true);
		} catch (error) {
			throw gitError(`Could not push ${plan.head}, so no ${plan.forge.noun} was created`, error);
		}
	}

	const { args, input } = createArgs(plan);
	const { code, stdout, stderr } = await exec(plan.forge.cli, args, { cwd, input, env: QUIET });
	const url = /https?:\/\/\S+\/(?:pull|merge_requests)\/\d+/.exec(stdout)?.[0]
		?? /https?:\/\/\S+\/(?:pull|merge_requests)\/\d+/.exec(stderr)?.[0];
	if (code !== 0) {
		throw cliError(plan.forge, stderr || stdout);
	}
	if (!url) {
		throw new KomitError(`${CLI[plan.forge.kind]} finished without returning a link.`, [], `${stdout}\n${stderr}`.trim());
	}
	return url;
}
