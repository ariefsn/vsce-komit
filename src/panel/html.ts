import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

declare const KOMIT_BUILD: string | undefined;

/** The page around the panel. It may load its own script and stylesheet, and the file icons of the editor. */
export function panelHtml(webview: vscode.Webview, assets: vscode.Uri): string {
	const nonce = randomBytes(16).toString('hex');
	const uri = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(assets, name)).toString();
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; img-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri('webview.css')}">
<title>Komit</title>
</head>
<body data-build="${typeof KOMIT_BUILD === 'string' ? KOMIT_BUILD : ''}">
<div id="app"><p class="loading">Loading Komit…</p></div>
<script nonce="${nonce}" src="${uri('webview.js')}"></script>
</body>
</html>`;
}
