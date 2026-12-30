import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { KomitError } from '../core/errors';
import { note, printable } from './print';
import { readLine } from './read-line';
import type { Dialogs, Question } from './session';

/** Thrown where a question comes up and nobody can answer it. */
export class NoOneToAsk extends KomitError { }

/** For a script or an agent without an editor: nothing that needs a yes can happen. */
export const nobody: Dialogs = {
	async ask({ text }) {
		throw new NoOneToAsk(`This needs the user's answer, and there is no terminal or editor to ask in: "${text}" Nothing was done. Ask the user to run "komit" in a terminal, or to open the repository in an editor with Komit.`);
	},
	show: () => { /* nobody is looking */ },
};

/** A letter for each button: the first one of a word in it that is still free, or else any. */
export function hotkeys(buttons: string[]): Map<string, string> {
	const keys = new Map<string, string>();
	for (const button of buttons) {
		const letters = button.toLowerCase().replace(/[^a-z ]/g, '');
		const initials = letters.split(' ').map(word => word[0] ?? '').join('');
		// "Commit All (No Hooks)" is told apart by what is in the brackets.
		const special = /\((\w)/.exec(button)?.[1].toLowerCase() ?? '';
		const key = [...special, ...initials, ...letters.replace(/ /g, '')].find(letter => letter !== 'q' && !keys.has(letter));
		keys.set(key ?? String(keys.size + 1), button);
	}
	return keys;
}

export const terminal: Dialogs = {
	async ask({ text, detail, buttons }: Question) {
		note(`\n${text}`);
		if (detail) {
			note(`\n${detail}\n`);
		}
		const choices = buttons.filter(button => button !== 'Cancel');
		if (choices.length === 1) {
			const answer = await readLine(printable(`${choices[0]}? [y/N] `));
			return /^y(es)?$/i.test(answer ?? '') ? choices[0] : undefined;
		}

		const keys = hotkeys(choices);
		note([...keys].map(([key, button]) => `  ${key}  ${button}`).join('\n') + '\n  q  Cancel');
		for (;;) {
			const answer = (await readLine(`Choose [${[...keys.keys(), 'q'].join('/')}] `))?.toLowerCase();
			if (answer === undefined || answer === 'q' || answer === 'cancel') {
				return undefined;
			}
			const picked = keys.get(answer) ?? choices.find(button => button.toLowerCase() === answer);
			if (picked) {
				return picked;
			}
		}
	},
	show: text => note(`\n${text}\n`),
};

/** Longer than anybody takes to read a message, yet not forever. */
const ANSWER_MS = 60 * 60_000;

/** Asks through the agent, which shows the question to the user itself. */
export function throughAgent(server: Server): Dialogs {
	let shown = '';
	return {
		async ask(question) {
			if (!server.getClientCapabilities()?.elicitation?.form) {
				return nobody.ask(question);
			}
			const { text, detail } = question;
			const message = printable([text, shown, detail].filter(Boolean).join('\n\n'));
			shown = '';
			const choices = question.buttons.filter(button => button !== 'Cancel');
			const answer = await server.elicitInput({
				message,
				requestedSchema: {
					type: 'object',
					properties: { answer: { type: 'string', title: 'Your answer', enum: [...choices, 'Cancel'] } },
					required: ['answer'],
				},
			}, { timeout: ANSWER_MS });
			const picked = answer.action === 'accept' ? answer.content?.answer : undefined;
			return choices.find(button => button === picked);
		},
		show(text) {
			shown = text;
		},
	};
}
