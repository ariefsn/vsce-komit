import type * as vscode from 'vscode';
import { diffFilters } from '../core/config';
import { KomitError } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import { collectContext } from '../git/context';
import { toPathspecs } from '../git/pathspec';
import { runGit } from '../git/run';
import { switchableBranches } from '../git/switch';
import type { Provider } from '../providers/types';

const MAX_DIFF_BYTES = 20_000;
const MAX_LENGTH = 60;

/** Asks for a branch name that follows how the others are named. What is staged counts, or everything when nothing is. */
export async function suggestBranchName(
	api: GitAPI, repo: GitRepository, provider: Provider, token: vscode.CancellationToken,
): Promise<string | undefined> {
	const cwd = repo.rootUri.fsPath;
	const { excludeGlobs, includeGlobs } = diffFilters();
	const read = (from: 'staged' | 'all') => collectContext(api.git.path, repo, {
		excludeGlobs, includeGlobs, maxDiffBytes: MAX_DIFF_BYTES, recentCommitCount: 5, from,
	});
	let changes = await read('staged');
	let added = '';
	if (!changes.stat) {
		changes = await read('all');
		added = await runGit(api.git.path, cwd, ['ls-files', '--others', '--exclude-standard', '--', ...toPathspecs(excludeGlobs)]);
	}
	if (!changes.stat && !added.trim()) {
		throw new KomitError('There are no changes to name a branch after.');
	}

	const { local, remote } = await switchableBranches(api.git.path, cwd);
	const others = [...local, ...remote.map(name => name.slice(name.indexOf('/') + 1))].slice(0, 30);
	const answer = await provider.generate(`Suggest one name for a Git branch that holds the changes below.

- Follow the pattern of the existing branches, such as their prefixes. If they show none, use type/short-description, for example feat/add-login.
- Lowercase words joined by hyphens, at most five words after the prefix.
- Do not make up a ticket number.
- Reply with the name only.

Existing branches:
${others.join('\n') || '(none)'}

Files changed:
${changes.stat || '(only new files)'}
${added.trim() ? `\nNew files:\n${added.trim().split('\n').slice(0, 50).join('\n')}\n` : ''}
Diff:
${changes.diff || '(none)'}
`, token);
	if (token.isCancellationRequested) {
		return undefined;
	}
	const name = cleanBranchName(answer);
	if (!name) {
		throw new KomitError(`${provider.destination} did not return a usable name.`);
	}
	return name;
}

/** Models add quotes, a sentence or a code fence around the name. */
export function cleanBranchName(answer: string): string {
	const line = answer.split('\n').map(l => l.replace(/^(\s*(branch( name)?:|[-*>]))+\s*/i, '').replace(/[`"']/g, '').trim())
		.find(l => l && !l.endsWith(':')) ?? '';
	return line
		.replace(/\s+/g, '-')
		.replace(/[^\w./-]+/g, '')
		.replace(/\.{2,}/g, '.')
		.replace(/\/{2,}/g, '/')
		.replace(/-{2,}/g, '-')
		.slice(0, MAX_LENGTH)
		.replace(/^[-./]+|[-./]+$/g, '')
		.replace(/\.lock$/, '');
}
