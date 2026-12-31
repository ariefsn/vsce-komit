import * as vscode from 'vscode';

export interface ErrorAction {
	title: string;
	command: string;
	args?: unknown[];
}

/** An error with a next step attached, per FR-16. */
export class KomitError extends Error {
	readonly actions: ErrorAction[];
	/** The raw request/response behind the error, shown on demand rather than in the toast. */
	readonly details?: string;

	constructor(message: string, actions: ErrorAction[] = [], details?: string) {
		super(message);
		this.name = 'KomitError';
		this.actions = actions;
		this.details = details;
	}
}

export const MANAGE_TRUST: ErrorAction = {
	title: 'Manage Workspace Trust',
	command: 'workbench.trust.manage',
};

export const SELECT_PROVIDER: ErrorAction = {
	title: 'Select Provider',
	command: 'komit.selectProvider',
};

export const SELECT_MODEL: ErrorAction = {
	title: 'Select Model',
	command: 'komit.selectModel',
};

export const SHOW_GIT_OUTPUT: ErrorAction = {
	title: 'Show Git Output',
	command: 'git.showOutput',
};

const SHOW_DETAILS = 'Show Details';

let channel: vscode.LogOutputChannel | undefined;

/** The "Komit" output panel, where error details and warnings are written. */
export function output(): vscode.LogOutputChannel {
	channel ??= vscode.window.createOutputChannel('Komit', { log: true });
	return channel;
}

export function initErrorOutput(context: vscode.ExtensionContext): void {
	context.subscriptions.push(output());
}

/** The repository an error is about, where the user has to be told. Kept apart from its message, which not only people read. */
const repositories = new WeakMap<object, string>();

/** With no name there is only one repository, and nothing to tell apart. */
export function nameRepository(error: unknown, name: string | undefined): void {
	if (name && typeof error === 'object' && error !== null) {
		repositories.set(error, name);
	}
}

export async function showError(error: unknown): Promise<void> {
	if (error instanceof vscode.CancellationError) {
		return;
	}

	const err = error instanceof KomitError
		? error
		: new KomitError(
			error instanceof Error ? error.message : String(error),
			[],
			error instanceof Error ? error.stack : undefined,
		);

	const name = typeof error === 'object' && error !== null ? repositories.get(error) : undefined;
	output().error(err.details ? `${err.message}\n${err.details}` : err.message);

	const buttons = err.actions.map(a => a.title);
	if (err.details) {
		buttons.push(SHOW_DETAILS);
	}

	const picked = await vscode.window.showErrorMessage(`Komit: ${name ? `[${name}] ` : ''}${err.message}`, ...buttons);

	if (picked === SHOW_DETAILS) {
		output().show(true);
		return;
	}

	const action = err.actions.find(a => a.title === picked);
	if (action) {
		await vscode.commands.executeCommand(action.command, ...action.args ?? []);
	}
}
