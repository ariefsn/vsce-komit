import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runGit } from './run';

/** The hooks that can stop a commit. */
const COMMIT_HOOKS = ['pre-commit', 'prepare-commit-msg', 'commit-msg'];

async function hasCommitHook(gitPath: string, cwd: string): Promise<boolean> {
	const folder = (await runGit(gitPath, cwd, ['rev-parse', '--git-path', 'hooks']).catch(() => '')).trim();
	const files = folder ? await readdir(resolve(cwd, folder)).catch(() => []) : [];
	return COMMIT_HOOKS.some(hook => files.includes(hook));
}

/**
 * Whether a hook is what stopped the commit. When a hook says no, git exits with
 * 1 and adds nothing of its own. For its own problems it says "fatal", and that
 * includes a hook that cannot even start.
 */
export async function stoppedByHook(gitPath: string, cwd: string, stderr: string): Promise<boolean> {
	return (!/^fatal: /m.test(stderr) || /cannot (exec|run|spawn) /.test(stderr)) && await hasCommitHook(gitPath, cwd);
}

/** Runs `work` with git options that make it find no hooks at all, whatever tool installed them. */
export async function withoutHooks<T>(work: (options: string[]) => Promise<T>): Promise<T> {
	const empty = await mkdtemp(join(tmpdir(), 'komit-no-hooks-'));
	try {
		return await work(['-c', `core.hooksPath=${empty}`]);
	} finally {
		await rm(empty, { recursive: true, force: true });
	}
}
