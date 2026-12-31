import * as vscode from 'vscode';
import {
	type BodyStyle,
	DEFAULT_COMMIT_TYPES,
	type Limits,
	type ScopeSource,
	type StyleOptions,
} from '../generate/prompt/default';
import { DEFAULT_MAX_TOKENS } from '../providers/http';
import type { ProviderProfile } from '../providers/types';
import { DEFAULT_TICKET_PATTERN, extractTicket } from './ticket';

export type PrivacyNotice = 'once' | 'always' | 'never';

/** Pass the repository root so workspace and folder settings apply to it. */
function config(scope?: vscode.Uri) {
	return vscode.workspace.getConfiguration('komit', scope);
}

function counts(key: string, fallback: number[], scope?: vscode.Uri): number[] {
	const value = config(scope).get<number[]>(key);
	return Array.isArray(value) && value.length && value.every(n => Number.isFinite(n) && n > 0)
		? value
		: fallback;
}

export function limits(scope?: vscode.Uri): Limits {
	return {
		bodyBullets: counts('limits.bodyBullets', [2, 4], scope),
		prSummaryBullets: counts('limits.prSummaryBullets', [1, 2], scope),
		prChangesBullets: counts('limits.prChangesBullets', [3, 6], scope),
		bulletChars: config(scope).get<number>('limits.bulletChars') ?? 120,
		subjectChars: config(scope).get<number>('limits.subjectChars') ?? 72,
	};
}

/**
 * @param messageBudget Characters the model may use for the whole message, once
 * the signature has been set aside. Omit for no limit.
 */
export function styleOptions(branch = '', scope?: vscode.Uri, messageBudget?: number): StyleOptions {
	const types = config(scope).get<string[]>('commitTypes');

	return {
		conventionalCommits: config(scope).get<boolean>('conventionalCommits') ?? true,
		commitTypes: types?.length ? types : DEFAULT_COMMIT_TYPES,
		bodyStyle: config(scope).get<BodyStyle>('bodyStyle') ?? 'bullets',
		scopeSource: config(scope).get<ScopeSource>('scopeSource') ?? 'auto',
		limits: limits(scope),
		ticket: ticketFor(branch),
		messageBudget,
	};
}

function positiveInt(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

/** The profile's own budget first, then komit.maxOutputTokens, then 512. */
export function maxOutputTokens(profile: ProviderProfile, scope?: vscode.Uri): number {
	return positiveInt(profile.maxTokens)
		?? positiveInt(config(scope).get<number>('maxOutputTokens'))
		?? DEFAULT_MAX_TOKENS;
}

/** The global komit.maxOutputTokens, for showing what an unset profile falls back to. */
export function defaultMaxOutputTokens(scope?: vscode.Uri): number {
	return positiveInt(config(scope).get<number>('maxOutputTokens')) ?? DEFAULT_MAX_TOKENS;
}

const isLimit = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/**
 * The cap on the whole commit message, signature included. What the workspace
 * says wins, as the length is a rule of the repository. Then the profile's own
 * value, then the user's. 0 means no limit in each of them.
 */
export function messageChars(profile: ProviderProfile | undefined, scope?: vscode.Uri): number {
	return firstLimit(workspaceMessageChars(scope), profile?.messageChars, defaultMessageChars(scope));
}

export function firstLimit(...values: unknown[]): number {
	return values.find(isLimit) ?? 0;
}

/** The limit this workspace sets for itself, if it does. */
export function workspaceMessageChars(scope?: vscode.Uri): number | undefined {
	const found = config(scope).inspect<number>('limits.messageChars');
	return [found?.workspaceFolderValue, found?.workspaceValue].find(isLimit);
}

export function defaultMessageChars(scope?: vscode.Uri): number {
	return positiveInt(config(scope).get<number>('limits.messageChars')) ?? 0;
}

/** Which files may be sent to a provider. */
export function diffFilters(): { excludeGlobs: string[]; includeGlobs: string[] } {
	// With only excludeGlobs.additional set, the editor returns an object that holds it in place of the list.
	const listed = config().get<unknown>('excludeGlobs');
	return {
		excludeGlobs: [
			...(Array.isArray(listed) ? listed as string[] : config().inspect<string[]>('excludeGlobs')?.defaultValue ?? []),
			...(config().get<string[]>('excludeGlobs.additional') ?? []),
		],
		includeGlobs: config().get<string[]>('includeGlobs') ?? [],
	};
}

export function ticketFor(branch: string): string | undefined {
	return extractTicket(
		branch,
		config().get<string>('ticketPattern') || DEFAULT_TICKET_PATTERN,
		config().get<boolean>('ticketUppercase') ?? true,
	);
}

export function signature(): string[] {
	return (config().get<string[]>('signature') ?? [])
		.map(line => line.trim())
		.filter(Boolean);
}

export function privacyNotice(): PrivacyNotice {
	return config().get<PrivacyNotice>('privacyNotice') ?? 'once';
}

export function providerTimeoutMs(): number {
	return (vscode.workspace.getConfiguration('komit').get<number>('timeoutSeconds') ?? 90) * 1000;
}
