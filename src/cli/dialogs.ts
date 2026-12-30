import { createInterface } from 'node:readline';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { KomitError } from '../core/errors';
import { note, printable } from './print';
import type { Dialogs, Question } from './session';
import { CancellationError } from './vscode/events';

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
		const key = [...initials, ...letters.replace(/ /g, '')].find(letter => letter !== 'q' && !keys.has(letter));
		keys.set(key ?? String(keys.size + 1), button);
	}
	return keys;
}

/** One line from the keyboard. Undefined when the input ended; Ctrl+C stops everything. */
function readAnswer(prompt: string): Promise<string | undefined> {
	return new Promise((resolve, reject) => {
		const reader = createInterface({ input: process.stdin, output: process.stderr });
		reader.on('SIGINT', () => {
			reject(new CancellationError());
			reader.close();
			process.stderr.write('\n');
		});
		reader.on('close', () => resolve(undefined));
		reader.question(prompt, answer => {
			resolve(answer.trim());
			reader.close();
		});
	});
}

export const terminal: Dialogs = {
	async ask({ text, detail, buttons }: Question) {
		note(`\n${text}`);
		if (detail) {
			note(`\n${detail}\n`);
		}
		const choices = buttons.filter(button => button !== 'Cancel');
		if (choices.length === 1) {
			const answer = await readAnswer(printable(`${choices[0]}? [y/N] `));
			return /^y(es)?$/i.test(answer ?? '') ? choices[0] : undefined;
		}

		const keys = hotkeys(choices);
		note([...keys].map(([key, button]) => `  ${key}  ${button}`).join('\n') + '\n  q  Cancel');
		for (;;) {
			const answer = (await readAnswer(`Choose [${[...keys.keys(), 'q'].join('/')}] `))?.toLowerCase();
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
