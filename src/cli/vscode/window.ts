import { note } from '../print';
import { session } from '../session';
import { CancellationTokenSource } from './events';

/** Buttons that lead somewhere in the editor. Here the details are printed right away instead. */
const EDITOR_ONLY = new Set(['Show Details', 'Show Git Output', 'Manage Workspace Trust', 'Select Provider', 'Select Model', 'Raise Max Tokens', 'Create PR', 'Create MR']);

let lastError = '';
let open: Promise<unknown> = Promise.resolve();

/** Settles once nothing is being asked. Not every question is waited for by the code that asks it. */
export const dialogsClosed = () => open.catch(() => undefined);

async function message(text: string, rest: unknown[]): Promise<string | undefined> {
	const options = typeof rest[0] === 'object' ? rest[0] as { detail?: string; modal?: boolean } : undefined;
	const buttons = rest.filter((item): item is string => typeof item === 'string' && !EDITOR_ONLY.has(item));
	if (buttons.length) {
		const asked = session().dialogs.ask({ text, detail: options?.detail, buttons });
		open = asked;
		const picked = await asked;
		if (options?.modal && !picked) {
			session().declined = true;
		}
		return picked;
	}
	if (!lastError || !text.includes(lastError)) {
		note(text);
	}
	return undefined;
}

export const window = {
	showInformationMessage: (text: string, ...rest: unknown[]) => message(text, rest),
	showWarningMessage: (text: string, ...rest: unknown[]) => message(text, rest),
	async showErrorMessage(text: string, ...rest: unknown[]) {
		process.exitCode = 1;
		const picked = await message(text, rest);
		if (picked) {
			// The user chose another way, which reports for itself when it fails too.
			process.exitCode = 0;
		}
		return picked;
	},
	setStatusBarMessage: (text: string) => note(text),
	async showTextDocument(document: { text: string }) {
		session().dialogs.show(document.text);
	},
	withProgress<T>(options: { title?: string }, work: (progress: object, token: object) => Promise<T>): Promise<T> {
		if (options.title) {
			note(options.title);
		}
		return work({ report: () => { /* one line is enough */ } }, new CancellationTokenSource().token);
	},
	createOutputChannel: () => ({
		info(text: string) {
			if (process.env.KOMIT_DEBUG) {
				note(text);
			}
		},
		warn: (text: string) => note(text),
		error(text: string) {
			lastError = text.split('\n')[0];
			note(text);
		},
		show: () => { /* already printed */ },
		dispose: () => { /* nothing to close */ },
	}),
	activeTextEditor: undefined,
	state: { focused: true },
};
