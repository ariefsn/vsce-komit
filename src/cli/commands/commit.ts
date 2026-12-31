import { KomitError } from '../../core/errors';
import { writeMessage } from '../../generate/commit';
import { commitStaged, HookFailure } from '../../git/commit';
import { changeableCommit } from '../../git/last-commit';
import { repoName } from '../../git/repositories';
import { changeWithGit, gitError } from '../../git/run';
import { headCommit, stagedPaths, stagedTree } from '../../git/staging';
import { branchName, openProvider } from '../../agent/service/support';
import { offerToStageAll } from '../../ui/generate-commit';
import { pushNow, reportPush } from '../../ui/sync';
import { editText } from '../edit-text';
import { note, result } from '../print';
import { session } from '../session';
import { CancellationError } from '../vscode/events';
import { type Desk, plural, Stopped } from './shared';

export interface CommitChoices {
	hint?: string;
	/** Used as it is, without asking a provider. */
	message?: string;
	all?: boolean;
	amend?: boolean;
	noHooks?: boolean;
	push?: boolean;
}

/** Like `git commit -a`: changed and deleted files, but no new ones. */
export async function stageTracked({ api, repo }: Pick<Desk, 'api' | 'repo'>): Promise<void> {
	try {
		await changeWithGit(api.git.path, repo.rootUri.fsPath, ['add', '-u']);
	} catch (error) {
		throw gitError('git add failed', error);
	}
	await repo.status();
}

async function requireStaged({ api, repo }: Desk): Promise<void> {
	const conflicts = repo.state.mergeChanges.length;
	if (conflicts) {
		throw new KomitError(`${plural(conflicts, 'file')} still ${conflicts === 1 ? 'has' : 'have'} conflicts. Resolve and stage ${conflicts === 1 ? 'it' : 'them'} first.`);
	}
	if (!(await stagedPaths(api.git.path, repo.rootUri.fsPath)).length && !await offerToStageAll(repo)) {
		throw new Stopped('Nothing was staged.');
	}
}

/** Asks for messages one after another, each different from the one before. */
async function writer(desk: Desk, hint?: string): Promise<(rejected?: string) => Promise<string>> {
	const provider = await openProvider(desk.context, desk.repo, 'commit', desk.token);
	return async rejected => {
		note(`Writing a message with ${provider.profile.label}…`);
		const message = await writeMessage(desk.api, desk.repo, provider, desk.token, { hint: hint?.trim(), rejected });
		if (!message) {
			throw new CancellationError();
		}
		return message;
	};
}

/** `komit message` */
export async function messageCommand(desk: Desk, hint?: string): Promise<void> {
	await requireStaged(desk);
	const message = await (await writer(desk, hint))();
	const { api, repo } = desk;
	result(desk.json
		? JSON.stringify({ repository: repoName(repo), branch: await branchName(api, repo.rootUri.fsPath), message }, null, 2)
		: message);
}

/** `komit` and `komit commit` */
export async function commitCommand(desk: Desk, choices: CommitChoices): Promise<void> {
	const { api, repo } = desk;
	const cwd = repo.rootUri.fsPath;
	if (choices.all) {
		await stageTracked(desk);
	}

	let message: string;
	let rewrite: ((rejected?: string) => Promise<string>) | undefined;
	if (choices.amend) {
		const last = await changeableCommit(api.git.path, cwd, 'amend');
		message = choices.message ?? last.message;
	} else {
		await requireStaged(desk);
		if (choices.message === undefined) {
			rewrite = await writer(desk, choices.hint);
		}
		message = choices.message ?? await rewrite!();
	}
	if (!message.trim()) {
		throw new KomitError('The commit message is empty.');
	}

	const verb = choices.amend ? 'Amend' : 'Commit';
	const noHooks = `${verb} (No Hooks)`;
	// A message given with -m was meant to be used, so there is nothing to ask.
	let picked: string | undefined = choices.message === undefined ? undefined : choices.noHooks ? noHooks : verb;
	for (;;) {
		const tree = await stagedTree(api.git.path, cwd);
		if (!picked) {
			const files = plural((await stagedPaths(api.git.path, cwd)).length, 'staged file');
			picked = await session().dialogs.ask({
				text: `${choices.amend ? 'Amend the last commit' : 'Commit'} on ${await branchName(api, cwd)}, ${files}:`,
				detail: message,
				buttons: [...(choices.noHooks ? [] : [verb]), 'Edit', ...(rewrite ? ['Regenerate'] : []), noHooks],
			});
		}
		const choice = picked;
		picked = undefined;

		if (!choice) {
			throw new Stopped(`Nothing was ${choices.amend ? 'changed' : 'committed'}.`);
		}
		if (choice === 'Edit') {
			const edited = await editText(cwd, 'COMMIT_EDITMSG', message).catch((error: Error) => note(error.message));
			if (edited === '') {
				note('The message cannot be empty, so it is as it was.');
			}
			message = edited || message;
		} else if (choice === 'Regenerate') {
			message = await rewrite!(message);
		} else if (await stagedTree(api.git.path, cwd) !== tree) {
			note('What is staged changed in the meantime. Nothing was committed; take another look.');
		} else if (await commit(desk, message, { amend: choices.amend, noHooks: choice === noHooks })) {
			break;
		}
	}

	const commitId = await headCommit(api.git.path, cwd);
	const branch = await branchName(api, cwd);
	if (choices.push) {
		const pushed = await pushNow(api, repo).catch((error: Error) => {
			throw new KomitError(`${choices.amend ? 'Amended' : 'Committed'}, but not pushed. ${error.message}`, [], (error as KomitError).details);
		});
		await reportPush(api, repo, pushed);
	}
	result(desk.json
		? JSON.stringify({ repository: repoName(repo), branch, message, commit: commitId }, null, 2)
		: `${choices.amend ? 'Amended' : 'Committed'} ${commitId.slice(0, 7)} on ${branch}`);
}

/** False when it did not work out, after saying why. The message is still there for another try. */
async function commit(desk: Desk, message: string, options: { amend?: boolean; noHooks?: boolean }): Promise<boolean> {
	try {
		await commitStaged(desk.api, desk.repo, message, options);
		return true;
	} catch (error) {
		if (desk.token.isCancellationRequested) {
			throw new CancellationError();
		}
		if (!(error instanceof KomitError)) {
			throw error;
		}
		note(`\n${error instanceof HookFailure ? 'A hook stopped the commit. ' : ''}${error.details ?? error.message}`);
		return false;
	}
}
