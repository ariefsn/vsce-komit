import type { GitRepository } from './api';
import { toPathspecs } from './pathspec';
import { runGit } from './run';

export interface StagedContext {
	stat: string;
	diff: string;
	truncated: boolean;
	recentCommits: string[];
	branch: string;
}

export async function collectContext(
	gitPath: string,
	repo: GitRepository,
	options: { excludeGlobs: string[]; includeGlobs: string[]; maxDiffBytes: number; recentCommitCount: number; from?: 'staged' | 'all' },
): Promise<StagedContext> {
	const cwd = repo.rootUri.fsPath;
	const pathspecs = toPathspecs(options.excludeGlobs);
	// 'all' also covers what is not staged, but no new files: git diff never shows those.
	const from = options.from === 'all' ? 'HEAD' : '--cached';

	// Git pathspec has no re-include, and an exclusion always beats a positive
	// pathspec for the same path. So includeGlobs needs its own pass, which gets
	// concatenated. That is what keeps .env out while .env.example still goes.
	const included = options.includeGlobs.filter(g => g.trim());
	const includeSpecs = included.map(g => `:(glob)${g.trim()}`);
	const extra = (args: string[]) => includeSpecs.length
		? runGit(gitPath, cwd, [...args, '--', ...includeSpecs]).catch(() => '')
		: Promise.resolve('');

	const [stat, rawDiff, extraStat, extraDiff, log, branch] = await Promise.all([
		runGit(gitPath, cwd, ['diff', from, '--stat', '--', ...pathspecs]),
		runGit(gitPath, cwd, ['diff', from, '--no-color', '--', ...pathspecs]),
		extra(['diff', from, '--stat']),
		extra(['diff', from, '--no-color']),
		options.recentCommitCount > 0
			? runGit(gitPath, cwd, ['log', '-n', String(options.recentCommitCount), '--format=%s']).catch(() => '')
			: Promise.resolve(''),
		runGit(gitPath, cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => ''),
	]);

	const merged = join(rawDiff, extraDiff);
	const truncated = Buffer.byteLength(merged, 'utf8') > options.maxDiffBytes;
	const diff = truncated
		? Buffer.from(merged, 'utf8').subarray(0, options.maxDiffBytes).toString('utf8')
		: merged;

	return {
		stat: join(stat, extraStat).trim(),
		diff: diff.trim(),
		truncated,
		recentCommits: log.split('\n').map(l => l.trim()).filter(Boolean),
		branch: branch.trim(),
	};
}

export interface BranchContext {
	base: string;
	commits: string[];
	stat: string;
	diff: string;
	truncated: boolean;
	branch: string;
}

export async function collectBranchContext(
	gitPath: string,
	repo: GitRepository,
	base: string,
	options: { excludeGlobs: string[]; includeGlobs: string[]; maxDiffBytes: number },
): Promise<BranchContext> {
	const cwd = repo.rootUri.fsPath;
	const pathspecs = toPathspecs(options.excludeGlobs);

	const included = options.includeGlobs.filter(g => g.trim()).map(g => `:(glob)${g.trim()}`);
	const extra = (args: string[]) => included.length
		? runGit(gitPath, cwd, [...args, '--', ...included]).catch(() => '')
		: Promise.resolve('');

	// Three dots: diff from the merge-base, so this shows only what the branch
	// changed. Two dots would fold in whatever landed on the base meanwhile.
	const range = `${base}...HEAD`;

	const [log, stat, rawDiff, extraStat, extraDiff, branch] = await Promise.all([
		runGit(gitPath, cwd, ['log', `${base}..HEAD`, '--format=%s%n%b%n--']).catch(() => ''),
		runGit(gitPath, cwd, ['diff', range, '--stat', '--', ...pathspecs]),
		runGit(gitPath, cwd, ['diff', range, '--no-color', '--', ...pathspecs]),
		extra(['diff', range, '--stat']),
		extra(['diff', range, '--no-color']),
		runGit(gitPath, cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => ''),
	]);

	const merged = join(rawDiff, extraDiff);
	const truncated = Buffer.byteLength(merged, 'utf8') > options.maxDiffBytes;

	return {
		base,
		commits: log.split('\n--\n').map(c => c.trim()).filter(Boolean),
		stat: join(stat, extraStat).trim(),
		diff: truncated
			? Buffer.from(merged, 'utf8').subarray(0, options.maxDiffBytes).toString('utf8')
			: merged.trim(),
		truncated,
		branch: branch.trim(),
	};
}

function join(primary: string, extra: string): string {
	const a = primary.trimEnd();
	const b = extra.trim();
	if (!b) {
		return primary;
	}
	return a ? `${a}\n${b}\n` : `${b}\n`;
}
