import * as vscode from 'vscode';
import { styleOptions } from '../core/config';
import { buildDefaultPrompt, buildStyleRules } from '../generate/prompt/default';
import { readRepoInstructions, REPO_FILES } from '../generate/prompt/resolve';

interface Choice extends vscode.QuickPickItem {
	action: 'settings' | 'repo' | 'reset';
}

/** Surfaces the prompt override paths so people can find them. */
export async function editPrompt(repoRoot: vscode.Uri | undefined): Promise<void> {
	const repoFile = repoRoot ? vscode.Uri.joinPath(repoRoot, REPO_FILES[0]) : undefined;
	const repoFileExists = repoRoot ? Boolean(await readRepoInstructions(repoRoot)) : false;

	const choices: Choice[] = [
		{
			label: '$(settings-gear) Edit my prompt',
			detail: 'Applies to every repository (user settings)',
			action: 'settings',
		},
	];

	if (repoFile) {
		choices.push(repoFileExists
			? { label: `$(go-to-file) Open ${REPO_FILES[0]}`, detail: 'Already present in this repository', action: 'repo' }
			: { label: `$(new-file) Create ${REPO_FILES[0]} for this repository`, detail: 'Travels with the repo, so every contributor gets it', action: 'repo' },
		);
	}

	choices.push({
		label: '$(discard) Reset to the built-in prompt',
		detail: 'Clears your override',
		action: 'reset',
	});

	const picked = await vscode.window.showQuickPick(choices, {
		title: 'Komit: edit prompt',
		placeHolder: 'How would you like to customize the prompt?',
	});

	switch (picked?.action) {
		case 'settings':
			await vscode.commands.executeCommand('workbench.action.openSettings', 'komit.prompt');
			break;
		case 'repo':
			await openRepoFile(repoFile!, repoFileExists);
			break;
		case 'reset':
			await resetPrompt(repoFile, repoFileExists);
			break;
	}
}

/** Opens the repository's own prompt, creating it first when there is none. */
export async function openRepoPrompt(repoRoot: vscode.Uri): Promise<void> {
	await openRepoFile(vscode.Uri.joinPath(repoRoot, REPO_FILES[0]), Boolean(await readRepoInstructions(repoRoot)));
}

/** Seeds the file with the current default so there is something to edit. */
async function openRepoFile(uri: vscode.Uri, exists: boolean): Promise<void> {
	if (!exists) {
		const seed = buildDefaultPrompt(styleOptions())
			.replace('{{styleRules}}', buildStyleRules(styleOptions()));
		await vscode.workspace.fs.writeFile(uri, Buffer.from(seed, 'utf8'));
	}

	await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
}

async function resetPrompt(repoFile: vscode.Uri | undefined, repoFileExists: boolean): Promise<void> {
	await vscode.workspace.getConfiguration('komit')
		.update('prompt', undefined, vscode.ConfigurationTarget.Global);

	if (repoFile && repoFileExists) {
		const choice = await vscode.window.showWarningMessage(
			`Also delete ${REPO_FILES[0]}? It overrides your settings.`,
			{ modal: true },
			'Delete',
		);
		if (choice === 'Delete') {
			await vscode.workspace.fs.delete(repoFile);
		}
	}

	vscode.window.showInformationMessage('Komit: using the built-in prompt.');
}
