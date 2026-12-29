import * as vscode from 'vscode';
import { withField } from '../providers/fields';
import { deleteProfile, secretKey, updateProfile } from '../providers/profiles';
import type { ProviderProfile } from '../providers/types';
import { pickModel } from './pickers';

/** Always a native password box, so the key never passes through a webview. */
export async function changeApiKey(profile: ProviderProfile, secrets: vscode.SecretStorage): Promise<void> {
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
}

export async function changeModel(profile: ProviderProfile, secrets: vscode.SecretStorage): Promise<void> {
	const model = await pickModel(profile, secrets);
	if (model?.trim()) {
		await updateProfile(withField(profile, 'model', model));
	}
}

export async function activateProfile(profile: ProviderProfile): Promise<void> {
	await vscode.workspace.getConfiguration('komit')
		.update('activeProvider', profile.id, vscode.ConfigurationTarget.Global);
	vscode.window.showInformationMessage(`Komit: now using ${profile.label}.`);
}

export async function deleteWithConfirm(profile: ProviderProfile, secrets: vscode.SecretStorage): Promise<boolean> {
	if (!await confirmDelete(profile)) {
		return false;
	}
	await deleteProfile(profile.id, secrets);
	vscode.window.showInformationMessage(`Komit: deleted ${profile.label}.`);
	return true;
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
