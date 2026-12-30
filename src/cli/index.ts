import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type * as vscode from 'vscode';
import { serveMcp } from '../agent/mcp/server';
import { type AgentAction, agentPermission } from '../agent/permission';
import type { Result } from '../agent/protocol';
import { KomitError } from '../core/errors';
import { findBinary } from '../core/exec';
import { systemKeychain } from '../core/keychain';
import { useKeys } from '../core/keys';
import { isPerson, requirePerson } from './caller';
import { fetchCommand, pullCommand, pushCommand, switchCommand, undoCommand } from './commands/branch';
import { commitCommand, messageCommand, stageTracked } from './commands/commit';
import { configCommand } from './commands/config';
import { discardCommand, stashCommand } from './commands/files';
import { graphCommand, tagCommand } from './commands/history';
import { createPrCommand, prCommand } from './commands/pr';
import { providerCommand } from './commands/provider';
import { describeMade, splitCommand } from './commands/split';
import { type Desk, Stopped } from './commands/shared';
import type { MadeCommit } from '../ui/split';
import { bashCompletion, COMPLETION_SETUP, zshCompletion } from './completion';
import { nobody, terminal, throughAgent } from './dialogs';
import { gitApi, useGit } from './git';
import { CliKeys } from './keys';
import { help, readOptions, type Values } from './options';
import { note, result } from './print';
import { editorHas, repositoryRoot, requests } from './requests';
import { inSession } from './session';
import { FileState } from './state';
import { CancellationError, CancellationTokenSource } from './vscode/events';
import { Uri } from './vscode/uri';

declare const KOMIT_VERSION: string;

/** This file is installed as <home>/agent.js, so the home needs no configuration. */
const home = process.env.KOMIT_HOME || dirname(__filename);
const keys = new CliKeys(systemKeychain(home), process.env.KOMIT_API_KEY?.trim());
/** Needs nobody's yes, and changes nothing. */
const READ_ONLY = new Set(['stash list', 'stash show', 'graph', 'tag list']);
const cancelled = new CancellationTokenSource();

async function main(argv: string[]): Promise<void> {
	const { command, args, values } = readOptions(argv);
	if (values.version) {
		return result(KOMIT_VERSION);
	}
	const person = isPerson();
	if (values.help || (!command && !person) || command === 'config' || command === 'provider') {
		return result(command ? help(command) : `Komit ${KOMIT_VERSION}\n\n${help('')}`);
	}
	if (command.startsWith('completion')) {
		return result({ 'completion bash': bashCompletion(), 'completion zsh': zshCompletion() }[command] ?? COMPLETION_SETUP);
	}

	const path = resolve(values.repo ?? '.');
	const [group, action] = command.split(' ');
	if (group === 'config' || group === 'provider') {
		cleanUp();
		return inSession({ home, dialogs: terminal }, () => group === 'config'
			? configCommand(action, args, values.json === true)
			: providerCommand(action, args[0], values));
	}
	const context = await prepare(person);
	if (command === 'mcp') {
		return serveMcp(KOMIT_VERSION, server => {
			const handle = requests(home, context, throughAgent(server));
			return (method, params, signal) =>
				handle(method, { ...params, path: params.draftId ? undefined : resolve(path, params.path ?? '.') }, signal).catch(explained);
		});
	}
	// A draft lives in the editor window that made it, so that one has to finish it.
	if ((!person && !READ_ONLY.has(command)) || values.id) {
		return unattended(command, values, path, context);
	}

	stopOnInterrupt();
	const root = await repositoryRoot(path);
	await inSession({ home, root, dialogs: person ? terminal : nobody }, async () => {
		const api = gitApi();
		const repo = (await api.openRepository!(Uri.file(root) as unknown as vscode.Uri))!;
		const desk: Desk = {
			context, api, repo, json: values.json === true,
			token: cancelled.token as unknown as vscode.CancellationToken,
		};
		switch (group) {
			case 'pull': return pullCommand(desk);
			case 'fetch': return fetchCommand(desk);
			case 'switch': return switchCommand(desk, args[0], values.create);
			case 'stash': return stashCommand(desk, action, args[0], values);
			case 'graph': return graphCommand(desk, values.all === true, values.limit);
			case 'tag': return tagCommand(desk, action, args[0], values);
			case 'discard': return discardCommand(desk, path, args);
		}
		switch (command) {
			case 'message': return messageCommand(desk, values.hint);
			case 'split': return splitCommand(desk, values.hint);
			case 'undo': return undoCommand(desk);
			case 'push': return pushCommand(desk);
			case 'pr': return prCommand(desk, values);
			case 'pr create': return createPrCommand(desk, values);
			default: return commitCommand(desk, { ...values, noHooks: values['no-hooks'] || values['no-verify'] });
		}
	});
}

/** The first Ctrl+C stops the work in hand cleanly, a second one everything at once. */
function stopOnInterrupt(): void {
	process.on('SIGINT', () => {
		if (cancelled.token.isCancellationRequested) {
			process.exit(130);
		}
		cancelled.cancel();
	});
}

/** For whatever Komit starts, or reads. */
function cleanUp(): void {
	useKeys(keys);
	// Neither is for other programs: hooks, editors, agents.
	delete process.env.KOMIT_API_KEY;
	delete process.env.ELECTRON_RUN_AS_NODE;
	// An AI CLI started inside the repository would follow the settings and hooks it finds there.
	process.chdir(homedir());
}

async function prepare(person: boolean): Promise<vscode.ExtensionContext> {
	const git = await findBinary('git');
	if (!git) {
		throw new Error('Git was not found on PATH.');
	}
	useGit(git);
	cleanUp();
	if (person) {
		process.env.GIT_TERMINAL_PROMPT ??= '1';
	}
	const state = new FileState(home);
	return { globalState: state, workspaceState: state } as unknown as vscode.ExtensionContext;
}

/** For scripts and agents: through the editor when it has the repository open, or with what the settings allow. */
async function unattended(command: string, values: Values, path: string, context: vscode.ExtensionContext): Promise<void> {
	const handle = requests(home, context, nobody);
	const print = (answer: Result, text: string | undefined) => {
		// Drafts written here end with this process, so their id is of no use.
		const { draftId, ...rest } = answer;
		const lasting = draftId && !draftId.startsWith('here.') ? draftId : undefined;
		result(values.json ? JSON.stringify(lasting ? answer : rest, null, 2) : text ?? '');
		if (!values.json && lasting) {
			note(`\nDraft: ${lasting}`);
		}
	};

	switch (command) {
		case 'message': {
			const answer = await handle('generateCommit', { path, hint: values.hint });
			return print(answer, answer.message);
		}
		case 'commit': {
			for (const name of ['amend', 'no-hooks', 'no-verify', 'push'] as const) {
				if (values[name]) {
					requirePerson(`--${name}`);
					throw new Error(`--${name} does not work with --id.`);
				}
			}
			if (values.message !== undefined && !values.id) {
				throw new Error('Without a terminal, --message replaces the text of a draft, so it needs --id. Run "komit message" first.');
			}
			if (!values.id) {
				await requireSomeoneToAsk(path, 'commit');
			}
			if (values.all) {
				if (values.id) {
					throw new Error('--all would change what the draft was written for. Leave it out, or leave out --id.');
				}
				const repo = (await gitApi().openRepository!(Uri.file(await repositoryRoot(path)) as unknown as vscode.Uri))!;
				await stageTracked({ api: gitApi(), repo });
			}
			const draftId = values.id ?? (await handle('generateCommit', { path, hint: values.hint })).draftId;
			const answer = await handle('commit', { draftId, message: values.message });
			return print(answer, `Committed ${answer.commit?.slice(0, 7)} on ${answer.branch}\n\n${answer.message}`);
		}
		case 'split': {
			// Only prints, so nobody has to agree.
			if (!values.json) {
				await requireSomeoneToAsk(path, 'commit');
			}
			const proposed = await handle('split', { path, hint: values.hint });
			if (values.json) {
				return print(proposed, undefined);
			}
			const answer = await handle('commit', { draftId: proposed.draftId });
			return print(answer, describeMade(answer.commits as MadeCommit[]));
		}
		case 'pr': {
			const answer = await handle('generatePr', { path, base: values.base });
			return print(answer, `${answer.title}\n\n${answer.body}`);
		}
		case 'pr create': {
			if (!values.id) {
				await requireSomeoneToAsk(path, 'createPr');
			}
			const draftId = values.id ?? (await handle('generatePr', { path, base: values.base })).draftId;
			const answer = await handle('createPr', { draftId, title: values.title, body: values.body, draft: values.draft });
			return print(answer, [answer.note, answer.url].filter(Boolean).join('\n'));
		}
		default:
			return requirePerson(`"komit ${command}"`);
	}
}

/** Finds out before anything is sent to a provider for a commit that could not be made anyway. */
async function requireSomeoneToAsk(path: string, action: AgentAction): Promise<void> {
	if (editorHas(home, path)) {
		return;
	}
	const permission = await inSession({ home, dialogs: nobody }, async () => agentPermission(action));
	if (permission !== 'allow') {
		const what = action === 'commit' ? 'commit' : 'pull request';
		throw new Error(permission === 'never'
			? `A ${what} by an agent or script is turned off (komit.agent.${action} is "never").`
			: `A ${what} needs the user's yes, and there is no terminal or editor to ask in. Ask the user to run "komit${action === 'commit' ? '' : ' pr create'}" in a terminal, or to open the repository in an editor with Komit. Nothing was done.`);
	}
}

function explained(error: unknown): never {
	throw new Error(describe(error));
}

function describe(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	const details = error instanceof KomitError && error.details && process.env.KOMIT_DEBUG ? `\n${error.details}` : '';
	return keys.explain(message) + details;
}

main(process.argv.slice(2)).catch(async error => {
	// Ctrl+C reaches the programs Komit started as well. One of them can end, and look
	// like a failure, just before the signal is noticed here.
	await sleep(100);
	if (error instanceof CancellationError || cancelled.token.isCancellationRequested) {
		note('Cancelled.');
		process.exitCode = 130;
		return;
	}
	note(error instanceof Stopped ? error.message : `komit: ${describe(error)}`);
	process.exitCode = 1;
});
