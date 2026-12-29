import { KomitError } from '../../core/errors';
import { type ProfileField, withField } from '../../providers/fields';
import { getProfiles, updateProfile } from '../../providers/profiles';
import type { ProviderProfile } from '../../providers/types';
import { activateProfile, changeApiKey, changeModel, deleteWithConfirm } from '../../ui/provider-actions';
import { runSetup } from '../../ui/setup';
import type { GlobalHandlers } from '../session';

export const providerHandlers: GlobalHandlers = {
	addProvider: ({ context }) => runSetup(context.secrets),

	async provider({ context }, message) {
		const profile = getProfiles().find(p => p.id === message.id);
		if (!profile) {
			throw new KomitError('That provider no longer exists.');
		}
		switch (message.action) {
			case 'activate':
				return activateProfile(profile);
			case 'delete':
				await deleteWithConfirm(profile, context.secrets);
				return;
			case 'apiKey':
				return changeApiKey(profile, context.secrets);
			case 'model':
				return changeModel(profile, context.secrets);
			case 'field':
				return saveField(profile, message.field, String(message.value ?? ''));
		}
	},
};

async function saveField(profile: ProviderProfile, field: ProfileField, value: string): Promise<void> {
	let next: ProviderProfile;
	try {
		next = withField(profile, field, value);
	} catch (error) {
		throw new KomitError((error as Error).message);
	}
	await updateProfile(next);
}
