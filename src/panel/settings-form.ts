import * as vscode from 'vscode';
import { toForm } from '../core/setting-values';
import { FORM_SETTINGS } from '../core/settings-table';
import type { SettingScope } from './messages';

/** Every setting with what its control should hold, for one scope. */
export function describeSettings(scope: SettingScope) {
	const config = vscode.workspace.getConfiguration('komit');
	return FORM_SETTINGS.map(setting => {
		const found = config.inspect(setting.key);
		const user = found?.globalValue ?? found?.defaultValue;
		const own = scope === 'user' ? found?.globalValue : found?.workspaceValue;
		return {
			key: setting.key,
			label: setting.label,
			group: setting.group,
			type: setting.type,
			values: setting.values,
			multiline: setting.multiline,
			hint: setting.hint,
			value: toForm(setting, own ?? user),
			/** Set in this scope, so there is something to reset. */
			changed: own !== undefined,
			/** The workspace has the last word, which a user editing user settings should know. */
			overridden: scope === 'user' && found?.workspaceValue !== undefined,
		};
	});
}

export function targetOf(scope: SettingScope): vscode.ConfigurationTarget {
	return scope === 'user' ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace;
}
