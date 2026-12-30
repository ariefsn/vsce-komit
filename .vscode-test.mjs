import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
	files: 'out/test/**/*.test.js',
	// The extension installs its command and shares settings and keys on start.
	// Tests must not touch the real ones.
	env: { KOMIT_HOME: mkdtempSync(join(tmpdir(), 'komit-home-')), KOMIT_KEYCHAIN_SERVICE: 'komit-test', KOMIT_SHARING: 'off' },
	mocha: { timeout: 20_000 },
});
