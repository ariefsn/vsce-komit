import type * as vscode from 'vscode';
import type { GitAPI, GitRepository } from '../../git/api';

/** What a command that talks to the user in the terminal has at hand. */
export interface Desk {
	context: vscode.ExtensionContext;
	api: GitAPI;
	repo: GitRepository;
	/** Cancelled by Ctrl+C. */
	token: vscode.CancellationToken;
	json: boolean;
}

/** The user chose to stop. Said once, and the command ends with 1 so a script notices. */
export class Stopped extends Error { }

export const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
