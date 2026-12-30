import { spawn } from 'node:child_process';
import { KomitError, SHOW_GIT_OUTPUT } from '../core/errors';
import { exec, type ExecResult } from '../core/exec';

export function runGit(gitPath: string, cwd: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn(gitPath, args, { cwd });
		let stdout = '';
		let stderr = '';

		child.stdout.on('data', chunk => { stdout += chunk; });
		child.stderr.on('data', chunk => { stderr += chunk; });
		child.on('error', err => reject(new KomitError(`Could not run git: ${err.message}`)));
		child.on('close', code => {
			if (code === 0) {
				resolve(stdout);
			} else {
				reject(new KomitError(`git ${args[0]} failed: ${stderr.trim() || `exit code ${code}`}`));
			}
		});
	});
}

/** Long enough for the hooks, signing prompts and network of a slow repository. */
const TIMEOUT_MS = 15 * 60_000;

/** What git said and how it ended, thrown whole so the caller can tell the reasons apart. */
export type GitFailure = Pick<ExecResult, 'stdout' | 'stderr'>;

/**
 * For commands that change something. Throws a GitFailure. The messages are in
 * English whatever the user's language, because they are read to find the reason.
 */
export async function changeWithGit(gitPath: string, cwd: string, args: string[], input?: string, env: NodeJS.ProcessEnv = {}): Promise<string> {
	const result = await exec(gitPath, args, {
		cwd, input, timeoutMs: TIMEOUT_MS,
		// The command line sets the prompt to 1 when somebody is there to answer it.
		env: { LC_ALL: 'en_US.UTF-8', LANGUAGE: 'en', GIT_TERMINAL_PROMPT: process.env.GIT_TERMINAL_PROMPT ?? '0', GIT_EDITOR: 'true', ...env },
	});
	if (result.code !== 0) {
		throw Object.assign(new Error(result.stderr.trim() || result.stdout.trim() || `git ended with ${result.code}`), result);
	}
	return result.stdout;
}

/** Everything git said, for finding out what went wrong. */
export function gitOutput(error: unknown): string {
	const { stdout = '', stderr = '' } = (error ?? {}) as Partial<GitFailure>;
	return `${stderr}\n${stdout}`;
}

/** The Git extension reports "Failed to execute git" and keeps the reason in stderr. */
export function gitError(prefix: string, error: unknown): KomitError {
	const { stderr, stdout, message } = (error ?? {}) as { stderr?: string; stdout?: string; message?: string };
	const text = stderr?.trim() || stdout?.trim() || message?.trim() || String(error);
	const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
	// Only what the editor ran is in its Git output. The rest is in the details.
	const inOutput = (error as { gitCommand?: string } | undefined)?.gitCommand !== undefined;
	return new KomitError(`${prefix}: ${lines[0] ?? 'unknown error'}`, inOutput ? [SHOW_GIT_OUTPUT] : [], lines.length > 1 ? text : undefined);
}
