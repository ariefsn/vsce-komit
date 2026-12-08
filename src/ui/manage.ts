import * as vscode from 'vscode';
import { deleteProfile, getActiveProfile, getProfiles, secretKey, updateProfile } from '../providers/registry';
import type { ProviderProfile } from '../providers/types';
import { pickModel } from './pickers';
import { runSetup, validateUrl } from './setup';

type Action = 'rename' | 'apiKey' | 'baseUrl' | 'model' | 'activate' | 'delete';

interface ProfileItem extends vscode.QuickPickItem {
	profile?: ProviderProfile;
	addNew?: boolean;
}

interface ActionItem extends vscode.QuickPickItem {
	action?: Action;
}

/** Manage Providers: pick a profile, then edit its fields or delete it. */
export async function manageProviders(secrets: vscode.SecretStorage): Promise<void> {
	for (;;) {
		const profiles = getProfiles();
		const activeId = getActiveProfile()?.id;

		const items: ProfileItem[] = profiles.map(profile => ({
			label: profile.id === activeId ? `$(check) ${profile.label}` : profile.label,
			description: profile.model ?? profile.command,
			detail: profile.type === 'cli' ? `CLI · ${profile.command ?? ''}` : profile.baseUrl,
			profile,
		}));
		items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
		items.push({ label: '$(add) Add a provider…', addNew: true });

		const picked = await vscode.window.showQuickPick(items, {
			title: 'Komit: manage providers',
			placeHolder: profiles.length ? 'Pick a provider to edit or delete' : 'No providers configured yet',
		});
		if (!picked) {
			return;
		}
		if (picked.addNew) {
			await runSetup(secrets);
			continue;
		}

		await manageProfile(picked.profile!.id, secrets);
	}
}

/** The field list for one profile. Loops until the user backs out or deletes it. */
async function manageProfile(id: string, secrets: vscode.SecretStorage): Promise<void> {
	for (;;) {
		const profile = getProfiles().find(p => p.id === id);
		if (!profile) {
			return;
		}
		const isActive = getActiveProfile()?.id === id;
		const isCli = profile.type === 'cli';

		const items: ActionItem[] = [
			{ label: '$(edit) Rename…', description: profile.label, action: 'rename' },
		];
		if (!isCli) {
			const hasKey = !!await secrets.get(secretKey(id));
			items.push(
				{ label: '$(key) Change API key…', description: hasKey ? 'set' : 'not set', action: 'apiKey' },
				{ label: '$(link) Change base URL…', description: profile.baseUrl ?? 'not set', action: 'baseUrl' },
			);
		}
		items.push({ label: '$(symbol-misc) Change model…', description: profile.model ?? (isCli ? 'CLI default' : 'not set'), action: 'model' });
		if (!isActive) {
			items.push({ label: '$(check) Make active', action: 'activate' });
		}
		items.push(
			{ label: '', kind: vscode.QuickPickItemKind.Separator },
			{ label: '$(trash) Delete', action: 'delete' },
		);

		const picked = await vscode.window.showQuickPick(items, {
			title: `Komit: ${profile.label}${isActive ? ' (active)' : ''}`,
			placeHolder: 'What do you want to change?',
		});
		if (!picked) {
			return;
		}

		if (picked.action === 'delete') {
			if (await confirmDelete(profile)) {
				await deleteProfile(id, secrets);
				vscode.window.showInformationMessage(`Komit: deleted ${profile.label}.`);
				return;
			}
			continue;
		}

		await apply(picked.action!, profile, secrets);
	}
}

async function apply(action: Action, profile: ProviderProfile, secrets: vscode.SecretStorage): Promise<void> {
	switch (action) {
		case 'rename': {
			const label = await vscode.window.showInputBox({
				title: `Rename ${profile.label}`,
				value: profile.label,
				ignoreFocusOut: true,
				validateInput: value => value.trim() ? undefined : 'Enter a name',
			});
			if (label?.trim() && label.trim() !== profile.label) {
				await updateProfile({ ...profile, label: label.trim() });
			}
			return;
		}

		case 'apiKey': {
			const key = await vscode.window.showInputBox({
				title: `API key for ${profile.label}`,
				prompt: 'Stored in the OS keychain, never in settings.json. Leave blank to remove the stored key.',
				password: true,
				ignoreFocusOut: true,
			});
			if (key === undefined) {
				return;
			}
			if (key.trim()) {
				await secrets.store(secretKey(profile.id), key.trim());
				vscode.window.showInformationMessage(`Komit: API key for ${profile.label} updated.`);
			} else {
				await secrets.delete(secretKey(profile.id));
				vscode.window.showInformationMessage(`Komit: API key for ${profile.label} removed.`);
			}
			return;
		}

		case 'baseUrl': {
			const baseUrl = await vscode.window.showInputBox({
				title: `Base URL for ${profile.label}`,
				value: profile.baseUrl ?? '',
				ignoreFocusOut: true,
				validateInput: validateUrl,
			});
			if (baseUrl?.trim()) {
				await updateProfile({ ...profile, baseUrl: baseUrl.trim() });
			}
			return;
		}

		case 'model': {
			const model = await pickModel(profile, secrets);
			if (model?.trim()) {
				await updateProfile({ ...profile, model: model.trim() });
			}
			return;
		}

		case 'activate':
			await vscode.workspace.getConfiguration('komit')
				.update('activeProvider', profile.id, vscode.ConfigurationTarget.Global);
			vscode.window.showInformationMessage(`Komit: now using ${profile.label}.`);
			return;
	}
}

async function confirmDelete(profile: ProviderProfile): Promise<boolean> {
	const choice = await vscode.window.showWarningMessage(
		`Delete "${profile.label}"?`,
		{
			modal: true,
			detail: profile.type === 'cli'
				? 'The profile is removed from Komit. The CLI itself is not touched.'
				: 'The profile and its stored API key are removed.',
		},
		'Delete',
	);
	return choice === 'Delete';
}
