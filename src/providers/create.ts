import * as vscode from 'vscode';
import { maxOutputTokens } from '../core/config';
import { KomitError, MANAGE_TRUST, SELECT_PROVIDER } from '../core/errors';
import { AnthropicProvider } from './anthropic';
import { CliProvider } from './cli';
import { OpenAiProvider } from './openai';
import { secretKey } from './profiles';
import type { Provider, ProviderProfile } from './types';

export async function createProvider(
	profile: ProviderProfile,
	secrets: vscode.SecretStorage,
	timeoutMs: number,
	scope?: vscode.Uri,
): Promise<Provider> {
	if (profile.type === 'cli') {
		// FR-19: a repository must never be able to choose a binary to run.
		if (!vscode.workspace.isTrusted) {
			throw new KomitError(
				`"${profile.label}" runs a program, which is blocked in an untrusted workspace. Trust this folder, or switch to an API provider.`,
				[MANAGE_TRUST, SELECT_PROVIDER],
			);
		}
		return new CliProvider(profile, timeoutMs);
	}

	const apiKey = await secrets.get(secretKey(profile.id)) ?? '';
	const maxTokens = maxOutputTokens(profile, scope);
	return profile.type === 'anthropic'
		? new AnthropicProvider(profile, apiKey, timeoutMs, maxTokens)
		: new OpenAiProvider(profile, apiKey, timeoutMs, maxTokens);
}
