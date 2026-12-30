import * as vscode from 'vscode';
import { diffFilters, messageChars, signature, styleOptions, ticketFor } from '../core/config';
import { KomitError } from '../core/errors';
import type { GitAPI, GitRepository } from '../git/api';
import { toPathspecs } from '../git/pathspec';
import { runGit } from '../git/run';
import { matchingFiles, splitDiffs, type SplitFile, type SplitSource } from '../git/split';
import type { Provider } from '../providers/types';
import { finish } from './commit';
import { normalize } from './normalize';
import { buildStyleRules } from './prompt/default';
import { render, type TemplateVars } from './prompt/render';
import { customPrompt } from './prompt/resolve';
import { appendSignature } from './signature';

export interface SplitCommit {
	id: number;
	message: string;
	/** Paths of files in the source. */
	files: string[];
}

export interface SplitPlan {
	source: SplitSource;
	commits: SplitCommit[];
	/** Files that no commit has: excluded from what a provider may see, or overlooked by it. They stay uncommitted. */
	left: string[];
}

const MAX_FILES = 300;

let ids = 0;
export const newCommit = (message: string, files: string[]): SplitCommit => ({ id: ++ids, message, files });

/** Divides the changes into commits. Commits nothing. */
export async function writeSplit(
	api: GitAPI, repo: GitRepository, source: SplitSource, provider: Provider, token: vscode.CancellationToken, hint = '',
): Promise<SplitPlan | undefined> {
	const gitPath = api.git.path;
	const cwd = repo.rootUri.fsPath;
	const { excludeGlobs, includeGlobs } = diffFilters();
	const included = includeGlobs.filter(g => g.trim()).map(g => `:(glob)${g.trim()}`);
	const visible = await matchingFiles(gitPath, cwd, source, toPathspecs(excludeGlobs));
	const again = included.length ? await matchingFiles(gitPath, cwd, source, included) : new Set<string>();
	// A repository inside this one is only added by accident.
	const files = source.files.filter(f => (visible.has(f.path) || again.has(f.path)) && !(f.letter === 'A' && f.entries[0].mode === '160000'));
	if (files.length < 2) {
		throw new KomitError(files.length || !source.files.length
			? `There ${files.length ? 'is only one file' : 'are no changes'} to commit, so there is nothing to split.`
			: 'Every changed file is excluded by komit.excludeGlobs, so there is nothing to describe.');
	}
	if (files.length > MAX_FILES) {
		throw new KomitError(`${files.length} files are too many to divide at once. Stage up to ${MAX_FILES} of them and try again.`);
	}

	const { instruction, vars, budget } = await buildPrompt(api, repo, source, files, provider, hint);
	for (let attempt = 0; attempt < 2; attempt++) {
		if (token.isCancellationRequested) {
			return undefined;
		}
		const answer = await provider.generate(attempt
			? `${instruction}\nYour previous reply was not the JSON object described above. Reply with that object only.\n` : instruction, token);
		if (token.isCancellationRequested) {
			return undefined;
		}
		const groups = readAnswer(answer, files);
		if (groups) {
			const commits = groups.map(g => newCommit(finish(g.message, budget, vars), g.files));
			const taken = new Set(commits.flatMap(c => c.files));
			return { source, commits, left: source.files.map(f => f.path).filter(path => !taken.has(path)) };
		}
	}
	throw new KomitError(`${provider.destination} did not return commits that Komit can read. Try again, or use another model.`);
}

async function buildPrompt(api: GitAPI, repo: GitRepository, source: SplitSource, files: SplitFile[], provider: Provider, hint: string) {
	const config = vscode.workspace.getConfiguration('komit');
	const root = repo.rootUri;
	const count = config.get<number>('recentCommitCount') ?? 10;
	const recent = count > 0 && source.head
		? (await runGit(api.git.path, root.fsPath, ['log', '-n', String(count), '--format=%s']).catch(() => '')).split('\n').filter(Boolean) : [];
	const vars: TemplateVars = {
		diff: '(shown below)', stat: '(shown below)', recentCommits: recent.map(s => `- ${s}`).join('\n') || '(no previous commits)',
		branch: source.branch || '(unknown)', userHint: hint.trim() || '(nothing typed yet)',
		language: config.get<string>('language') ?? 'English', styleRules: '', ticket: ticketFor(source.branch) ?? '',
	};
	const limit = messageChars(provider.profile, root);
	const budget = limit > 0 ? limit - appendSignature('', signature(), vars).length : undefined;
	vars.styleRules = buildStyleRules(styleOptions(source.branch, root, budget), true);
	const own = await customPrompt(root);

	const diffs = await splitDiffs(api.git.path, root.fsPath, source);
	const shown = fairShares(files.map(f => diffs[source.files.indexOf(f)]), config.get<number>('maxDiffBytes') ?? 60000);
	const instruction = `Divide the changes below into git commits that each do one thing, and write a message for each.

- Put changes together that belong together: a feature with its tests, documentation and settings.
- Use as few commits as make sense. One is fine when everything serves the same purpose.
- Order them so that each builds on the ones before it.
- Every file goes in exactly one commit, by its number. A file cannot be divided.

Rules for every single message:
${own ? render(own, vars) : `${vars.styleRules}\n- Write in ${vars.language}.`}

Recent commits, for tone and vocabulary:
${vars.recentCommits}

Branch: ${vars.branch}

What the author says about the changes:
${vars.userHint}

Files:
${files.map((f, i) => `${i + 1}. ${f.letter} ${f.from ? `${f.from} -> ` : ''}${f.path}`).join('\n')}

Diffs:
${files.map((f, i) => `### File ${i + 1}: ${f.path}\n${shown[i]}`).join('\n')}

Whatever the rules above say about the output, reply with one JSON object and nothing else:
{"commits": [{"files": [1, 2], "message": "subject\\n\\nbody"}]}
`;
	return { instruction, vars, budget };
}

/** Cuts the longest texts until all of them fit together, so one large file does not hide the others. */
export function fairShares(texts: string[], budget: number): string[] {
	const sizes = texts.map(t => Buffer.byteLength(t));
	let left = budget;
	let share = 0;
	[...sizes].sort((a, b) => a - b).forEach((size, i) => {
		share = Math.max(share, Math.floor(left / (sizes.length - i)));
		left -= Math.min(size, Math.floor(left / (sizes.length - i)));
	});
	return texts.map((text, i) => sizes[i] <= share ? text
		: `${Buffer.from(text).subarray(0, share).toString('utf8')}\n[Cut here. The file has more changes.]\n`);
}

/** Undefined when there is nothing usable in it. */
export function readAnswer(answer: string, files: SplitFile[]): { message: string; files: string[] }[] | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
	} catch {
		return undefined;
	}
	const list = (parsed as { commits?: unknown } | null)?.commits;
	if (!Array.isArray(list)) {
		return undefined;
	}
	const free = new Set(files.map(f => f.path));
	const groups = list.flatMap((item: { files?: unknown; message?: unknown } | null) => {
		const message = typeof item?.message === 'string' ? normalize(item.message) : '';
		if (!message || !Array.isArray(item?.files)) {
			return [];
		}
		const paths = item.files.flatMap(f => {
			const path = typeof f === 'string' && free.has(f) ? f : files[Number(f) - 1]?.path;
			// The first commit that names a file keeps it.
			return path !== undefined && free.delete(path) ? [path] : [];
		});
		return paths.length ? [{ message, files: paths }] : [];
	});
	return groups.length ? groups : undefined;
}
