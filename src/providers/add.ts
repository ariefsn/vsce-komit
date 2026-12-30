import { KomitError } from '../core/errors';
import type { KeyStore } from '../core/keys';
import { usesApiKey, validateField } from './fields';
import { CLI_PRESETS, HOSTED_PRESETS } from './presets';
import { getProfiles, saveProfile } from './profiles';
import type { ProviderProfile } from './types';

export interface NewProvider {
	/** Id of a built-in preset. Left out for a custom OpenAI-compatible endpoint. */
	preset?: string;
	label?: string;
	baseUrl?: string;
	apiKey?: string;
}

/** Saves a new profile and makes it the active one. */
export async function addProvider(options: NewProvider, keys: KeyStore): Promise<ProviderProfile> {
	const profile = newProfile(options);
	const key = options.apiKey?.trim();
	if (key && usesApiKey(profile.type)) {
		await keys.store(profile.id, key);
	}
	await saveProfile(profile, true);
	return profile;
}

/** Ready to be saved, under an id that is still free. */
export function newProfile(options: NewProvider): ProviderProfile {
	return options.preset ? fromPreset(options.preset) : custom(options);
}

function fromPreset(id: string): ProviderProfile {
	const preset = [...CLI_PRESETS, ...HOSTED_PRESETS].find(p => p.id === id);
	if (!preset) {
		throw new KomitError('That kind of provider does not exist.');
	}
	// A second one of the same kind is its own profile, for another account for example.
	const taken = getProfiles().some(p => p.id === id);
	const fresh = uniqueId(id);
	return { ...preset, id: fresh, label: taken ? `${preset.label} ${fresh.slice(id.length + 1)}` : preset.label };
}

function custom({ label = '', baseUrl = '' }: NewProvider): ProviderProfile {
	const problem = validateField('label', label) ?? validateField('baseUrl', baseUrl);
	if (problem) {
		throw new KomitError(problem);
	}
	return { id: uniqueId(label), label: label.trim(), type: 'openai', baseUrl: baseUrl.trim() };
}

export function uniqueId(label: string): string {
	const base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom';
	const taken = new Set(getProfiles().map(p => p.id));
	if (!taken.has(base)) {
		return base;
	}
	let n = 2;
	while (taken.has(`${base}-${n}`)) {
		n++;
	}
	return `${base}-${n}`;
}
