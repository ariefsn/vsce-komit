import { join } from 'node:path';
import { withLock } from '../../core/files';
import { BrokenConfig, configPath, readConfig, type Settings, writeConfig } from '../../core/shared-config';
import { noteOnce } from '../print';
import { repositorySettings } from '../repository-settings';
import { session } from '../session';

export interface SettingSchema {
	type?: string;
	default?: unknown;
	enum?: unknown[];
}

/** The settings in package.json, put here by esbuild. */
declare const KOMIT_SETTINGS: Record<string, SettingSchema>;

const copy = <T>(value: T): T => value === undefined ? value : JSON.parse(JSON.stringify(value)) as T;

function fits(schema: SettingSchema, value: unknown): boolean {
	const type = Array.isArray(value) ? 'array' : typeof value;
	return type === schema.type && (!schema.enum || schema.enum.includes(value));
}

/** The user's own settings, the same file every editor syncs with. */
function userSettings(home: string): Settings {
	try {
		return readConfig(home) ?? {};
	} catch (error) {
		if (error instanceof BrokenConfig) {
			throw new Error(`${configPath(home)} cannot be read, so Komit does not know your settings. ${error.message}`);
		}
		throw error;
	}
}

function valid(settings: Settings, key: string, from: string): unknown {
	const value = settings[key];
	if (value === undefined || !KOMIT_SETTINGS[key] || fits(KOMIT_SETTINGS[key], value)) {
		return value;
	}
	noteOnce(`Ignored ${key} in ${from}: it does not have the right type.`);
	return undefined;
}

export function getConfiguration(section?: string) {
	const { home, root } = session();
	const name = (key: string) => section ? `${section}.${key}` : key;

	const inspect = (short: string) => {
		const key = name(short);
		return {
			key,
			defaultValue: copy(KOMIT_SETTINGS[key]?.default),
			globalValue: valid(userSettings(home), key, configPath(home)),
			workspaceValue: root && key.startsWith('komit.')
				? valid(repositorySettings(root), key, join(root, '.vscode', 'settings.json'))
				: undefined,
		};
	};
	const get = (key: string, fallback?: unknown) => {
		const { defaultValue, globalValue, workspaceValue } = inspect(key);
		return workspaceValue ?? globalValue ?? defaultValue ?? fallback;
	};

	return {
		get,
		inspect,
		has: (key: string) => get(key) !== undefined,
		async update(short: string, value: unknown): Promise<void> {
			await withLock(configPath(home), () => {
				const settings = { ...userSettings(home) };
				if (value === undefined) {
					delete settings[name(short)];
				} else {
					settings[name(short)] = value;
				}
				writeConfig(home, settings);
			});
		},
	};
}
