import * as vscode from 'vscode';
import { getActiveProfile } from '../providers/profiles';
import { manageProviders } from './manage';
import { pickModel, pickProvider, setModel } from './pickers';
import { activateProfile } from './provider-actions';
import { runSetup } from './setup';

export async function selectProvider(context: vscode.ExtensionContext): Promise<void> {
	const active = getActiveProfile();
	const picked = await pickProvider(active?.id);
	if (!picked) {
		return;
	}

	if (picked === 'add-new') {
		await runSetup(context.secrets);
		return;
	}

	if (picked === 'manage') {
		await manageProviders(context.secrets);
		return;
	}

	await activateProfile(picked);
}

export async function selectModel(context: vscode.ExtensionContext): Promise<void> {
	const profile = getActiveProfile() ?? await runSetup(context.secrets);
	if (!profile) {
		return;
	}

	const model = await pickModel(profile, context.secrets);
	if (model) {
		await setModel(profile, model);
		vscode.window.showInformationMessage(`Komit: ${profile.label} now uses ${model}.`);
	}
}
