import { join } from 'node:path';
import { readIfThere, replaceFile } from './files';

/** User settings by their full name, such as "komit.bodyStyle". Defaults are left out. */
export type Settings = Record<string, unknown>;

/** The settings every editor and the command line share. */
export function configPath(home: string): string {
	return join(home, 'config.json');
}

export class BrokenConfig extends Error { }

/** Undefined when there is no file yet. Throws BrokenConfig for one that cannot be read as settings. */
export function readConfig(home: string): Settings | undefined {
	const text = readIfThere(configPath(home));
	if (text === undefined) {
		return undefined;
	}
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (error) {
		throw new BrokenConfig((error as Error).message);
	}
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new BrokenConfig('It has to hold one JSON object.');
	}
	return value as Settings;
}

/** Only the user may read it: a provider's extra arguments can hold something private. */
export function writeConfig(home: string, settings: Settings): void {
	replaceFile(configPath(home), text(settings), 0o600);
}

/** Keeps the settings that lost when the user picked one side. */
export function backUp(home: string, settings: Settings): void {
	replaceFile(join(home, 'config.backup.json'), text(settings), 0o600);
}

function text(settings: Settings): string {
	return `${JSON.stringify(settings, null, 2)}\n`;
}
