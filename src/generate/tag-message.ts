import type * as vscode from 'vscode';
import { KomitError } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import { runGit } from '../git/run';
import type { Provider } from '../providers/types';
import { stripAttribution } from './attribution';
import { normalize } from './normalize';

const MAX_COMMITS = 300;

/** Sums up what changed since the tag before it. */
export async function suggestTagMessage(
	api: GitAPI, repo: GitRepository, provider: Provider, token: vscode.CancellationToken, language: string, commit: string,
): Promise<string | undefined> {
	const git = (...args: string[]) => runGit(api.git.path, repo.rootUri.fsPath, args);
	const previous = (await git('describe', '--tags', '--abbrev=0', `${commit}^`).catch(() => '')).trim();
	const range = previous ? `${previous}..${commit}` : commit;
	const subjects = stripAttribution(await git('log', '--no-merges', `--max-count=${MAX_COMMITS}`, '--format=- %s', range, '--')).trim();
	if (!subjects) {
		throw new KomitError(previous ? `There are no commits since ${previous} to write about.` : 'There are no commits to write about.');
	}
	const answer = await provider.generate(`Write the message of a Git tag that marks a release, from the commits below.

- First line: what this release is about, under 72 characters. No version number and no full stop.
- Then a blank line, then 2-6 bullets starting with "- " on what changed for the people who use it. Leave out internal chores unless there is nothing else.
- Write in ${language}.
- Output only the message. No trailers, no credits, no commentary.

Commits${previous ? ` since ${previous}` : ''}:
${subjects}
`, token);
	if (token.isCancellationRequested) {
		return undefined;
	}
	const message = normalize(answer);
	if (!message) {
		throw new KomitError(`${provider.destination} returned an empty message.`);
	}
	return message;
}
