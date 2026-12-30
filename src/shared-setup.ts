import * as vscode from 'vscode';
import { editorSettings } from './core/editor-settings';
import { output } from './core/errors';
import { systemKeychain } from './core/keychain';
import { EditorKeys, useKeys } from './core/keys';
import { komitHome } from './core/paths';
import { SettingsSync } from './core/settings-sync';
import { usesApiKey } from './providers/fields';
import { getProfiles } from './providers/profiles';
import { chooseConfig } from './ui/choose-config';

/** Shares settings and API keys with the other editors on this machine. Returns before that is done. */
export function startSharing(context: vscode.ExtensionContext): void {
	// In a remote window this runs on another machine than the settings and keys are on.
	const remote = Boolean(vscode.env.remoteName);
	const home = komitHome();
	const keys = new EditorKeys(context.secrets, context.globalState, remote ? undefined : systemKeychain(home), output());
	useKeys(keys);
	context.subscriptions.push(keys);
	// Tests change the settings of the editor they run in, and must not have them put back.
	if (remote || process.env.KOMIT_SHARING === 'off') {
		return;
	}

	const sync = new SettingsSync(home, editorSettings(context, chooseConfig), kept => {
		const ids = getProfiles().filter(p => usesApiKey(p.type)).map(p => p.id);
		keys.share(ids, kept === 'editor').catch(error => output().warn(`API keys stay in this editor. ${(error as Error).message}`));
	});
	context.subscriptions.push(
		sync,
		vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('komit')) {
				sync.soon();
			}
		}),
		// Catches what a file watcher missed, and keys that another editor changed.
		vscode.window.onDidChangeWindowState(({ focused }) => {
			if (focused) {
				sync.soon();
				keys.refresh();
			}
		}),
	);
	sync.start().catch(error => output().warn(`Settings are not shared. ${(error as Error).message}`));
}
