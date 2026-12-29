import * as vscode from 'vscode';
import { KomitError } from '../../core/errors';
import { fromForm } from '../../core/setting-values';
import { FORM_SETTINGS } from '../../core/settings-table';
import { applyChanges, copyAgentSetup } from '../../ui/connect-agents';
import { openRepoPrompt } from '../../ui/prompt-editor';
import { coauthorSeed } from '../../ui/signature-editor';
import type { GlobalHandlers } from '../session';
import { targetOf } from '../settings-form';

export const settingsHandlers: GlobalHandlers = {
	settingScope(session, { value }) {
		session.settingScope = value === 'workspace' && vscode.workspace.workspaceFolders?.length ? 'workspace' : 'user';
	},

	async setting(session, { key, value }) {
		const setting = FORM_SETTINGS.find(s => s.key === key);
		if (!setting) {
			return;
		}
		const parsed = fromForm(setting, value);
		if ('problem' in parsed) {
			throw new KomitError(`${setting.label}: ${parsed.problem}`);
		}
		await update(key, parsed.value, targetOf(session.settingScope));
	},

	async resetSetting(session, { key }) {
		if (FORM_SETTINGS.some(s => s.key === key)) {
			await update(key, undefined, targetOf(session.settingScope));
		}
	},

	async connectAgent(session, { id }) {
		const status = session.agents.find(id);
		if (!status) {
			return;
		}
		try {
			await applyChanges([status]);
		} finally {
			await session.agents.load();
		}
	},

	async copyAgentSetup(_session, { value }) {
		await copyAgentSetup(value === 'cli' ? 'cli' : 'mcp');
	},

	async repoPrompt(session) {
		await openRepoPrompt(session.requireRepo(session.root).rootUri);
	},

	async addCoauthor(session) {
		const line = await coauthorSeed(session.api?.git.path, session.repo()?.rootUri);
		if (!/<.+>/.test(line)) {
			throw new KomitError('Git has no user.name and user.email to use. Set them first, or type the line yourself.');
		}
		const current = vscode.workspace.getConfiguration('komit').get<string[]>('signature') ?? [];
		if (!current.includes(line)) {
			await update('signature', [...current, line], targetOf(session.settingScope));
		}
	},
};

async function update(key: string, value: unknown, target: vscode.ConfigurationTarget): Promise<void> {
	await vscode.workspace.getConfiguration('komit').update(key, value, target);
}
