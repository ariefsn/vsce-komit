import type * as vscode from 'vscode';
import { exec, findBinary } from '../core/exec';
import { suggestedModels } from './cli-model';
import { createProvider } from './create';
import type { ProviderProfile } from './types';

const TIMEOUT_MS = 15_000;

/** The models a provider offers. Empty when it has no catalogue; throws when asking for it failed. */
export async function listModels(profile: ProviderProfile, secrets: vscode.SecretStorage): Promise<string[]> {
	if (profile.type === 'cli') {
		return /(^|[\\/])opencode(\.\w+)?$/i.test(profile.command ?? '')
			? listOpenCodeModels(profile.command!)
			: suggestedModels(profile);
	}
	const provider = await createProvider(profile, secrets, TIMEOUT_MS);
	return await provider.listModels?.() ?? [];
}

/** Prints one provider/model per line. */
async function listOpenCodeModels(command: string): Promise<string[]> {
	const { code, stdout } = await exec(await findBinary(command) ?? command, ['models'], { timeoutMs: TIMEOUT_MS });
	return code === 0 ? stdout.split('\n').map(l => l.trim()).filter(l => /^\S+\/\S+$/.test(l)) : [];
}
