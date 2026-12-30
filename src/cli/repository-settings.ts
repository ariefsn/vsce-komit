import { join } from 'node:path';
import { parse, type ParseError } from 'jsonc-parser';
import { readIfThere } from '../core/files';
import type { Settings } from '../core/shared-config';
import { noteOnce } from './print';

const words = (pattern: RegExp) => (value: unknown) =>
	(Array.isArray(value) ? value : [value]).every(v => typeof v === 'string' && pattern.test(v));
const anything = () => true;

/**
 * What a repository may decide about its messages. A terminal has no Workspace
 * Trust, so nothing here can choose where changes are sent, run a program, or
 * put sentences into the prompt.
 */
const ALLOWED: Record<string, (value: unknown) => boolean> = {
	'komit.conventionalCommits': anything,
	'komit.commitTypes': words(/^[\w-]{1,30}$/),
	'komit.bodyStyle': anything,
	'komit.scopeSource': anything,
	'komit.ticketPattern': anything,
	'komit.ticketUppercase': anything,
	'komit.language': words(/^[\p{L}\p{M} ()-]{1,40}$/u),
	'komit.signature': anything,
	'komit.baseBranch': anything,
	'komit.excludeGlobs.additional': anything,
	'komit.limits.bodyBullets': anything,
	'komit.limits.prSummaryBullets': anything,
	'komit.limits.prChangesBullets': anything,
	'komit.limits.bulletChars': anything,
	'komit.limits.subjectChars': anything,
	'komit.limits.messageChars': anything,
};

/** The Komit settings in .vscode/settings.json that are safe to follow anywhere. */
export function repositorySettings(root: string): Settings {
	const path = join(root, '.vscode', 'settings.json');
	let text: string | undefined;
	try {
		text = readIfThere(path);
	} catch { /* a folder, or not readable */ }
	if (!text) {
		return {};
	}
	const errors: ParseError[] = [];
	const found: unknown = parse(text, errors, { allowTrailingComma: true });
	if (errors.length || typeof found !== 'object' || found === null || Array.isArray(found)) {
		noteOnce(`Ignored ${path}: it is not valid JSON.`);
		return {};
	}

	const settings: Settings = {};
	const ignored: string[] = [];
	for (const [key, value] of Object.entries(found)) {
		if (Object.hasOwn(ALLOWED, key) && ALLOWED[key](value)) {
			settings[key] = value;
		} else if (key.startsWith('komit.')) {
			ignored.push(key);
		}
	}
	if (ignored.length) {
		noteOnce(`Ignored ${ignored.join(', ')} in .vscode/settings.json: outside the editor, a repository cannot set that.`);
	}
	return settings;
}
