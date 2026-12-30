import * as vscode from 'vscode';
import { keys } from '../core/keys';
import { getActiveProfile } from '../providers/profiles';
import { manageProviders } from './manage';
import { pickModel, pickProvider, setModel } from './pickers';
import { activateProfile } from './provider-actions';
import { runSetup } from './setup';

export async function selectProvider(): Promise<void> {
	const active = getActiveProfile();
	const picked = await pickProvider(active?.id);
	if (!picked) {
		return;
	}

	if (picked === 'add-new') {
		await runSetup(keys());
		return;
	}

	if (picked === 'manage') {
		await manageProviders(keys());
		return;
	}

	await activateProfile(picked);
}

export async function selectModel(): Promise<void> {
	const profile = getActiveProfile() ?? await runSetup(keys());
	if (!profile) {
		return;
	}

	const model = await pickModel(profile, keys());
	if (model) {
		await setModel(profile, model);
		vscode.window.showInformationMessage(`Komit: ${profile.label} now uses ${model}.`);
	}
}
