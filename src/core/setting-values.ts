import type { Setting } from './settings-table';

/** What a form control holds: text for most settings, a boolean for a checkbox. */
export type FormValue = string | boolean;

const TRAILER = /^[A-Za-z][A-Za-z0-9-]*:\s*\S/;

export function toForm(setting: Setting, value: unknown): FormValue {
	switch (setting.type) {
		case 'boolean':
			return value === true;
		case 'array':
			return Array.isArray(value) ? value.join('\n') : '';
		case 'range':
			return Array.isArray(value) ? value.join('-') : '';
		default:
			return value === undefined || value === null ? '' : String(value);
	}
}

/** Reads what was typed. `value: undefined` means back to the default. */
export function fromForm(setting: Setting, input: unknown): { value: unknown } | { problem: string } {
	if (setting.type === 'boolean') {
		return typeof input === 'boolean' ? { value: input } : { problem: 'Expected on or off' };
	}
	if (typeof input !== 'string') {
		return { problem: 'Expected text' };
	}
	const text = input.trim();

	switch (setting.type) {
		case 'enum':
			return setting.values!.includes(text) ? { value: text } : { problem: `Use one of: ${setting.values!.join(', ')}` };
		case 'number': {
			const min = setting.min ?? 1;
			if (text === '') {
				return { value: undefined };
			}
			return /^\d+$/.test(text) && Number(text) >= min
				? { value: Number(text) }
				: { problem: `Enter a whole number of at least ${min}, or leave empty for the default` };
		}
		case 'range': {
			const match = /^([1-9]\d*)(?:\s*-\s*([1-9]\d*))?$/.exec(text);
			if (text === '') {
				return { value: undefined };
			}
			if (!match || (match[2] && Number(match[2]) < Number(match[1]))) {
				return { problem: 'Enter a range like 2-4, or a single number' };
			}
			return { value: match[2] && match[2] !== match[1] ? [Number(match[1]), Number(match[2])] : [Number(match[1])] };
		}
		case 'array': {
			const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
			const bad = setting.key === 'signature' ? lines.find(l => !TRAILER.test(l)) : undefined;
			return bad ? { problem: `"${bad}" is not a git trailer. Use the form "Key: Value"` } : { value: lines };
		}
		default:
			// Inner line breaks matter in a prompt, so only an empty one is trimmed away.
			return { value: text === '' ? undefined : input };
	}
}
