import * as vscode from 'vscode';
import { output } from './errors';
import type { SettingsHost, Side } from './settings-sync';
import type { Settings } from './shared-config';

const BASE = 'komit.syncedSettings';

interface Schema {
	type?: string;
}

/** The user settings of this editor, for SettingsSync. */
export function editorSettings(context: vscode.ExtensionContext, choose: () => Promise<Side | undefined>): SettingsHost {
	const { properties } = context.extension.packageJSON.contributes.configuration as { properties: Record<string, Schema> };
	const accepts = (key: string, value: unknown) =>
		Object.hasOwn(properties, key) && typeOf(value) === properties[key].type;

	return {
		read() {
			const config = vscode.workspace.getConfiguration();
			const settings: Settings = {};
			const base = context.globalState.get<Settings>(BASE) ?? {};
			for (const key of Object.keys(properties)) {
				const value = config.inspect(key)?.globalValue;
				// excludeGlobs.additional on its own makes excludeGlobs look like an object.
				if (value !== undefined && accepts(key, value)) {
					// A plain copy, as the editor hands out proxies.
					settings[key] = JSON.parse(JSON.stringify(value));
				} else if (value === undefined && key in base && isHidden(key, settings)) {
					// Not a reset. What it was last time is the best there is to go by.
					settings[key] = base[key];
				}
			}
			return settings;
		},
		write: async (key, value) => {
			await vscode.workspace.getConfiguration().update(key, value, vscode.ConfigurationTarget.Global);
		},
		accepts,
		knows: key => Object.hasOwn(properties, key),
		base: {
			get: () => context.globalState.get<Settings>(BASE),
			set: async settings => { await context.globalState.update(BASE, settings); },
		},
		choose,
		focused: () => vscode.window.state.focused,
		log: output(),
		warn: text => { void vscode.window.showWarningMessage(`Komit: ${text}`); },
	};
}

/** The editor cannot read excludeGlobs.additional while excludeGlobs, which its name starts with, is set as well. */
function isHidden(key: string, settings: Settings): boolean {
	return Object.keys(settings).some(other => key.startsWith(`${other}.`));
}

function typeOf(value: unknown): string {
	return Array.isArray(value) ? 'array' : typeof value;
}
