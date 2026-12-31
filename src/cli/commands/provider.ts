import * as vscode from 'vscode';
import { KomitError } from '../../core/errors';
import { KeychainUnavailable } from '../../core/keychain/errors';
import { type KeyStore, keys } from '../../core/keys';
import { newProfile } from '../../providers/add';
import { listModels } from '../../providers/catalogue';
import { type ProfileField, usesApiKey, withField } from '../../providers/fields';
import { CLI_PRESETS, HOSTED_PRESETS } from '../../providers/presets';
import { getActiveProfile, getProfiles, ownProfile, type ProviderTask, saveProfile, setTaskProfile, updateProfile } from '../../providers/profiles';
import type { ProviderProfile } from '../../providers/types';
import { deleteWithConfirm } from '../../ui/provider-actions';
import { requireOwner, requirePerson } from '../caller';
import type { Values } from '../options';
import { note, result } from '../print';
import { chooseFrom, readLine, readPiped } from '../read-line';
import { Stopped } from './shared';

const FIELDS = {
	name: 'label', url: 'baseUrl', model: 'model',
	'max-tokens': 'maxTokens', 'reasoning-effort': 'reasoningEffort', 'extra-body': 'extraBody', 'message-chars': 'messageChars',
} as const satisfies Partial<Record<keyof Values, ProfileField>>;

function find(name: string): ProviderProfile {
	const profiles = getProfiles();
	const same = (text: string) => text.toLowerCase() === name.toLowerCase();
	const profile = profiles.find(p => p.id === name) ?? profiles.find(p => same(p.id) || same(p.label));
	if (!profile) {
		throw new KomitError(profiles.length
			? `There is no provider "${name}". You have: ${profiles.map(p => p.id).join(', ')}.`
			: 'You have no providers yet. Add one with "komit provider add".');
	}
	return profile;
}

/** withField throws plain errors, for a form that shows them next to the field. */
function change(profile: ProviderProfile, values: Values): ProviderProfile {
	let next = profile;
	for (const [option, field] of Object.entries(FIELDS)) {
		const value = values[option as keyof typeof FIELDS];
		if (value !== undefined) {
			try {
				next = withField(next, field, value);
			} catch (error) {
				throw new KomitError(`--${option}: ${(error as Error).message}`);
			}
		}
	}
	return next;
}

async function list(values: Values): Promise<void> {
	const profiles = getProfiles();
	if (values.ids) {
		if (profiles.length) {
			result(profiles.map(p => p.id).join('\n'));
		}
		return;
	}
	const active = getActiveProfile()?.id;
	const only = (['commit', 'pr'] as const).map(task => [task, ownProfile(task)?.id] as const);
	const rows = await Promise.all(profiles.map(async p => ({
		id: p.id, label: p.label, type: p.type, model: p.model, active: p.id === active,
		only: only.filter(([, id]) => id === p.id).map(([task]) => task),
		key: usesApiKey(p.type) ? await keys().has(p.id).then(has => has ? 'set' : 'not set', () => 'unknown') : undefined,
	})));
	if (values.json) {
		result(JSON.stringify(rows, null, 2));
		return;
	}
	if (!rows.length) {
		note('You have no providers yet. Add one with "komit provider add".');
		return;
	}
	const cells = rows.map(r => [`${r.active ? '*' : ' '} ${r.id}`, r.label, r.model ?? '',
		[r.key && `key ${r.key}`, ...r.only.map(task => `for ${task}`)].filter(Boolean).join(', ')]);
	const widths = [0, 1, 2].map(i => Math.max(...cells.map(c => c[i].length)) + 2);
	result(cells.map(row => row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('').trimEnd()).join('\n'));
}

/** From the pipe when there is one, or typed without showing it. '' for none. */
async function askForKey(profile: ProviderProfile): Promise<string> {
	if (!process.stdin.isTTY) {
		return (await readPiped()).trim();
	}
	const answer = await readLine(`API key for ${profile.label} (not shown, Enter for none): `, true);
	if (answer === undefined) {
		throw new Stopped('Nothing was saved.');
	}
	return answer;
}

async function askForModel(profile: ProviderProfile, key: string): Promise<string | undefined> {
	if (!process.stdin.isTTY) {
		return undefined;
	}
	// The key is not stored yet. Nothing is, until every question is answered.
	const given = { get: async () => key || undefined } as unknown as KeyStore;
	const models = await listModels(profile, given).catch((error: Error) => {
		note(`Could not get the list of models. ${error.message}`);
		return [];
	});
	return models.length
		? chooseFrom('Model, by number or id:', models.map(id => ({ id, label: id })), true)
		: readLine('Model id: ');
}

async function add(preset: string | undefined, values: Values): Promise<void> {
	const custom = values.url !== undefined;
	const terminal = process.stdin.isTTY;
	let kind = preset;
	if (!kind && !custom && terminal) {
		kind = await chooseFrom('Which one?', [
			...[...CLI_PRESETS, ...HOSTED_PRESETS].map(p => ({ id: p.id, label: `${p.label}${p.command ? `, uses the ${p.command} command` : ''}` })),
			{ id: 'custom', label: 'Any other OpenAI-compatible API' },
		]);
		if (!kind) {
			throw new Stopped('Nothing was added.');
		}
	}
	let profile: ProviderProfile;
	if (kind && kind !== 'custom') {
		if (![...CLI_PRESETS, ...HOSTED_PRESETS].some(p => p.id === kind)) {
			throw new KomitError(`There is no "${kind}" to add. Run "komit provider add" for the list, or use --name and --url for any OpenAI-compatible API.`);
		}
		profile = change(newProfile({ preset: kind }), values);
	} else {
		const label = values.name ?? (terminal ? await readLine('Name: ') : undefined);
		const baseUrl = values.url ?? (terminal ? await readLine('Base URL, such as https://example.com/v1: ') : undefined);
		profile = change(newProfile({ label, baseUrl }), { ...values, name: undefined, url: undefined });
	}

	const key = usesApiKey(profile.type) ? await askForKey(profile) : '';
	if (usesApiKey(profile.type) && !profile.model) {
		const model = await askForModel(profile, key);
		profile = model ? withField(profile, 'model', model) : profile;
	}
	if (key) {
		await store(profile, key);
	}
	await saveProfile(profile, true);
	note(`Added ${profile.label} as ${profile.id}, and it is the active provider now.${usesApiKey(profile.type) && !profile.model
		? ` Pick a model with "komit provider edit ${profile.id} --model <id>".` : ''}`);
}

async function store(profile: ProviderProfile, key: string): Promise<void> {
	try {
		await keys().store(profile.id, key);
	} catch (error) {
		throw error instanceof KeychainUnavailable
			? new KomitError(`${error.message} There is nowhere safe to keep the key, so nothing was saved. Set KOMIT_API_KEY when you run komit instead.`)
			: error;
	}
}

async function edit(profile: ProviderProfile, values: Values): Promise<void> {
	if (!Object.keys(FIELDS).some(option => values[option as keyof typeof FIELDS] !== undefined)) {
		throw new KomitError(`Say what to change: ${Object.keys(FIELDS).map(option => `--${option}`).join(', ')}.`);
	}
	await updateProfile(change(profile, values));
	note(`Changed ${profile.label}.`);
}

async function use(name: string | undefined, task: string | undefined): Promise<void> {
	if (task !== undefined && task !== 'commit' && task !== 'pr') {
		throw new KomitError('--for takes commit or pr.');
	}
	if (!name && !task) {
		throw new KomitError('Say which provider. "komit provider list" shows them.');
	}
	const profile = name ? find(name) : undefined;
	if (!task) {
		await vscode.workspace.getConfiguration('komit').update('activeProvider', profile!.id, vscode.ConfigurationTarget.Global);
		note(`Now using ${profile!.label}.`);
		return;
	}
	await setTaskProfile(task as ProviderTask, profile?.id ?? '');
	const what = task === 'pr' ? 'Pull requests' : 'Commit messages';
	note(profile ? `${what} now use ${profile.label}.` : `${what} use the active provider again.`);
}

async function changeKey(profile: ProviderProfile, remove: boolean | undefined): Promise<void> {
	if (!usesApiKey(profile.type)) {
		throw new KomitError(`${profile.label} needs no API key. It uses the login of the ${profile.command} command.`);
	}
	if (remove) {
		await keys().delete(profile.id);
		note(`Removed the API key of ${profile.label}.`);
		return;
	}
	const key = await askForKey(profile);
	if (!key) {
		throw new Stopped('No key was given, so nothing was changed. Use --remove to remove the stored one.');
	}
	await store(profile, key);
	note(`Saved the API key of ${profile.label} in the system keychain.`);
}

/** `komit provider …` */
export async function providerCommand(action: string, name: string | undefined, values: Values): Promise<void> {
	if (action === 'list') {
		return list(values);
	}
	requireOwner('Changing providers');
	switch (action) {
		case 'add': return add(name, values);
		case 'edit': return edit(find(name!), values);
		case 'use': return use(name, values.for);
		case 'key': return changeKey(find(name!), values.remove);
		case 'remove':
			requirePerson('Removing a provider');
			if (!await deleteWithConfirm(find(name!), keys())) {
				throw new Stopped('Nothing was removed.');
			}
	}
}
