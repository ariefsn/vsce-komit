import * as vscode from 'vscode';
import type { ProviderProfile } from './types';

export function getProfiles(): ProviderProfile[] {
	return vscode.workspace.getConfiguration('komit').get<ProviderProfile[]>('providers') ?? [];
}

export function getActiveProfile(): ProviderProfile | undefined {
	const id = vscode.workspace.getConfiguration('komit').get<string>('activeProvider');
	if (!id) {
		return undefined;
	}
	return getProfiles().find(p => p.id === id);
}

export async function saveProfile(profile: ProviderProfile, makeActive: boolean): Promise<void> {
	const config = vscode.workspace.getConfiguration('komit');
	const profiles = getProfiles().filter(p => p.id !== profile.id);
	profiles.push(profile);

	await config.update('providers', profiles, vscode.ConfigurationTarget.Global);
	if (makeActive) {
		await config.update('activeProvider', profile.id, vscode.ConfigurationTarget.Global);
	}
}

/**
 * Replaces a profile in place, keeping its position in the list. The id is never
 * changed here: the API key secret and `activeProvider` both point at it.
 */
export async function updateProfile(profile: ProviderProfile): Promise<void> {
	const profiles = getProfiles().map(p => p.id === profile.id ? profile : p);
	await vscode.workspace.getConfiguration('komit')
		.update('providers', profiles, vscode.ConfigurationTarget.Global);
}

/** Removes a profile and its stored API key, and clears it if it was active. */
export async function deleteProfile(id: string, secrets: vscode.SecretStorage): Promise<void> {
	const config = vscode.workspace.getConfiguration('komit');
	await config.update('providers', getProfiles().filter(p => p.id !== id), vscode.ConfigurationTarget.Global);
	await secrets.delete(secretKey(id));
	if (config.get<string>('activeProvider') === id) {
		await config.update('activeProvider', undefined, vscode.ConfigurationTarget.Global);
	}
}

export function secretKey(profileId: string): string {
	return `komit.apiKey.${profileId}`;
}
