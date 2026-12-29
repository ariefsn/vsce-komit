import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
	files: 'out/test/**/*.test.js',
	// The extension installs its command on start. Tests must not touch the real one.
	env: { KOMIT_HOME: mkdtempSync(join(tmpdir(), 'komit-home-')) },
	mocha: { timeout: 20_000 },
});
