import { basename } from 'node:path';
import type { ProviderProfile } from './types';

const PLACEHOLDER = '{model}';

/** How each CLI takes a model. Gemini reads the word after -p as the prompt, so its flag goes first. */
const KNOWN: Record<string, { args: string[]; first?: boolean; suggestions?: string[] }> = {
	claude: { args: ['--model', PLACEHOLDER], suggestions: ['haiku', 'sonnet', 'opus'] },
	codex: { args: ['-m', PLACEHOLDER] },
	gemini: { args: ['-m', PLACEHOLDER], first: true },
	opencode: { args: ['-m', PLACEHOLDER] },
};

const nameOf = (command = '') => basename(command.replace(/\\/g, '/')).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();

const known = (profile: ProviderProfile) => KNOWN[nameOf(profile.command)] as typeof KNOWN[string] | undefined;

/** False for a CLI Komit knows no model option for, unless the profile spells one out in modelArgs. */
export function takesModel(profile: ProviderProfile): boolean {
	return profile.type !== 'cli' || Boolean(profile.modelArgs?.length || known(profile));
}

export function suggestedModels(profile: ProviderProfile): string[] {
	return known(profile)?.suggestions ?? [];
}

/** The arguments a run needs, before the prompt arrives on stdin. */
export function cliArgs(profile: ProviderProfile): string[] {
	const prompt = profile.promptArgs ?? [];
	const extra = profile.extraArgs ?? [];
	const option = known(profile);
	const template = profile.modelArgs ?? option?.args ?? [];

	// Someone who already passes a model by hand keeps that one.
	const given = extra.some(arg => /^(-m|--model)(=|$)/.test(arg));
	const model = profile.model && !given
		? template.map(arg => arg.replaceAll(PLACEHOLDER, profile.model!))
		: [];
	return option?.first ? [...model, ...prompt, ...extra] : [...prompt, ...model, ...extra];
}
