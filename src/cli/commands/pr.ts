import { KomitError } from '../../core/errors';
import { createPr } from '../../forge/create';
import { planPr } from '../../forge/plan';
import { joinPr, type PrText, splitPr, writePrDescription } from '../../generate/pr';
import { repoName } from '../../git/repositories';
import { chooseBase } from '../../agent/service/pr';
import { branchName, openProvider } from '../../agent/service/support';
import { prQuestion } from '../../ui/confirm';
import { editText } from '../edit-text';
import { note, result } from '../print';
import { session } from '../session';
import { CancellationError } from '../vscode/events';
import { type Desk, Stopped } from './shared';

export interface PrChoices {
	base?: string;
	title?: string;
	body?: string;
	draft?: boolean;
}

/** Writes descriptions against one base, and says which: a wrong one describes somebody else's work. */
async function writer(desk: Desk, base: string): Promise<() => Promise<PrText>> {
	const { context, api, repo, token } = desk;
	const provider = await openProvider(context, repo, 'pr', token);
	return async () => {
		note(`Describing this branch against ${base} with ${provider.profile.label}…`);
		const text = await writePrDescription(context, api, repo, base, provider, token);
		if (!text) {
			throw new CancellationError();
		}
		return splitPr(text);
	};
}

/** `komit pr` */
export async function prCommand(desk: Desk, choices: PrChoices): Promise<void> {
	const { context, api, repo } = desk;
	const base = await chooseBase(context, api, repo, choices.base);
	const text = await (await writer(desk, base))();
	result(desk.json
		? JSON.stringify({ repository: repoName(repo), branch: await branchName(api, repo.rootUri.fsPath), base, ...text }, null, 2)
		: joinPr(text));
}

/** `komit pr create` */
export async function createPrCommand(desk: Desk, choices: PrChoices): Promise<void> {
	const { context, api, repo } = desk;
	const base = await chooseBase(context, api, repo, choices.base);
	// Finds out first whether it can be created at all, before a provider is asked for the text.
	const plan = await planPr(api, repo, { title: choices.title?.trim() || '-', body: '', base, draft: choices.draft === true });
	const { noun } = plan.forge;
	if (plan.existing) {
		note(`This branch already has an open ${noun}, so no new one was created.`);
		result(desk.json ? JSON.stringify({ url: plan.existing }, null, 2) : plan.existing);
		return;
	}

	let write: (() => Promise<PrText>) | undefined;
	let text: PrText;
	if (choices.title?.trim() && choices.body !== undefined) {
		text = { title: choices.title.trim(), body: choices.body };
	} else {
		write = await writer(desk, base);
		text = await write();
		text = { title: choices.title?.trim() || text.title, body: choices.body ?? text.body };
	}

	const { question, facts, accept } = prQuestion(plan, false);
	for (;;) {
		const picked = await session().dialogs.ask({
			text: question,
			detail: [...facts, '', joinPr(text)].join('\n'),
			buttons: [accept, 'Edit', ...(write ? ['Regenerate'] : [])],
		});
		if (!picked) {
			throw new Stopped('Nothing was pushed or created.');
		}
		if (picked === 'Edit') {
			const edited = await editText(repo.rootUri.fsPath, 'PR.md', joinPr(text)).catch((error: Error) => note(error.message));
			if (edited === '') {
				note('The title cannot be empty, so the text is as it was.');
			}
			text = edited ? splitPr(edited) : text;
		} else if (picked === 'Regenerate') {
			text = await write!();
		} else if (!text.title) {
			note('The title is empty. Edit the text first.');
		} else {
			break;
		}
	}
	if (desk.token.isCancellationRequested) {
		throw new CancellationError();
	}
	note(plan.needsPush ? `Pushing ${plan.head} and creating the ${noun}…` : `Creating the ${noun}…`);
	const url = await createPr(api, repo, { ...plan, ...text }).catch((error: Error) => {
		// The text took a while to get right. It must not be lost with the attempt.
		note(`\n${joinPr(text)}\n`);
		throw error instanceof KomitError ? error : new KomitError(error.message);
	});
	result(desk.json ? JSON.stringify({ url, ...text, base: plan.base, branch: plan.head }, null, 2) : url);
}
