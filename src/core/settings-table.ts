import { range } from '../generate/prompt/default';

type SettingType = 'boolean' | 'enum' | 'number' | 'string' | 'array' | 'range' | 'command';

export interface Setting {
	key: string;
	label: string;
	group: string;
	type: SettingType;
	values?: string[];
	command?: string;
	/** How the panel shows a setting that the palette opens a command for. */
	form?: { type: 'string' | 'array'; label: string };
	/** Lowest number allowed. 1 when left out. */
	min?: number;
	/** Text that runs over several lines. */
	multiline?: boolean;
	/** Shown below the control in the panel. */
	hint?: string;
	/** Shown instead of the raw value, for things that read badly as JSON. */
	summary?: (value: unknown) => string;
}

export const SETTINGS: Setting[] = [
	{ key: 'conventionalCommits', label: 'Conventional Commits', group: 'Message style', type: 'boolean' },
	{ key: 'commitTypes', label: 'Commit types', group: 'Message style', type: 'array', hint: 'One per line.' },
	{ key: 'bodyStyle', label: 'Body style', group: 'Message style', type: 'enum', values: ['bullets', 'prose', 'none'] },
	{ key: 'scopeSource', label: 'Scope source', group: 'Message style', type: 'enum', values: ['auto', 'ticket', 'path', 'none'], hint: 'auto uses the ticket in the branch name, then the code area.' },
	{ key: 'ticketPattern', label: 'Ticket pattern', group: 'Message style', type: 'string', hint: 'Regular expression that finds a ticket in the branch name.' },
	{ key: 'ticketUppercase', label: 'Uppercase ticket keys', group: 'Message style', type: 'boolean' },
	{ key: 'language', label: 'Language', group: 'Message style', type: 'string' },

	{ key: 'limits.bodyBullets', label: 'Commit body bullets', group: 'Limits', type: 'range', summary: asRange, hint: 'A range like 2-4, or one number.' },
	{ key: 'limits.prSummaryBullets', label: 'PR summary bullets', group: 'Limits', type: 'range', summary: asRange, hint: 'A range like 2-4, or one number.' },
	{ key: 'limits.prChangesBullets', label: 'PR changes bullets', group: 'Limits', type: 'range', summary: asRange, hint: 'A range like 2-4, or one number.' },
	{ key: 'limits.bulletChars', label: 'Bullet length', group: 'Limits', type: 'number', summary: v => `${v} chars`, min: 20 },
	{ key: 'limits.subjectChars', label: 'Subject length', group: 'Limits', type: 'number', summary: v => `${v} chars`, min: 20 },
	{ key: 'limits.messageChars', label: 'Message length', group: 'Limits', type: 'number', summary: v => typeof v === 'number' && v > 0 ? `${v} chars` : 'no limit', min: 0, hint: 'Trailers included. 0 for no limit.' },

	{ key: 'baseBranch', label: 'PR base branch', group: 'Message style', type: 'string', summary: v => String(v || 'auto-detect'), hint: 'Leave empty to detect it.' },

	{ key: 'prompt', label: 'Edit prompt…', group: 'Prompt & signature', type: 'command', command: 'komit.editPrompt', form: { type: 'string', label: 'Prompt' }, summary: v => v ? 'custom' : 'built-in', multiline: true, hint: 'Leave empty for the built-in prompt. A .komit.md in the repository wins over this.' },
	{ key: 'prPrompt', label: 'PR template', group: 'Prompt & signature', type: 'string', summary: v => v ? 'custom' : 'built-in', multiline: true, hint: 'Leave empty for the built-in template.' },
	{ key: 'signature', label: 'Edit signature…', group: 'Prompt & signature', type: 'command', command: 'komit.editSignature', form: { type: 'array', label: 'Signature' }, summary: countOf('trailer'), hint: 'Git trailers, one per line. {{branch}} and {{ticket}} are filled in.' },

	{ key: 'activeProvider', label: 'Provider…', group: 'Provider', type: 'command', command: 'komit.selectProvider', summary: v => String(v || 'not set') },
	{ key: '', label: 'Model…', group: 'Provider', type: 'command', command: 'komit.selectModel' },
	{ key: 'providers', label: 'Manage providers…', group: 'Provider', type: 'command', command: 'komit.manageProviders', summary: countOf('provider') },
	{ key: 'maxOutputTokens', label: 'Max output tokens (default)', group: 'Provider', type: 'number', summary: v => `${v} tokens`, min: 64 },

	{ key: 'excludeGlobs', label: 'Excluded paths', group: 'Diff', type: 'array', summary: countOf('pattern'), hint: 'Never sent to a provider. One pattern per line.' },
	{ key: 'excludeGlobs.additional', label: 'Extra exclusions', group: 'Diff', type: 'array', summary: countOf('pattern'), hint: 'Added to the list above.' },
	{ key: 'includeGlobs', label: 'Re-included paths', group: 'Diff', type: 'array', summary: countOf('pattern'), hint: 'Sent even though the lists above match.' },
	{ key: 'recentCommitCount', label: 'Recent commits sent', group: 'Diff', type: 'number', min: 0 },
	{ key: 'maxDiffBytes', label: 'Max diff size', group: 'Diff', type: 'number', summary: v => `${v} bytes` },
	{ key: 'maxPrDiffBytes', label: 'Max PR diff size', group: 'Diff', type: 'number', summary: v => `${v} bytes` },
	{ key: 'timeoutSeconds', label: 'Timeout', group: 'Diff', type: 'number', summary: v => `${v}s` },

	{ key: 'overwriteExistingMessage', label: 'Overwrite existing message', group: 'Behaviour', type: 'boolean' },
	{ key: 'privacyNotice', label: 'Privacy notice', group: 'Behaviour', type: 'enum', values: ['once', 'always', 'never'] },

	{ key: 'panel.fileView', label: 'Changed files in the panel', group: 'Behaviour', type: 'enum', values: ['tree', 'list'] },

	{ key: 'agent.commit', label: 'Commits by agents', group: 'AI agents', type: 'enum', values: ['ask', 'allow', 'never'] },
	{ key: 'agent.createPr', label: 'Pull requests by agents', group: 'AI agents', type: 'enum', values: ['ask', 'allow', 'never'] },
	{ key: '', label: 'Connect AI agents…', group: 'AI agents', type: 'command', command: 'komit.connectAgents' },
];

/** The settings the panel shows as a form. Providers and agent permissions have a place of their own. */
export const FORM_SETTINGS: Setting[] = SETTINGS
	.filter(s => (s.type !== 'command' || s.form) && !s.key.startsWith('agent.'))
	.map(s => ({ ...s, ...s.form }));

export function asRange(value: unknown): string {
	return Array.isArray(value) ? range(value as number[]) : 'not set';
}

function countOf(noun: string) {
	return (value: unknown) => {
		const n = Array.isArray(value) ? value.length : 0;
		return n === 0 ? 'none' : `${n} ${noun}${n === 1 ? '' : 's'}`;
	};
}

export function describe(value: unknown): string {
	if (typeof value === 'boolean') {
		return value ? 'On' : 'Off';
	}
	if (Array.isArray(value)) {
		return value.length ? `${value.slice(0, 3).join(', ')}${value.length > 3 ? ` +${value.length - 3}` : ''}` : 'none';
	}
	return value === undefined || value === '' ? 'not set' : String(value);
}
