import * as vscode from 'vscode';
import { KomitError } from '../../core/errors';
import { addProvider } from '../../providers/add';
import { type ProfileField, usesApiKey, withField } from '../../providers/fields';
import { getProfiles, secretKey, updateProfile } from '../../providers/profiles';
import type { ProviderProfile } from '../../providers/types';
import { deleteWithConfirm } from '../../ui/provider-actions';
import type { GlobalHandlers } from '../session';

export const providerHandlers: GlobalHandlers = {
	async addProvider({ context }, { preset, label, baseUrl, apiKey }) {
		await addProvider({ preset, label, baseUrl, apiKey }, context.secrets);
	},

	findPresets: ({ models }) => vscode.workspace.isTrusted ? models.findPresets() : undefined,

	loadModels: ({ models }, { id }) => models.load(requireProfile(id)),

	async provider({ context, models }, message) {
		const profile = requireProfile(message.id);
		switch (message.action) {
			case 'activate':
				await vscode.workspace.getConfiguration('komit')
					.update('activeProvider', profile.id, vscode.ConfigurationTarget.Global);
				return;
			case 'delete':
				await deleteWithConfirm(profile, context.secrets);
				return;
			case 'saveKey': {
				const key = String(message.value ?? '').trim();
				if (key && usesApiKey(profile.type)) {
					await context.secrets.store(secretKey(profile.id), key);
					models.forget(profile.id);
				}
				return;
			}
			case 'removeKey':
				await context.secrets.delete(secretKey(profile.id));
				models.forget(profile.id);
				return;
			case 'field':
				await saveField(profile, message.field, String(message.value ?? ''));
				if (message.field === 'baseUrl') {
					models.forget(profile.id);
				}
		}
	},
};

function requireProfile(id: string): ProviderProfile {
	const profile = getProfiles().find(p => p.id === id);
	if (!profile) {
		throw new KomitError('That provider no longer exists.');
	}
	return profile;
}

async function saveField(profile: ProviderProfile, field: ProfileField, value: string): Promise<void> {
	let next: ProviderProfile;
	try {
		next = withField(profile, field, value);
	} catch (error) {
		throw new KomitError((error as Error).message);
	}
	await updateProfile(next);
}
