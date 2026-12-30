import { homedir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { KomitError } from '../../core/errors';
import { exec, findBinary, isExecutable } from '../../core/exec';
import { type Agent, launcher } from './types';

async function run(command: string, args: string[]): Promise<void> {
	const { code, stdout, stderr } = await exec(command, args, { cwd: homedir(), timeoutMs: 30_000 });
	if (code !== 0) {
		const text = (stderr || stdout).trim();
		throw new KomitError(text.split('\n')[0] || `exit code ${code}`, [], text);
	}
}

/** An agent's editor extension ships its own copy of the CLI, which may be the only one installed. */
export async function bundledIn(extensionId: string, candidates: string[]): Promise<string | undefined> {
	const root = vscode.extensions.getExtension(extensionId)?.extensionPath;
	for (const candidate of root ? candidates : []) {
		const path = join(root!, candidate);
		if (await isExecutable(path)) {
			return path;
		}
	}
	return undefined;
}
export const exe = process.platform === 'win32' ? '.exe' : '';

/** An agent whose own CLI edits its configuration. */
export function viaCli(options: {
	id: string;
	label: string;
	program: string;
	bundled?: () => Promise<string | undefined>;
	connected: () => Promise<boolean>;
	add: string[];
	remove: string[];
	after?: () => Promise<void>;
}): Agent {
	const { program, add, remove } = options;
	return {
		id: options.id,
		label: options.label,
		find: async () => await findBinary(program) ?? await options.bundled?.(),
		connected: options.connected,
		describe: (_found, connect) => `runs: ${program} ${(connect ? [...add, launcher(), 'mcp'] : remove).join(' ')}`,
		connect: async found => {
			// Adding a name that exists is an error, and an old entry may point elsewhere.
			if (await options.connected()) {
				await run(found, remove);
			}
			await run(found, [...add, launcher(), 'mcp']);
			await options.after?.();
		},
		disconnect: found => run(found, remove),
	};
}
