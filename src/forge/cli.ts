import { KomitError } from '../core/errors';
import { exec } from '../core/exec';
import type { ForgeKind, PrPlan } from './types';

export const CLI: Record<ForgeKind, string> = { github: 'gh', gitlab: 'glab' };
export const NAME: Record<ForgeKind, string> = { github: 'GitHub', gitlab: 'GitLab' };

export const nounFor = (kind: ForgeKind) => kind === 'gitlab' ? 'MR' as const : 'PR' as const;

/** Neither CLI may stop to ask something: there is no terminal to answer in. */
export const QUIET: NodeJS.ProcessEnv = {
	GH_PROMPT_DISABLED: '1',
	GH_NO_UPDATE_NOTIFIER: '1',
	GLAB_NO_PROMPT: '1',
	GLAB_CHECK_UPDATE: 'false',
	NO_COLOR: '1',
};

export async function loggedIn(cli: string, host: string): Promise<boolean> {
	return (await exec(cli, ['auth', 'status', '--hostname', host], { env: QUIET, timeoutMs: 15_000 })).code === 0;
}

/** Both CLIs accept the full address, which keeps self-hosted servers unambiguous. */
export function repoArg({ kind, location }: PrPlan['forge']): string {
	return kind === 'github' ? `${location.host}/${location.path}` : `https://${location.host}/${location.path}`;
}

export function cliError(forge: PrPlan['forge'], text: string): KomitError {
	const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
	return new KomitError(`${CLI[forge.kind]} failed: ${lines[0] ?? 'no details given'}`, [], lines.length > 1 ? text.trim() : undefined);
}
