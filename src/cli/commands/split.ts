import { branchName } from '../../agent/service/support';
import type { SplitPlan } from '../../generate/split';
import { HookFailure } from '../../git/commit';
import { repoName } from '../../git/repositories';
import { commitSplit, describeSplit, type MadeCommit, proposeSplit, SplitStopped } from '../../ui/split';
import { editText } from '../edit-text';
import { note, result } from '../print';
import { session } from '../session';
import { readPlan, writePlan } from '../split-text';
import { CancellationError } from '../vscode/events';
import { type Desk, plural, Stopped } from './shared';

export const describeMade = (made: MadeCommit[]) =>
	made.map(({ commit, message }) => `Committed ${commit.slice(0, 7)} ${message.split('\n')[0]}`).join('\n');

async function propose(desk: Desk, hint?: string): Promise<SplitPlan> {
	note('Dividing the changes…');
	const plan = await proposeSplit(desk.context, desk.api, desk.repo, desk.token, hint);
	if (!plan) {
		throw desk.token.isCancellationRequested ? new CancellationError() : new Stopped('Nothing was sent or committed.');
	}
	return plan;
}

/** Opens it again for as long as there is something wrong in it. */
async function edit(cwd: string, plan: SplitPlan): Promise<SplitPlan> {
	let text = writePlan(plan);
	for (;;) {
		const edited = await editText(cwd, 'KOMIT_SPLIT', text);
		if (!edited || edited === text.trim()) {
			return plan;
		}
		try {
			return readPlan(edited, plan);
		} catch (error) {
			const again = 'Edit Again';
			if (await session().dialogs.ask({ text: 'The text cannot be used like this.', detail: (error as Error).message, buttons: [again] }) !== again) {
				note('The commits are as they were.');
				return plan;
			}
			text = edited;
		}
	}
}

/** `komit split` */
export async function splitCommand(desk: Desk, hint?: string): Promise<void> {
	const { api, repo, json } = desk;
	const cwd = repo.rootUri.fsPath;
	const about = { repository: repoName(repo), branch: await branchName(api, cwd) };
	let plan = await propose(desk, hint);
	if (json) {
		result(JSON.stringify({ ...about, commits: plan.commits.map(({ message, files }) => ({ message, files })), leftOut: plan.left }, null, 2));
		return;
	}

	const [all, change, again, noHooks] = ['Commit All', 'Edit', 'Split Again', 'Commit All (No Hooks)'];
	const print = (made: MadeCommit[]) => made.length && result(describeMade(made));
	for (let done = 0; ;) {
		const picked = await session().dialogs.ask({
			text: `${plural(plan.commits.length, 'commit')}${done ? ' left' : ''} for ${about.branch}:`,
			detail: describeSplit(plan), buttons: [all, change, again, noHooks],
		});
		if (picked === change) {
			plan = await edit(cwd, plan).catch((error: Error) => {
				note(error.message);
				return plan;
			});
		} else if (picked === again) {
			plan = await propose(desk, hint);
		} else if (!picked) {
			throw new Stopped(done ? 'The other changes are as they were.' : 'Nothing was committed.');
		} else {
			try {
				print(await commitSplit(api, repo, plan, plan.commits, { noHooks: picked === noHooks }));
				if (plan.left.length) {
					note(`${plural(plan.left.length, 'file')} left uncommitted.`);
				}
				return;
			} catch (error) {
				if (!(error instanceof SplitStopped)) {
					throw error;
				}
				print(error.made);
				done += error.made.length;
				if (desk.token.isCancellationRequested) {
					throw new CancellationError();
				}
				if (!(error.reason instanceof HookFailure) || !plan.commits.length) {
					throw error;
				}
				note(`\n${error.message}${error.details ? `\n${error.details}` : ''}`);
			}
		}
	}
}
