/**
 * Text from a model, a hook or a repository can hold codes that move the cursor
 * or hide what was printed before. Nothing of that kind may reach the terminal.
 */
export function printable(text: string): string {
	return text.replace(/\r\n/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '\ufffd');
}

/** Results go to stdout, so they can be piped. */
export function result(text: string): void {
	process.stdout.write(`${process.stdout.isTTY ? printable(text) : text}\n`);
}

/** Everything else goes to stderr. */
export function note(text: string): void {
	process.stderr.write(`${printable(text)}\n`);
}

const said = new Set<string>();

/** For something that would otherwise be repeated at every step. */
export function noteOnce(text: string): void {
	if (!said.has(text)) {
		said.add(text);
		note(text);
	}
}
