import * as vscode from 'vscode';

export type FileView = 'tree' | 'list';

export function fileView(): FileView {
	return vscode.workspace.getConfiguration('komit').get<string>('panel.fileView') === 'list' ? 'list' : 'tree';
}

export async function setFileView(value: string | undefined): Promise<void> {
	if (value !== 'tree' && value !== 'list') {
		return;
	}
	const config = vscode.workspace.getConfiguration('komit');
	// A workspace value hides the user one, so changing only the latter would do nothing.
	const target = config.inspect('panel.fileView')?.workspaceValue === undefined
		? vscode.ConfigurationTarget.Global
		: vscode.ConfigurationTarget.Workspace;
	await config.update('panel.fileView', value, target);
}
