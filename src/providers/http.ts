import * as vscode from 'vscode';
import { type ErrorAction, KomitError, SELECT_MODEL, SELECT_PROVIDER } from '../core/errors';
import type { Provider, ProviderProfile } from './types';

export const DEFAULT_MAX_TOKENS = 512;

/** Enough to read any error or completion body without flooding the output panel. */
const MAX_DETAIL_BYTES = 20_000;

interface RequestInfo {
	method: string;
	url: string;
}

interface HttpResult {
	json: unknown;
	details: string;
}

/** Shared request plumbing for the HTTP-based provider classes. */
export abstract class HttpProvider implements Provider {
	constructor(
		readonly profile: ProviderProfile,
		protected readonly apiKey: string,
		protected readonly timeoutMs: number,
		protected readonly maxTokens: number = DEFAULT_MAX_TOKENS,
	) { }

	get destination(): string {
		try {
			return new URL(this.baseUrl).host;
		} catch {
			return this.baseUrl;
		}
	}

	protected get baseUrl(): string {
		const url = this.profile.baseUrl;
		if (!url) {
			throw new KomitError(`Provider "${this.profile.label}" has no base URL configured.`, [SELECT_PROVIDER]);
		}
		return url.replace(/\/+$/, '');
	}

	/** A profile can be saved before a model is picked, but it cannot be used. */
	protected get model(): string {
		if (!this.profile.model) {
			throw new KomitError(`Pick a model for ${this.profile.label} first.`, [SELECT_MODEL]);
		}
		return this.profile.model;
	}

	/** Goes in before the fields Komit sets, which therefore always win. */
	protected get extraBody(): Record<string, unknown> {
		const extra: unknown = this.profile.extraBody;
		// By hand in settings.json it can be anything.
		return typeof extra === 'object' && extra !== null && !Array.isArray(extra) ? extra as Record<string, unknown> : {};
	}

	abstract generate(instruction: string, token: vscode.CancellationToken): Promise<string>;

	protected async request(path: string, init: RequestInit, token: vscode.CancellationToken): Promise<HttpResult> {
		const info: RequestInfo = { method: init.method ?? 'GET', url: `${this.baseUrl}${path}` };
		const controller = new AbortController();
		const subscription = token.onCancellationRequested(() => controller.abort());
		const timer = setTimeout(() => controller.abort(), this.timeoutMs);

		let response: Response;
		let body: string;
		try {
			response = await fetch(info.url, { ...init, signal: controller.signal });
			body = await response.text();
		} catch (err) {
			if (token.isCancellationRequested) {
				throw new vscode.CancellationError();
			}
			if (err instanceof Error && err.name === 'AbortError') {
				throw new KomitError(
					`${this.destination} did not respond within ${Math.round(this.timeoutMs / 1000)}s. Change komit.timeoutSeconds to allow longer.`,
					[],
					this.details(info, undefined, `Timed out after ${this.timeoutMs} ms.`),
				);
			}
			throw new KomitError(
				`Could not reach ${this.destination}: ${err instanceof Error ? err.message : String(err)}`,
				[],
				this.details(info, undefined, describeCause(err)),
			);
		} finally {
			clearTimeout(timer);
			subscription.dispose();
		}

		const details = this.details(info, response.status, body);

		if (!response.ok) {
			throw this.describeFailure(response.status, body, details);
		}

		try {
			return { json: JSON.parse(body), details };
		} catch {
			throw new KomitError(`${this.destination} returned a response that is not JSON.`, [], details);
		}
	}

	/** Request line, model, status and raw body. Never the API key, headers or prompt. */
	private details(info: RequestInfo, status: number | undefined, body: string): string {
		let pretty = body;
		try {
			pretty = JSON.stringify(JSON.parse(body), null, 2);
		} catch {
			// Not JSON: show it as it came.
		}
		if (pretty.length > MAX_DETAIL_BYTES) {
			pretty = `${pretty.slice(0, MAX_DETAIL_BYTES)}\n… [truncated, ${pretty.length - MAX_DETAIL_BYTES} more characters]`;
		}

		return [
			`${info.method} ${info.url}`,
			`Provider: ${this.profile.label}`,
			`Model: ${this.profile.model ?? '(not set)'}`,
			`Max tokens: ${this.maxTokens}`,
			...(this.profile.reasoningEffort ? [`Reasoning effort: ${this.profile.reasoningEffort}`] : []),
			// Only the names, as a value can be private.
			...(Object.keys(this.extraBody).length ? [`Extra body: ${Object.keys(this.extraBody).join(', ')}`] : []),
			status === undefined ? 'Status: (no response)' : `Status: ${status}`,
			'',
			pretty || '(empty body)',
		].join('\n');
	}

	private describeFailure(status: number, body: string, details: string): KomitError {
		const detail = body.slice(0, 300).trim();

		switch (status) {
			case 401:
			case 403:
				return new KomitError(
					`${this.destination} rejected the API key. Re-enter it for "${this.profile.label}".`,
					[SELECT_PROVIDER],
					details,
				);
			case 404:
				return new KomitError(
					`${this.destination} does not know the model "${this.profile.model}". Pick a different one.`,
					[SELECT_MODEL],
					details,
				);
			case 429:
				return new KomitError(`${this.destination} is rate limiting this key. Wait and try again.`, [], details);
			default: {
				const effortHint = this.profile.reasoningEffort
					? ` If this API does not accept reasoning_effort, clear Reasoning effort for "${this.profile.label}" in Manage Providers.`
					: '';
				const extraHint = Object.keys(this.extraBody).length
					? ` Extra body of "${this.profile.label}" is sent along, which this API may not accept.`
					: '';
				return new KomitError(`${this.destination} returned ${status}. ${detail}${effortHint}${extraHint}`, [], details);
			}
		}
	}

	/** Only OpenAI-compatible profiles can send reasoning_effort. */
	private get lowerEffortHint(): string {
		return this.profile.type === 'openai' && this.profile.reasoningEffort !== 'low'
			? ', or set its Reasoning effort to low'
			: '';
	}

	private get raiseMaxTokens(): ErrorAction {
		return { title: 'Raise Max Tokens', command: 'komit.editMaxTokens', args: [this.profile.id] };
	}

	/** An empty answer, explained when the model ran out of tokens first. */
	protected emptyResponse(ranOutOfTokens: boolean, details: string): KomitError {
		return new KomitError(
			ranOutOfTokens
				? `${this.destination} used all ${this.maxTokens} output tokens before writing an answer (the model may be spending them on reasoning). Raise max tokens for "${this.profile.label}" in Manage Providers, or komit.maxOutputTokens${this.lowerEffortHint}.`
				: `${this.destination} returned an empty response.`,
			ranOutOfTokens ? [this.raiseMaxTokens] : [],
			details,
		);
	}
}

function describeCause(err: unknown): string {
	if (!(err instanceof Error)) {
		return String(err);
	}
	// Node's fetch reports "fetch failed" and keeps the real reason (DNS, TLS,
	// connection refused) on `cause`.
	const cause = (err as { cause?: unknown }).cause;
	const reason = cause instanceof Error ? `${cause.name}: ${cause.message}` : cause ? String(cause) : '';
	return reason ? `${err.message}\nCause: ${reason}` : err.message;
}
