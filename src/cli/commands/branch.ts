import { undoLastCommit } from '../../ui/commit';
import { pushBranch } from '../../ui/sync';
import { result } from '../print';
import type { Desk } from './shared';

/** `komit undo`. Prints the message, as there is no commit box to put it back in. */
export async function undoCommand({ api, repo, json }: Desk): Promise<void> {
	await undoLastCommit(api, repo);
	const message = repo.inputBox.value;
	result(json ? JSON.stringify({ message }, null, 2) : message);
}

/** `komit push` */
export async function pushCommand({ api, repo }: Desk): Promise<void> {
	await pushBranch(api, repo);
}
