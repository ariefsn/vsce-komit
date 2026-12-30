import { diffFilters } from '../core/config';
import { KomitError } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import { collectContext } from '../git/context';
import { toPathspecs } from '../git/pathspec';
import { runGit } from '../git/run';

const MAX_DIFF_BYTES = 20_000;
const MAX_NEW_FILES = 50;

/** What is not committed yet, written out for a prompt. With `preferStaged`, only what is staged when anything is. */
export async function describeUncommitted(api: GitAPI, repo: GitRepository, preferStaged: boolean): Promise<string> {
	const { excludeGlobs, includeGlobs } = diffFilters();
	const read = (from: 'staged' | 'all') => collectContext(api.git.path, repo, {
		excludeGlobs, includeGlobs, maxDiffBytes: MAX_DIFF_BYTES, recentCommitCount: 0, from,
	});
	const staged = preferStaged ? await read('staged') : undefined;
	const changes = staged?.stat ? staged : await read('all');
	const added = staged?.stat ? [] : (await runGit(api.git.path, repo.rootUri.fsPath,
		['ls-files', '--others', '--exclude-standard', '--', ...toPathspecs(excludeGlobs)])).split('\n').filter(Boolean);
	if (!changes.stat && !added.length) {
		throw new KomitError('There are no changes to find a name for.');
	}
	return `Files changed:
${changes.stat || '(only new files)'}
${added.length ? `\nNew files:\n${added.slice(0, MAX_NEW_FILES).join('\n')}\n` : ''}
Diff:
${changes.diff || '(none)'}
`;
}
