import * as vscode from 'vscode';
import { render } from '../generate/prompt/render';
import { runGit } from '../git/run';

interface SignatureChoice extends vscode.QuickPickItem {
	action: 'coauthor' | 'custom' | 'remove' | 'settings';
}

/** Edits trailers without anyone having to hand-write JSON. */
export async function editSignature(gitPath: string | undefined, repoRoot: vscode.Uri | undefined): Promise<void> {
	const config = vscode.workspace.getConfiguration('komit');
	const current = config.get<string[]>('signature') ?? [];

	const choices: SignatureChoice[] = [
		{ label: '$(person-add) Add Co-authored-by from git config', detail: 'Uses your user.name and user.email', action: 'coauthor' },
		{ label: '$(add) Add a custom trailer…', detail: 'For example: Refs: {{branch}}', action: 'custom' },
	];

	if (current.length) {
		choices.push({ label: '$(trash) Remove a trailer…', action: 'remove' });
	}
	choices.push({ label: '$(settings-gear) Edit all in Settings', action: 'settings' });

	const picked = await vscode.window.showQuickPick(choices, {
		title: 'Komit: edit signature',
		placeHolder: current.length ? `${current.length} trailer${current.length === 1 ? '' : 's'} configured` : 'No trailers configured',
	});

	switch (picked?.action) {
		case 'coauthor':
			await addTrailer(current, await coauthorSeed(gitPath, repoRoot));
			break;
		case 'custom':
			await addTrailer(current, '');
			break;
		case 'remove':
			await removeTrailer(current);
			break;
		case 'settings':
			await vscode.commands.executeCommand('workbench.action.openSettings', 'komit.signature');
			break;
	}
}

export async function coauthorSeed(gitPath: string | undefined, repoRoot: vscode.Uri | undefined): Promise<string> {
	if (!gitPath || !repoRoot) {
		return 'Co-authored-by: ';
	}

	const read = async (key: string) =>
		(await runGit(gitPath, repoRoot.fsPath, ['config', '--get', key]).catch(() => '')).trim();

	const [name, email] = await Promise.all([read('user.name'), read('user.email')]);
	return name && email ? `Co-authored-by: ${name} <${email}>` : 'Co-authored-by: ';
}

async function addTrailer(current: string[], seed: string): Promise<void> {
	const value = await vscode.window.showInputBox({
		title: 'Add a trailer',
		prompt: 'Appended to every generated message. Template variables such as {{branch}} are supported.',
		value: seed,
		ignoreFocusOut: true,
		validateInput: input => /^[A-Za-z][A-Za-z0-9-]*:\s*\S/.test(input.trim())
			? undefined
			: 'Use the git trailer form "Key: Value"',
	});

	if (value) {
		await saveSignature([...current, value.trim()]);
	}
}

async function removeTrailer(current: string[]): Promise<void> {
	const picked = await vscode.window.showQuickPick(current, {
		title: 'Remove a trailer',
		placeHolder: 'Pick the trailer to remove',
	});

	if (picked) {
		await saveSignature(current.filter(line => line !== picked));
	}
}

async function saveSignature(lines: string[]): Promise<void> {
	await vscode.workspace.getConfiguration('komit')
		.update('signature', lines, vscode.ConfigurationTarget.Global);

	const preview = render(lines.join('\n'), {
		diff: '', stat: '', recentCommits: '', branch: '<branch>',
		userHint: '', language: '', styleRules: '', ticket: '<ticket>',
	});
	vscode.window.showInformationMessage(lines.length
		? `Komit signature:\n${preview}`
		: 'Komit: signature cleared.');
}
