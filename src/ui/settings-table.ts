import { range } from '../generate/prompt/default';

type SettingType = 'boolean' | 'enum' | 'number' | 'string' | 'array' | 'range' | 'command';

export interface Setting {
	key: string;
	label: string;
	group: string;
	type: SettingType;
	values?: string[];
	command?: string;
	/** Shown instead of the raw value, for things that read badly as JSON. */
	summary?: (value: unknown) => string;
}

export const SETTINGS: Setting[] = [
	{ key: 'conventionalCommits', label: 'Conventional Commits', group: 'Message style', type: 'boolean' },
	{ key: 'commitTypes', label: 'Commit types', group: 'Message style', type: 'array' },
	{ key: 'bodyStyle', label: 'Body style', group: 'Message style', type: 'enum', values: ['bullets', 'prose', 'none'] },
	{ key: 'scopeSource', label: 'Scope source', group: 'Message style', type: 'enum', values: ['auto', 'ticket', 'path', 'none'] },
	{ key: 'ticketPattern', label: 'Ticket pattern', group: 'Message style', type: 'string' },
	{ key: 'ticketUppercase', label: 'Uppercase ticket keys', group: 'Message style', type: 'boolean' },
	{ key: 'language', label: 'Language', group: 'Message style', type: 'string' },

	{ key: 'limits.bodyBullets', label: 'Commit body bullets', group: 'Limits', type: 'range', summary: asRange },
	{ key: 'limits.prSummaryBullets', label: 'PR summary bullets', group: 'Limits', type: 'range', summary: asRange },
	{ key: 'limits.prChangesBullets', label: 'PR changes bullets', group: 'Limits', type: 'range', summary: asRange },
	{ key: 'limits.bulletChars', label: 'Bullet length', group: 'Limits', type: 'number', summary: v => `${v} chars` },
	{ key: 'limits.subjectChars', label: 'Subject length', group: 'Limits', type: 'number', summary: v => `${v} chars` },
	{ key: 'limits.messageChars', label: 'Message length', group: 'Limits', type: 'number', summary: v => typeof v === 'number' && v > 0 ? `${v} chars` : 'no limit' },

	{ key: 'baseBranch', label: 'PR base branch', group: 'Message style', type: 'string', summary: v => String(v || 'auto-detect') },

	{ key: 'prompt', label: 'Edit prompt…', group: 'Prompt & signature', type: 'command', command: 'komit.editPrompt', summary: v => v ? 'custom' : 'built-in' },
	{ key: 'prPrompt', label: 'PR template', group: 'Prompt & signature', type: 'string', summary: v => v ? 'custom' : 'built-in' },
	{ key: 'signature', label: 'Edit signature…', group: 'Prompt & signature', type: 'command', command: 'komit.editSignature', summary: countOf('trailer') },

	{ key: 'activeProvider', label: 'Provider…', group: 'Provider', type: 'command', command: 'komit.selectProvider', summary: v => String(v || 'not set') },
	{ key: '', label: 'Model…', group: 'Provider', type: 'command', command: 'komit.selectModel' },
	{ key: 'providers', label: 'Manage providers…', group: 'Provider', type: 'command', command: 'komit.manageProviders', summary: countOf('provider') },
	{ key: 'maxOutputTokens', label: 'Max output tokens (default)', group: 'Provider', type: 'number', summary: v => `${v} tokens` },

	{ key: 'excludeGlobs', label: 'Excluded paths', group: 'Diff', type: 'array', summary: countOf('pattern') },
	{ key: 'excludeGlobs.additional', label: 'Extra exclusions', group: 'Diff', type: 'array', summary: countOf('pattern') },
	{ key: 'includeGlobs', label: 'Re-included paths', group: 'Diff', type: 'array', summary: countOf('pattern') },
	{ key: 'recentCommitCount', label: 'Recent commits sent', group: 'Diff', type: 'number' },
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
