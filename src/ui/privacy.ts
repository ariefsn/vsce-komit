import * as vscode from 'vscode';
import { privacyNotice } from '../core/config';
import type { Provider } from '../providers/types';

const ACKNOWLEDGED_KEY = 'komit.acknowledgedDestinations';

/** FR-18: name the destination once, before the first request reaches it. */
export async function acknowledgeDestination(
	context: vscode.ExtensionContext,
	provider: Provider,
	what: 'staged diff' | 'uncommitted changes' | 'branch diff and commit messages' | 'commit messages',
): Promise<boolean> {
	const mode = privacyNotice();
	if (mode === 'never') {
		return true;
	}

	const acknowledged = context.globalState.get<string[]>(ACKNOWLEDGED_KEY) ?? [];
	if (mode === 'once' && acknowledged.includes(provider.destination)) {
		return true;
	}

	const choice = await vscode.window.showWarningMessage(
		`Komit will send your ${what} to ${provider.destination}.`,
		{
			modal: true,
			detail: 'This happens every time you generate a message. Common secret files (.env, private keys) are excluded by default, but exclusions only go so far. A secret committed inside an ordinary source file would still be sent.',
		},
		'Continue',
	);

	if (choice !== 'Continue') {
		return false;
	}

	if (!acknowledged.includes(provider.destination)) {
		await context.globalState.update(ACKNOWLEDGED_KEY, [...acknowledged, provider.destination]);
	}
	return true;
}
