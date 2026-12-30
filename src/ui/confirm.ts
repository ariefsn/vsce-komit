import * as vscode from 'vscode';
import type { PrPlan } from '../forge/types';
import { joinPr } from '../generate/pr';

const SHOW_ALL = 'Show Full Text';

/** Longer text does not fit a native dialog, so the rest is offered in an editor. */
const MAX_SHOWN = 1500;

/**
 * Asks before something permanent happens, showing the exact text. When it is too
 * long to show whole, the user can open all of it and is then asked again.
 */
async function confirmText(question: string, facts: string[], text: string, accept: string): Promise<boolean> {
	const long = text.length > MAX_SHOWN;
	const shown = long ? `${text.slice(0, MAX_SHOWN)}…\n\n[${text.length - MAX_SHOWN} more characters]` : text;

	const choice = await vscode.window.showWarningMessage(
		question,
		{ modal: true, detail: [...facts, '', shown].join('\n') },
		...(long ? [accept, SHOW_ALL] : [accept]),
	);
	if (choice !== SHOW_ALL) {
		return choice === accept;
	}

	// The dialog has to be out of the way for the text to be read.
	const document = await vscode.workspace.openTextDocument({ content: text, language: 'markdown' });
	await vscode.window.showTextDocument(document, { preview: true });
	return await vscode.window.showWarningMessage(`${question} (${facts.join(' · ')})`, accept, 'Cancel') === accept;
}

export function confirmCommit(options: { repo: string; branch: string; files: number; message: string }): Promise<boolean> {
	const { repo, branch, files, message } = options;
	return confirmText(
		'An AI agent wants to commit with Komit.',
		[`Repository: ${repo}`, `Branch: ${branch}`, `Staged: ${files} file${files === 1 ? '' : 's'}`],
		message,
		'Commit',
	);
}

export function confirmSplit(options: { repo: string; branch: string; commits: number; text: string }): Promise<boolean> {
	const { repo, branch, commits, text } = options;
	return confirmText(
		`An AI agent wants to make ${commits} commit${commits === 1 ? '' : 's'} with Komit.`,
		[`Repository: ${repo}`, `Branch: ${branch}`],
		text,
		commits === 1 ? 'Commit' : `Commit All (${commits})`,
	);
}

/** What to ask before a PR is made, so the user knows what leaves the machine. */
export function prQuestion(plan: PrPlan, fromAgent: boolean): { question: string; facts: string[]; accept: string } {
	const { noun, location } = plan.forge;
	const push = plan.unpushed === undefined
		? `The branch will be pushed to ${plan.forge.remote} first`
		: plan.unpushed === 0
			? `The branch will be created on ${plan.forge.remote} first`
			: `${plan.unpushed} commit${plan.unpushed === 1 ? '' : 's'} will be pushed to ${plan.forge.remote} first`;
	return {
		question: `${fromAgent ? 'An AI agent wants to create' : 'Create'} ${plan.draft ? 'a draft' : noun === 'MR' ? 'an' : 'a'} ${noun} on ${location.host}${fromAgent ? '.' : '?'}`,
		facts: [
			`Repository: ${location.path}`,
			`${plan.head} → ${plan.base}`,
			...(plan.needsPush ? [push] : []),
		],
		accept: plan.needsPush ? `Push & Create ${noun}` : `Create ${noun}`,
	};
}

export function confirmPr(plan: PrPlan, fromAgent: boolean): Promise<boolean> {
	const { question, facts, accept } = prQuestion(plan, fromAgent);
	return confirmText(question, facts, joinPr(plan), accept);
}
