import * as vscode from 'vscode';
import { asRange, describe, type Setting, SETTINGS } from '../core/settings-table';

interface Item extends vscode.QuickPickItem {
	setting?: Setting;
	scopeSwitch?: boolean;
	openJson?: boolean;
}

/** Every setting in one place, each showing its current value. */
export async function configure(target: vscode.ConfigurationTarget = vscode.ConfigurationTarget.Global): Promise<void> {
	const config = vscode.workspace.getConfiguration('komit');
	const workspaceOpen = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
	const isWorkspace = target === vscode.ConfigurationTarget.Workspace;

	const items: Item[] = [];

	if (workspaceOpen) {
		items.push({
			label: `$(gear) Scope: ${isWorkspace ? 'Workspace' : 'User'} settings`,
			description: `switch to ${isWorkspace ? 'User' : 'Workspace'}`,
			scopeSwitch: true,
		});
	}

	let group = '';
	for (const setting of SETTINGS) {
		if (setting.group !== group) {
			group = setting.group;
			items.push({ label: group, kind: vscode.QuickPickItemKind.Separator });
		}

		const value = setting.key ? config.get(setting.key) : undefined;
		items.push({
			label: setting.label,
			description: setting.summary ? setting.summary(value) : describe(value),
			setting,
		});
	}

	items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
	items.push({ label: '$(json) Open settings.json…', openJson: true });

	const picked = await vscode.window.showQuickPick(items, {
		title: 'Komit: configure',
		placeHolder: `Editing ${isWorkspace ? 'workspace' : 'user'} settings`,
		matchOnDescription: true,
	});

	if (!picked) {
		return;
	}

	if (picked.scopeSwitch) {
		return configure(isWorkspace ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace);
	}

	if (picked.openJson) {
		await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:ariefsn.komit');
		return;
	}

	await edit(picked.setting!, target);
	await configure(target);
}

async function edit(setting: Setting, target: vscode.ConfigurationTarget): Promise<void> {
	const config = vscode.workspace.getConfiguration('komit');

	switch (setting.type) {
		case 'command':
			await vscode.commands.executeCommand(setting.command!);
			return;

		case 'boolean':
			await config.update(setting.key, !config.get<boolean>(setting.key), target);
			return;

		case 'enum': {
			const current = config.get<string>(setting.key);
			const picked = await vscode.window.showQuickPick(
				setting.values!.map(v => ({ label: v, description: v === current ? '$(check) current' : undefined })),
				{ title: setting.label },
			);
			if (picked) {
				// These are user settings only, so a repository can never grant itself more.
				const scope = setting.key.startsWith('agent.') ? vscode.ConfigurationTarget.Global : target;
				await config.update(setting.key, picked.label, scope);
			}
			return;
		}

		case 'number': {
			const value = await vscode.window.showInputBox({
				title: setting.label,
				prompt: 'Leave empty to reset to the default',
				value: String(config.get<number>(setting.key) ?? ''),
				validateInput: input => input.trim() === '' || (/^\d+$/.test(input.trim()) && Number(input) > 0)
					? undefined
					: 'Enter a positive whole number, or leave empty to reset',
			});
			if (value === undefined) {
				return;
			}
			// Empty removes the value from this scope, so the default (or the
			// user value, when editing workspace settings) applies again.
			await config.update(setting.key, value.trim() === '' ? undefined : Number(value.trim()), target);
			return;
		}

		case 'string': {
			const value = await vscode.window.showInputBox({
				title: setting.label,
				value: config.get<string>(setting.key) ?? '',
			});
			if (value !== undefined) {
				await config.update(setting.key, value, target);
			}
			return;
		}

		case 'range': {
			// Ranges are two numbers, so add/remove would be clumsy. Take "2-4" or
			// "3" and store [2, 4] or [3].
			const value = await vscode.window.showInputBox({
				title: setting.label,
				prompt: 'A range like 2-4, or a single number for exactly that many',
				value: asRange(config.get(setting.key)),
				validateInput: input => /^\d+(-\d+)?$/.test(input.trim()) ? undefined : 'Enter 2-4 or 3',
			});
			if (value) {
				const parts = value.trim().split('-').map(Number);
				await config.update(setting.key, parts[1] === parts[0] ? [parts[0]] : parts, target);
			}
			return;
		}

		case 'array':
			await editArray(setting, target);
			return;
	}
}

async function editArray(setting: Setting, target: vscode.ConfigurationTarget): Promise<void> {
	const config = vscode.workspace.getConfiguration('komit');
	const current = config.get<string[]>(setting.key) ?? [];

	const action = await vscode.window.showQuickPick([
		{ label: '$(add) Add…', id: 'add' },
		{ label: '$(trash) Remove…', id: 'remove' },
		{ label: '$(discard) Reset to default', id: 'reset' },
	], { title: `${setting.label}: ${current.length} entr${current.length === 1 ? 'y' : 'ies'}` });

	switch (action?.id) {
		case 'add': {
			const value = await vscode.window.showInputBox({ title: `Add to ${setting.label}` });
			if (value?.trim()) {
				await config.update(setting.key, [...current, value.trim()], target);
			}
			return;
		}
		case 'remove': {
			const picked = await vscode.window.showQuickPick(current, { title: `Remove from ${setting.label}` });
			if (picked) {
				await config.update(setting.key, current.filter(v => v !== picked), target);
			}
			return;
		}
		case 'reset':
			await config.update(setting.key, undefined, target);
			return;
	}
}
