import type * as vscode from 'vscode';
import { KomitError } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import type { Provider } from '../providers/types';
import { describeUncommitted } from './uncommitted';

const MAX_LENGTH = 72;

/** Asks for a few words to recognize a stash by. */
export async function suggestStashName(
	api: GitAPI, repo: GitRepository, provider: Provider, token: vscode.CancellationToken,
): Promise<string | undefined> {
	const answer = await provider.generate(`Name the unfinished work below in three to eight words, so its author recognizes it in a list of Git stashes.

- Say what the work is about, not that it is unfinished.
- Plain words. No quotes, no full stop, no prefix such as "feat:".
- Reply with the name only.

${await describeUncommitted(api, repo, false)}`, token);
	if (token.isCancellationRequested) {
		return undefined;
	}
	const name = cleanStashName(answer);
	if (!name) {
		throw new KomitError(`${provider.destination} did not return a usable name.`);
	}
	return name;
}

export function cleanStashName(answer: string): string {
	const line = answer.split('\n').map(l => l.replace(/^\s*(?:[-*>]\s+|name:\s*)/i, '').replace(/[`"]/g, '').trim())
		.find(l => l && !l.endsWith(':')) ?? '';
	return line.slice(0, MAX_LENGTH).replace(/[\s.]+$/, '');
}
