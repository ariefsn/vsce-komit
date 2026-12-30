import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runGit } from './run';

export type Operation = 'merge' | 'rebase' | 'cherry-pick' | 'revert';

/** What git leaves behind while it waits for the user. A rebase also has a CHERRY_PICK_HEAD, so it goes first. */
const MARKERS: [string, Operation][] = [
	['rebase-merge', 'rebase'],
	['rebase-apply', 'rebase'],
	['MERGE_HEAD', 'merge'],
	['CHERRY_PICK_HEAD', 'cherry-pick'],
	['REVERT_HEAD', 'revert'],
];

/** The operation this repository is in the middle of, if any. */
export async function currentOperation(gitPath: string, cwd: string): Promise<Operation | undefined> {
	const out = await runGit(gitPath, cwd, ['rev-parse', ...MARKERS.flatMap(([name]) => ['--git-path', name])]);
	const paths = out.trimEnd().split('\n');
	for (const [index, [, operation]] of MARKERS.entries()) {
		if (await access(resolve(cwd, paths[index])).then(() => true, () => false)) {
			return operation;
		}
	}
	return undefined;
}
