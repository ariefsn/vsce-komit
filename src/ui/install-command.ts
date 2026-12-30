import { lstatSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs';
import { access, constants } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { launcherPath } from '../agent/launcher';
import { KomitError } from '../core/errors';
import { komitHome } from '../core/paths';

/** Where a user's own commands go. Tests use a folder of their own. */
export const folders = () => [join(homedir(), '.local', 'bin'), '/usr/local/bin'];

/** Undefined when nothing is there. */
function occupant(path: string): 'other' | { target: string } | undefined {
	try {
		return lstatSync(path).isSymbolicLink() ? { target: readlinkSync(path) } : 'other';
	} catch {
		return undefined;
	}
}

const isWritable = (folder: string) => access(folder, constants.W_OK).then(() => true, () => false);

/** Makes `komit` work in every terminal, by a link in a folder on PATH. Offers to take it away when it is there. */
export async function installCommand(candidates = folders(), path = process.env.PATH ?? ''): Promise<void> {
	const command = launcherPath(komitHome());
	if (process.platform === 'win32') {
		const copy = 'Copy Folder';
		const picked = await vscode.window.showInformationMessage(
			`Komit: add this folder to your PATH, in the environment variables of Windows: ${dirname(command)}`, copy);
		if (picked === copy) {
			await vscode.env.clipboard.writeText(dirname(command));
		}
		return;
	}

	const onPath = path.split(delimiter);
	const isOurs = (link: string) => {
		const there = occupant(link);
		return typeof there === 'object' && there.target === command;
	};
	const existing = candidates.map(folder => join(folder, 'komit')).find(isOurs);
	if (existing) {
		const remove = 'Remove Link';
		const known = onPath.includes(dirname(existing));
		const picked = await vscode.window.showInformationMessage(
			`Komit: the command is already installed at ${existing}.${known ? '' : ` ${dirname(existing)} is not on your PATH yet.`}`, remove);
		if (picked === remove && isOurs(existing)) {
			unlinkSync(existing);
			vscode.window.showInformationMessage(`Komit: removed ${existing}.`);
		}
		return;
	}

	// One that is on PATH and needs no password. Otherwise the first, which can always be made.
	const usable = await Promise.all(candidates.map(async folder => onPath.includes(folder) && await isWritable(folder)));
	const folder = candidates.find((_, i) => usable[i]) ?? candidates[0];
	const link = join(folder, 'komit');
	if (occupant(link)) {
		throw new KomitError(`${link} already exists and belongs to something else, so it was left alone. Add ${dirname(command)} to your PATH instead.`);
	}
	const known = onPath.includes(folder);
	const accept = 'Install';
	const choice = await vscode.window.showInformationMessage('Install the komit command for your terminal?', {
		modal: true,
		detail: `Creates a link:\n${link} → ${command}${known ? '' : `\n\n${folder} is not on your PATH, so you have to add it in your shell profile.`}`,
	}, accept);
	if (choice !== accept) {
		return;
	}
	try {
		mkdirSync(folder, { recursive: true });
		symlinkSync(command, link);
	} catch (error) {
		throw new KomitError(`Could not create ${link}: ${(error as Error).message}`);
	}
	vscode.window.showInformationMessage(known
		? 'Komit: installed. Open a new terminal and run "komit". "komit completion" sets up completion with Tab.'
		: `Komit: installed at ${link}. Add ${folder} to your PATH, then open a new terminal.`);
}
