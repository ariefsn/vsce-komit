import * as vscode from 'vscode';
import { KomitError } from '../../core/errors';
import { fromForm, toForm } from '../../core/setting-values';
import { describe, type Setting } from '../../core/settings-table';
import { requireOwner } from '../caller';
import { CONFIG_SETTINGS } from '../completion';
import { note, result } from '../print';
import { readPiped } from '../read-line';

const PROVIDER_SETTINGS = ['providers', 'activeProvider', 'commitProvider', 'prProvider'];
const SWITCH: Record<string, boolean> = { true: true, on: true, yes: true, false: false, off: false, no: false };

const config = () => vscode.workspace.getConfiguration('komit');

function find(name: string): Setting {
	const key = name.replace(/^komit\./, '');
	const setting = CONFIG_SETTINGS.find(s => s.key === key) ?? CONFIG_SETTINGS.find(s => s.key.toLowerCase() === key.toLowerCase());
	if (!setting) {
		throw new KomitError(PROVIDER_SETTINGS.includes(key)
			? 'Providers have commands of their own. Run "komit provider --help".'
			: `There is no setting "${name}". Run "komit config list" to see them all.`);
	}
	return setting;
}

function listSettings(json: boolean): void {
	const rows = CONFIG_SETTINGS.map(setting => {
		const { globalValue, defaultValue } = config().inspect(setting.key)!;
		return { setting, value: globalValue ?? defaultValue, changed: globalValue !== undefined };
	});
	if (json) {
		result(JSON.stringify(Object.fromEntries(rows.map(({ setting, value }) => [setting.key, value])), null, 2));
		return;
	}
	const width = Math.max(...CONFIG_SETTINGS.map(s => s.key.length)) + 2;
	result(rows.map(({ setting, value, changed }) =>
		`${changed ? '*' : ' '} ${setting.key.padEnd(width)}${(setting.summary ?? describe)(value).split('\n')[0]}`).join('\n'));
}

function getSetting(name: string, json: boolean): void {
	const setting = find(name);
	const value = config().get(setting.key);
	result(json ? JSON.stringify(value ?? null, null, 2) : String(toForm(setting, value)));
}

async function setSetting(name: string, words: string[]): Promise<void> {
	const setting = find(name);
	const many = setting.type === 'array';
	if (words.length > 1 && !many) {
		throw new KomitError(`${setting.key} takes one value. Put quotes around text with spaces.`);
	}
	const text = words.length === 1 && words[0] === '-' ? await readPiped() : words.join('\n');
	const typed = setting.type === 'boolean' ? SWITCH[text.trim().toLowerCase()] : text;
	if (typed === undefined) {
		throw new KomitError(`${setting.key}: use true or false`);
	}
	const parsed = fromForm(setting, typed);
	if ('problem' in parsed) {
		throw new KomitError(`${setting.key}: ${parsed.problem}`);
	}
	await config().update(setting.key, parsed.value, vscode.ConfigurationTarget.Global);
	note(parsed.value === undefined ? `${setting.key} is back to its default.` : `${setting.key} is now ${(setting.summary ?? describe)(parsed.value)}.`);
}

/** `komit config …` */
export async function configCommand(action: string, [name, ...words]: string[], json: boolean): Promise<void> {
	switch (action) {
		case 'list': return listSettings(json);
		case 'get': return getSetting(name, json);
	}
	requireOwner('Changing settings');
	if (action === 'set') {
		return setSetting(name, words);
	}
	const setting = find(name);
	await config().update(setting.key, undefined, vscode.ConfigurationTarget.Global);
	note(`${setting.key} is back to its default.`);
}
