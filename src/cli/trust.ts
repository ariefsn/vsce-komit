import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { contains, realPath } from '../core/paths';
import { NoOneToAsk } from './dialogs';
import { noteOnce } from './print';
import { session } from './session';
import { FileState } from './state';

const KEY = 'instructions';
const [USE, IGNORE] = ['Use Them', 'Ignore Them'];
const MAX_SHOWN = 3000;

interface Decision {
	hash: string;
	use: boolean;
}

/**
 * Reads an instruction file of the repository, such as .komit.md. It becomes part
 * of the prompt, so the user is asked about it first, and again when it changes.
 * Throws when it may not be used, which callers treat as a file that is not there.
 */
export async function readTrusted(path: string): Promise<Uint8Array> {
	const { home, root, dialogs } = session();
	const bytes = await readFile(path);
	const text = bytes.toString('utf8').trim();
	if (!text) {
		return bytes;
	}
	const name = root ? relative(root, path) : path;
	if (root && !contains(realPath(root), realPath(path))) {
		noteOnce(`Ignored ${name}: it is a link to a file outside the repository.`);
		throw new Error('Outside the repository');
	}

	const state = new FileState(home);
	const hash = createHash('sha256').update(bytes).digest('hex');
	const key = realPath(path);
	const known = state.get<Record<string, Decision>>(KEY)?.[key];
	let use = known?.hash === hash ? known.use : undefined;
	if (use === undefined) {
		const rest = text.length - MAX_SHOWN;
		let picked: string | undefined;
		try {
			picked = await dialogs.ask({
				text: `${known ? `${name} has changed` : `This repository has its own instructions for Komit, in ${name}`}. They become part of the prompt. Use them?`,
				detail: rest > 0 ? `${text.slice(0, MAX_SHOWN)}…\n\n[${rest} more characters in ${path}]` : text,
				buttons: [USE, IGNORE],
			});
		} catch (error) {
			if (!(error instanceof NoOneToAsk)) {
				throw error;
			}
		}
		if (picked) {
			use = picked === USE;
			await state.update(KEY, (old: object | undefined) => ({ ...old, [key]: { hash, use } }));
		} else {
			noteOnce(`Went on without ${name}, because you have not approved it yet. Run "komit" in a terminal to do that.`);
		}
	}
	if (!use) {
		throw new Error('Not approved');
	}
	return bytes;
}
