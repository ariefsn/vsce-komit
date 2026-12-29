import * as vscode from 'vscode';
import { defaultMaxOutputTokens, defaultMessageChars } from '../config';
import { validateField, withField } from '../providers/fields';
import { deleteProfile, getActiveProfile, getProfiles, secretKey, updateProfile } from '../providers/registry';
import { REASONING_EFFORTS, type ProviderProfile, type ReasoningEffort } from '../providers/types';
import { pickModel } from './pickers';
import { runSetup } from './setup';

type Action = 'rename' | 'apiKey' | 'baseUrl' | 'model' | 'maxTokens' | 'reasoningEffort' | 'messageChars' | 'activate' | 'delete';

interface ProfileItem extends vscode.QuickPickItem {
	profile?: ProviderProfile;
	addNew?: boolean;
}

interface ActionItem extends vscode.QuickPickItem {
	action?: Action;
}

/** Manage Providers: pick a profile, then edit its fields or delete it. */
export async function manageProviders(secrets: vscode.SecretStorage): Promise<void> {
	for (;;) {
		const profiles = getProfiles();
		const activeId = getActiveProfile()?.id;

		const items: ProfileItem[] = profiles.map(profile => ({
			label: profile.id === activeId ? `$(check) ${profile.label}` : profile.label,
			description: profile.model ?? profile.command,
			detail: profile.type === 'cli' ? `CLI · ${profile.command ?? ''}` : profile.baseUrl,
			profile,
		}));
		items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
		items.push({ label: '$(add) Add a provider…', addNew: true });

		const picked = await vscode.window.showQuickPick(items, {
			title: 'Komit: manage providers',
			placeHolder: profiles.length ? 'Pick a provider to edit or delete' : 'No providers configured yet',
		});
		if (!picked) {
			return;
		}
		if (picked.addNew) {
			await runSetup(secrets);
			continue;
		}

		await manageProfile(picked.profile!.id, secrets);
	}
}

/** The field list for one profile. Loops until the user backs out or deletes it. */
async function manageProfile(id: string, secrets: vscode.SecretStorage): Promise<void> {
	for (;;) {
		const profile = getProfiles().find(p => p.id === id);
		if (!profile) {
			return;
		}
		const isActive = getActiveProfile()?.id === id;
		const isCli = profile.type === 'cli';

		const items: ActionItem[] = [
			{ label: '$(edit) Rename…', description: profile.label, action: 'rename' },
		];
		if (!isCli) {
			const hasKey = !!await secrets.get(secretKey(id));
			items.push(
				{ label: '$(key) Change API key…', description: hasKey ? 'set' : 'not set', action: 'apiKey' },
				{ label: '$(link) Change base URL…', description: profile.baseUrl ?? 'not set', action: 'baseUrl' },
			);
		}
		items.push({ label: '$(symbol-misc) Change model…', description: profile.model ?? (isCli ? 'CLI default' : 'not set'), action: 'model' });
		if (!isCli) {
			items.push({
				label: '$(dashboard) Change max tokens…',
				description: profile.maxTokens !== undefined ? `${profile.maxTokens} tokens` : `default (${defaultMaxOutputTokens()})`,
				action: 'maxTokens',
			});
		}
		if (profile.type === 'openai') {
			items.push({
				label: '$(lightbulb) Change reasoning effort…',
				description: profile.reasoningEffort ?? 'not sent',
				action: 'reasoningEffort',
			});
		}
		items.push({
			label: '$(whole-word) Change message length…',
			description: profile.messageChars !== undefined
				? describeChars(profile.messageChars)
				: `default (${describeChars(defaultMessageChars())})`,
			action: 'messageChars',
		});
		if (!isActive) {
			items.push({ label: '$(check) Activate', action: 'activate' });
		}
		items.push(
			{ label: '', kind: vscode.QuickPickItemKind.Separator },
			{ label: '$(trash) Delete', action: 'delete' },
		);

		const picked = await vscode.window.showQuickPick(items, {
			title: `Komit: ${profile.label}${isActive ? ' (active)' : ''}`,
			placeHolder: 'What do you want to change?',
		});
		if (!picked) {
			return;
		}

		if (picked.action === 'delete') {
			if (await deleteWithConfirm(profile, secrets)) {
				return;
			}
			continue;
		}

		await apply(picked.action!, profile, secrets);
	}
}

async function apply(action: Action, profile: ProviderProfile, secrets: vscode.SecretStorage): Promise<void> {
	switch (action) {
		case 'rename': {
			const label = await vscode.window.showInputBox({
				title: `Rename ${profile.label}`,
				value: profile.label,
				ignoreFocusOut: true,
				validateInput: value => validateField('label', value),
			});
			if (label?.trim() && label.trim() !== profile.label) {
				await updateProfile(withField(profile, 'label', label));
			}
			return;
		}

		case 'apiKey':
			return changeApiKey(profile, secrets);

		case 'baseUrl': {
			const baseUrl = await vscode.window.showInputBox({
				title: `Base URL for ${profile.label}`,
				value: profile.baseUrl ?? '',
				ignoreFocusOut: true,
				validateInput: value => validateField('baseUrl', value),
			});
			if (baseUrl?.trim()) {
				await updateProfile(withField(profile, 'baseUrl', baseUrl));
			}
			return;
		}

		case 'model':
			return changeModel(profile, secrets);

		case 'maxTokens': {
			const value = await vscode.window.showInputBox({
				title: `Max output tokens for ${profile.label}`,
				prompt: `Raise it for reasoning models that use their budget before answering. Leave empty to use komit.maxOutputTokens (${defaultMaxOutputTokens()}).`,
				value: String(profile.maxTokens ?? ''),
				ignoreFocusOut: true,
				validateInput: input => validateField('maxTokens', input),
			});
			if (value !== undefined) {
				await updateProfile(withField(profile, 'maxTokens', value));
			}
			return;
		}

		case 'reasoningEffort': {
			const effort = await pickReasoningEffort(profile);
			if (effort !== undefined) {
				await updateProfile(withField(profile, 'reasoningEffort', effort ?? ''));
			}
			return;
		}

		case 'messageChars': {
			const value = await vscode.window.showInputBox({
				title: `Message length for ${profile.label}`,
				prompt: `Most characters in the whole commit message, trailers included. 0 for no limit. Leave empty to use komit.limits.messageChars (${describeChars(defaultMessageChars())}).`,
				value: String(profile.messageChars ?? ''),
				ignoreFocusOut: true,
				validateInput: input => validateField('messageChars', input),
			});
			if (value !== undefined) {
				await updateProfile(withField(profile, 'messageChars', value));
			}
			return;
		}

		case 'activate':
			return activateProfile(profile);
	}
}

/** Always a native password box, so the key never passes through a webview. */
export async function changeApiKey(profile: ProviderProfile, secrets: vscode.SecretStorage): Promise<void> {
	const key = await vscode.window.showInputBox({
		title: `API key for ${profile.label}`,
		prompt: 'Stored in the OS keychain, never in settings.json. Leave blank to remove the stored key.',
		password: true,
		ignoreFocusOut: true,
	});
	if (key === undefined) {
		return;
	}
	if (key.trim()) {
		await secrets.store(secretKey(profile.id), key.trim());
		vscode.window.showInformationMessage(`Komit: API key for ${profile.label} updated.`);
	} else {
		await secrets.delete(secretKey(profile.id));
		vscode.window.showInformationMessage(`Komit: API key for ${profile.label} removed.`);
	}
}

export async function changeModel(profile: ProviderProfile, secrets: vscode.SecretStorage): Promise<void> {
	const model = await pickModel(profile, secrets);
	if (model?.trim()) {
		await updateProfile(withField(profile, 'model', model));
	}
}

export async function activateProfile(profile: ProviderProfile): Promise<void> {
	await vscode.workspace.getConfiguration('komit')
		.update('activeProvider', profile.id, vscode.ConfigurationTarget.Global);
	vscode.window.showInformationMessage(`Komit: now using ${profile.label}.`);
}

export async function deleteWithConfirm(profile: ProviderProfile, secrets: vscode.SecretStorage): Promise<boolean> {
	if (!await confirmDelete(profile)) {
		return false;
	}
	await deleteProfile(profile.id, secrets);
	vscode.window.showInformationMessage(`Komit: deleted ${profile.label}.`);
	return true;
}

async function confirmDelete(profile: ProviderProfile): Promise<boolean> {
	const choice = await vscode.window.showWarningMessage(
		`Delete "${profile.label}"?`,
		{
			modal: true,
			detail: profile.type === 'cli'
				? 'The profile is removed from Komit. The CLI itself is not touched.'
				: 'The profile and its stored API key are removed.',
		},
		'Delete',
	);
	return choice === 'Delete';
}

interface EffortItem extends vscode.QuickPickItem {
	effort: ReasoningEffort | null;
}

/** Resolves to the chosen effort, to `null` for "not sent", or to undefined on Esc. */
async function pickReasoningEffort(profile: ProviderProfile): Promise<ReasoningEffort | null | undefined> {
	const current = profile.reasoningEffort ?? null;
	const items: EffortItem[] = [
		{ label: 'Not sent', detail: 'Leave it to the model\'s default. Use this if the API rejects reasoning_effort.', effort: null },
		...REASONING_EFFORTS.map(effort => ({
			label: effort[0].toUpperCase() + effort.slice(1),
			detail: effort === 'low' ? 'Reasoning models think less and answer within a smaller budget.' : undefined,
			effort,
		})),
	].map(item => item.effort === current ? { ...item, description: 'current' } : item);

	const picked = await vscode.window.showQuickPick(items, {
		title: `Reasoning effort for ${profile.label}`,
		placeHolder: 'Sent as reasoning_effort to OpenAI-compatible APIs',
	});
	return picked?.effort;
}

function describeChars(value: number): string {
	return value > 0 ? `${value} chars` : 'no limit';
}
