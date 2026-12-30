import * as vscode from 'vscode';
import type { Side } from '../core/settings-sync';

const SHARED = 'Use Shared Settings';
const EDITOR = 'Use This Editor\'s';

/** Asked once, when an editor that already has settings of its own meets the shared ones. */
export async function chooseConfig(): Promise<Side | undefined> {
	const picked = await vscode.window.showInformationMessage(
		'Komit now shares its settings and API keys between your editors, and the ones here differ. Which should all of them use? The others are backed up in ~/.komit/config.backup.json.',
		SHARED,
		EDITOR,
	);
	return picked === SHARED ? 'shared' : picked === EDITOR ? 'editor' : undefined;
}
