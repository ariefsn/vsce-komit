import { type ProviderProfile, type ProviderType, REASONING_EFFORTS, type ReasoningEffort } from './types';

/** Fields a user can edit as plain values. The API key is not one: it only lives in the keychain. */
export type ProfileField = 'label' | 'model' | 'baseUrl' | 'maxTokens' | 'reasoningEffort' | 'extraBody' | 'messageChars';

const FIELDS: Record<ProviderType, ProfileField[]> = {
	cli: ['label', 'model', 'messageChars'],
	openai: ['label', 'baseUrl', 'model', 'maxTokens', 'reasoningEffort', 'extraBody', 'messageChars'],
	anthropic: ['label', 'baseUrl', 'model', 'maxTokens', 'extraBody', 'messageChars'],
};

export function fieldsFor(type: ProviderType): ProfileField[] {
	return FIELDS[type];
}

export function usesApiKey(type: ProviderType): boolean {
	return type !== 'cli';
}

export function validateUrl(value: string): string | undefined {
	try {
		new URL(value.trim());
		return undefined;
	} catch {
		return 'Enter a valid URL';
	}
}

const MINIMUM = { maxTokens: 64, messageChars: 0 };

/** Says what is wrong with a typed value, or undefined when it can be saved. */
export function validateField(field: ProfileField, value: string): string | undefined {
	const text = value.trim();
	switch (field) {
		case 'label':
			return text ? undefined : 'Enter a name';
		case 'model':
			return text ? undefined : 'Enter a model id';
		case 'baseUrl':
			return validateUrl(text);
		case 'maxTokens':
		case 'messageChars':
			return text === '' || (/^\d+$/.test(text) && Number(text) >= MINIMUM[field])
				? undefined
				: `Enter a whole number of at least ${MINIMUM[field]}, or leave empty for the default`;
		case 'reasoningEffort':
			return text === '' || (REASONING_EFFORTS as readonly string[]).includes(text)
				? undefined
				: `Use ${REASONING_EFFORTS.join(', ')}, or leave empty`;
		case 'extraBody':
			return text === '' || parseObject(text) ? undefined : 'Enter a JSON object, such as {"thinking": {"type": "disabled"}}, or leave empty';
	}
}

function parseObject(text: string): Record<string, unknown> | undefined {
	try {
		const value: unknown = JSON.parse(text);
		return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Returns the profile with one field changed. An empty optional field removes the
 * key outright, so the profile falls back to the setting again and settings.json
 * shows no leftover. Throws on a value validateField would turn down.
 */
export function withField(profile: ProviderProfile, field: ProfileField, value: string): ProviderProfile {
	const problem = fieldsFor(profile.type).includes(field)
		? validateField(field, value)
		: `${profile.label} has no ${field}`;
	if (problem) {
		throw new Error(problem);
	}

	const text = value.trim();
	const next: ProviderProfile = { ...profile };
	switch (field) {
		case 'label':
		case 'model':
		case 'baseUrl':
			next[field] = text;
			break;
		case 'maxTokens':
		case 'messageChars':
			if (text === '') {
				delete next[field];
			} else {
				next[field] = Number(text);
			}
			break;
		case 'reasoningEffort':
			if (text === '') {
				delete next.reasoningEffort;
			} else {
				next.reasoningEffort = text as ReasoningEffort;
			}
			break;
		case 'extraBody': {
			const extra = text === '' ? {} : parseObject(text)!;
			if (Object.keys(extra).length) {
				next.extraBody = extra;
			} else {
				delete next.extraBody;
			}
			break;
		}
	}
	return next;
}
