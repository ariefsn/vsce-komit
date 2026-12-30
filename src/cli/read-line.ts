import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { printable } from './print';
import { CancellationError } from './vscode/events';

/**
 * One line from the keyboard, without the spaces around it. Undefined when the
 * input ended; Ctrl+C stops everything. A `hidden` one is not shown while typed.
 */
export function readLine(prompt: string, hidden = false): Promise<string | undefined> {
	return new Promise((resolve, reject) => {
		const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
		const reader = createInterface({ input: process.stdin, output: hidden ? nowhere : process.stderr, terminal: true, historySize: 0 });
		if (hidden) {
			process.stderr.write(prompt);
		}
		const finish = () => {
			reader.close();
			if (hidden) {
				process.stderr.write('\n');
			}
		};
		reader.on('SIGINT', () => {
			reject(new CancellationError());
			finish();
			if (!hidden) {
				process.stderr.write('\n');
			}
		});
		reader.on('close', () => resolve(undefined));
		reader.question(hidden ? '' : prompt, answer => {
			resolve(answer.trim());
			finish();
		});
	});
}

/** Everything that was piped in. */
export async function readPiped(): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) {
		chunks.push(Buffer.from(chunk));
	}
	return Buffer.concat(chunks).toString('utf8');
}

/** A numbered list. Also takes what is typed when `free` allows other answers. Undefined when nothing was chosen. */
export async function chooseFrom(question: string, items: { id: string; label: string }[], free = false): Promise<string | undefined> {
	const width = String(items.length).length;
	process.stderr.write(`\n${items.map(({ label }, i) => `  ${String(i + 1).padStart(width)}  ${printable(label)}`).join('\n')}\n`);
	for (;;) {
		const answer = await readLine(`${question} `);
		if (!answer) {
			return undefined;
		}
		const picked = /^\d+$/.test(answer) ? items[Number(answer) - 1]?.id : items.find(item => item.id === answer)?.id;
		if (picked ?? (free && !/^\d+$/.test(answer))) {
			return picked ?? answer;
		}
	}
}
