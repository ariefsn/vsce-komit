import { gitApi } from '../git';
import { readTrusted } from '../trust';
import { getConfiguration } from './configuration';
import { Uri } from './uri';

/**
 * Stands in for the editor's API in agent.js, so that the command line runs the
 * very same code as the panel. esbuild puts this file in the place of 'vscode'.
 * It has only what that code uses.
 */

export { CancellationError, CancellationTokenSource, Disposable, EventEmitter } from './events';
export { Uri };
export { window } from './window';

export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 };
export const ProgressLocation = { SourceControl: 1, Window: 10, Notification: 15 };
export const QuickPickItemKind = { Separator: -1, Default: 0 };

export const workspace = {
	getConfiguration,
	/** What a repository can influence is limited in configuration.ts and trust.ts instead. */
	isTrusted: true,
	workspaceFolders: undefined,
	textDocuments: [],
	fs: { readFile: (uri: Uri) => readTrusted(uri.fsPath) },
	openTextDocument: async ({ content }: { content: string }) => ({ text: content }),
	asRelativePath: (uri: Uri) => uri.fsPath,
};

export const extensions = {
	getExtension: (id: string) => id === 'vscode.git'
		? { isActive: true, exports: { enabled: true, getAPI: () => gitApi() } }
		: undefined,
};

export const commands = { executeCommand: async () => undefined };
export const env = {};
