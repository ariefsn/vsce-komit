import * as vscode from 'vscode';
import type { KeyStore } from '../core/keys';
import { withField } from '../providers/fields';
import { deleteProfile, updateProfile } from '../providers/profiles';
import type { ProviderProfile } from '../providers/types';
import { pickModel } from './pickers';

/** Always a native password box, so the key never passes through a webview. */
export async function changeApiKey(profile: ProviderProfile, keys: KeyStore): Promise<void> {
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
		await keys.store(profile.id, key.trim());
		vscode.window.showInformationMessage(`Komit: API key for ${profile.label} updated.`);
	} else {
		await keys.delete(profile.id);
		vscode.window.showInformationMessage(`Komit: API key for ${profile.label} removed.`);
	}
}

export async function changeModel(profile: ProviderProfile, keys: KeyStore): Promise<void> {
	const model = await pickModel(profile, keys);
	if (model?.trim()) {
		await updateProfile(withField(profile, 'model', model));
	}
}

export async function activateProfile(profile: ProviderProfile): Promise<void> {
	await vscode.workspace.getConfiguration('komit')
		.update('activeProvider', profile.id, vscode.ConfigurationTarget.Global);
	vscode.window.showInformationMessage(`Komit: now using ${profile.label}.`);
}

export async function deleteWithConfirm(profile: ProviderProfile, keys: KeyStore): Promise<boolean> {
	if (!await confirmDelete(profile)) {
		return false;
	}
	await deleteProfile(profile.id, keys);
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
