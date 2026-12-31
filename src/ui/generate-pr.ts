import * as vscode from 'vscode';
import { providerTimeoutMs } from '../core/config';
import { KomitError } from '../core/errors';
import { keys } from '../core/keys';
import { linkTokens, prTask, tasks } from '../core/tasks';
import { baseChoices } from '../generate/base-branch';
import { writePrDescription } from '../generate/pr';
import { getGitAPI, type GitAPI, type GitRepository } from '../git/api';
import { type BasePreselection, listBranches } from '../git/branches';
import { repoLabel } from '../git/repositories';
import { createProvider } from '../providers/create';
import { profileFor } from '../providers/profiles';
import { naming } from './announce';
import { pickRepository } from './pick-repository';
import { acknowledgeDestination } from './privacy';
import { runSetup } from './setup';

export async function generatePr(context: vscode.ExtensionContext, rootUri: vscode.Uri | undefined): Promise<void> {
	const api = await getGitAPI();
	if (!api) {
		throw new KomitError('The built-in Git extension is not available.');
	}

	if (api.repositories.length === 0) {
		throw new KomitError('No Git repository is open.');
	}

	// Undefined here means the picker was dismissed, which is not an error.
	const repo = await pickRepository(api, rootUri);
	if (!repo) {
		return;
	}
	await naming(api, repo, () => generateFor(context, api, repo));
}

async function generateFor(context: vscode.ExtensionContext, api: GitAPI, repo: GitRepository): Promise<void> {
	const cwd = repo.rootUri.fsPath;
	const name = repoLabel(api, repo);
	const prefix = name ? `[${name}] ` : '';

	const head = repo.state.HEAD?.name;
	const { suggested } = await baseChoices(context, api, repo);

	const base = await askForBase(api.git.path, cwd, suggested, head, [name, head].filter(Boolean).join(' · '));
	if (!base) {
		return;
	}

	const profile = profileFor('pr') ?? await runSetup(keys());
	if (!profile) {
		return;
	}

	const provider = await createProvider(profile, keys(), providerTimeoutMs(), repo.rootUri);
	if (!await acknowledgeDestination(context, provider, 'branch diff and commit messages')) {
		return;
	}

	const description = await tasks.run(prTask(repo.rootUri), cancelled => vscode.window.withProgress({
		location: vscode.ProgressLocation.Notification,
		title: `${prefix}Generating PR description against ${base}…`,
		cancellable: true,
	}, async (_progress, token) => {
		const linked = linkTokens(cancelled, token);
		try {
			return await writePrDescription(context, api, repo, base, provider, linked.token);
		} finally {
			linked.dispose();
		}
	}));

	if (!description) {
		return;
	}

	await vscode.env.clipboard.writeText(description);
	const document = await vscode.workspace.openTextDocument({ content: description, language: 'markdown' });
	await vscode.window.showTextDocument(document, { preview: false });
	vscode.window.showInformationMessage(
		name
			? `Komit: PR description for ${name} copied to the clipboard.`
			: 'Komit: PR description copied to the clipboard.',
	);
}

interface BranchItem extends vscode.QuickPickItem {
	branch: string;
}

/**
 * Confirms the base on every run. A wrong base quietly describes somebody else's
 * work, and the suggestion is only ever a guess, so it goes in front of the user
 * as the first item: Enter accepts it, typing retargets it.
 */
async function askForBase(
	gitPath: string,
	cwd: string,
	suggested: BasePreselection | undefined,
	head: string | undefined,
	from: string,
): Promise<string | undefined> {
	const branches = await listBranches(gitPath, cwd, head);
	if (branches.length === 0) {
		throw new KomitError('Could not work out which branch to compare against. Set komit.baseBranch.');
	}

	const rest: BranchItem[] = branches
		.filter(b => b !== suggested?.branch)
		.map(branch => ({ label: `$(git-branch) ${branch}`, branch }));

	const items: BranchItem[] = suggested
		? [
			{ label: `$(check) ${suggested.branch}`, description: suggested.source, branch: suggested.branch },
			{ label: '', kind: vscode.QuickPickItemKind.Separator, branch: '' },
			...rest,
		]
		: rest;

	const picked = await vscode.window.showQuickPick(items, {
		title: from ? `Base branch for the PR from ${from}` : 'Base branch for the pull request',
		placeHolder: 'Enter accepts the suggestion, or pick another branch',
		matchOnDescription: true,
	});

	return picked?.branch;
}
