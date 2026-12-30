import * as vscode from 'vscode';
import { KomitError } from '../../core/errors';
import { keys } from '../../core/keys';
import { addProvider } from '../../providers/add';
import { type ProfileField, usesApiKey, withField } from '../../providers/fields';
import { getProfiles, ownProfile, setTaskProfile, TASK_SETTINGS, updateProfile } from '../../providers/profiles';
import type { ProviderProfile } from '../../providers/types';
import { deleteWithConfirm } from '../../ui/provider-actions';
import type { GlobalHandlers } from '../session';

export const providerHandlers: GlobalHandlers = {
	async addProvider(_session, { preset, label, baseUrl, apiKey }) {
		await addProvider({ preset, label, baseUrl, apiKey }, keys());
	},

	findPresets: ({ models }) => vscode.workspace.isTrusted ? models.findPresets() : undefined,

	loadModels: ({ models }, { id }) => models.load(requireProfile(id)),

	async useProvider(_session, { task, id }) {
		const profile = requireProfile(id);
		if (Object.hasOwn(TASK_SETTINGS, task) && ownProfile(task)) {
			await setTaskProfile(task, profile.id);
		} else {
			await activate(profile);
		}
	},

	async taskProvider(_session, { task, id }) {
		if (Object.hasOwn(TASK_SETTINGS, task)) {
			await setTaskProfile(task, id && requireProfile(id).id);
		}
	},

	async provider({ models }, message) {
		const profile = requireProfile(message.id);
		switch (message.action) {
			case 'activate':
				await activate(profile);
				return;
			case 'delete':
				await deleteWithConfirm(profile, keys());
				return;
			case 'saveKey': {
				const key = String(message.value ?? '').trim();
				if (key && usesApiKey(profile.type)) {
					await keys().store(profile.id, key);
					models.forget(profile.id);
				}
				return;
			}
			case 'removeKey':
				await keys().delete(profile.id);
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

async function activate(profile: ProviderProfile): Promise<void> {
	await vscode.workspace.getConfiguration('komit')
		.update('activeProvider', profile.id, vscode.ConfigurationTarget.Global);
}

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
