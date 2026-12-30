import { isDeepStrictEqual } from 'node:util';
import type { Settings } from './shared-config';

const PROVIDERS = 'komit.providers';
/** Each provider counts as a setting of its own, so two added in two editors both survive. */
const PROVIDER = `${PROVIDERS}/`;

type Flat = Map<string, unknown>;

export interface Merge {
	merged: Settings;
	/** Changed on both sides to something different. The shared file won. */
	conflicts: string[];
}

/** Three-way merge, where `base` is what the editor and the file last agreed on. */
export function mergeSettings(base: Settings, editor: Settings, shared: Settings): Merge {
	const [b, e, s] = [flatten(base), flatten(editor), flatten(shared)];
	const merged: Flat = new Map();
	const conflicts: string[] = [];
	// The file's order first, so merging does not shuffle the provider list.
	for (const key of new Set([...s.keys(), ...e.keys()])) {
		const [was, mine, theirs] = [b.get(key), e.get(key), s.get(key)];
		const value = isDeepStrictEqual(theirs, was) ? mine : theirs;
		if (!isDeepStrictEqual(mine, theirs) && !isDeepStrictEqual(mine, was) && !isDeepStrictEqual(theirs, was)) {
			conflicts.push(key);
		}
		if (value !== undefined) {
			merged.set(key, value);
		}
	}
	return { merged: unflatten(merged), conflicts };
}

/** Names of the settings that differ. The order of the providers is not a difference. */
export function changedKeys(a: Settings, b: Settings): string[] {
	const [x, y] = [flatten(a), flatten(b)];
	const keys = [...new Set([...x.keys(), ...y.keys()])].filter(key => !isDeepStrictEqual(x.get(key), y.get(key)));
	return [...new Set(keys.map(key => key.startsWith(PROVIDER) ? PROVIDERS : key))];
}

/** How many settings are set, with every provider counted. */
export function countSettings(settings: Settings): number {
	return flatten(settings).size;
}

function flatten(settings: Settings): Flat {
	const flat: Flat = new Map();
	for (const [key, value] of Object.entries(settings)) {
		if (key !== PROVIDERS || !Array.isArray(value)) {
			flat.set(key, value);
			continue;
		}
		value.forEach((provider, index) => {
			// One without an id, or with one used twice, is kept too. It is the user's to fix.
			let name = PROVIDER + String((provider as { id?: unknown } | null)?.id ?? `#${index}`);
			while (flat.has(name)) {
				name += '#';
			}
			flat.set(name, provider);
		});
	}
	return flat;
}

function unflatten(flat: Flat): Settings {
	const settings: Settings = {};
	const providers: unknown[] = [];
	for (const [key, value] of flat) {
		if (key.startsWith(PROVIDER)) {
			providers.push(value);
		} else {
			settings[key] = value;
		}
	}
	if (providers.length) {
		settings[PROVIDERS] = providers;
	}
	return settings;
}
