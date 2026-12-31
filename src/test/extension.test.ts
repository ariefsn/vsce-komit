import * as assert from 'assert';
import * as vscode from 'vscode';

suite('the packaged extension', () => {
	// The other tests run the compiled sources. This one loads the bundle that gets installed.
	test('starts, and registers its commands', async () => {
		const extension = vscode.extensions.getExtension('ariefsn.komit');
		assert.ok(extension);
		assert.match(String(extension.packageJSON.main), /dist\/extension/);
		await extension.activate();
		assert.ok(extension.isActive);
		const commands = await vscode.commands.getCommands(true);
		for (const command of ['komit.openPanel', 'komit.refreshPanel', 'komit.showPr', 'komit.editMaxTokens']) {
			assert.ok(commands.includes(command), command);
		}
	});
});
