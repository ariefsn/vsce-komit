import { newCommit, type SplitPlan } from '../generate/split';

const COMMIT = /^=== commit\b.*$/i;
const LEFT = /^=== not in any commit\b.*$/i;
const FILES = /^--- files\b.*$/i;

const HELP = `# Change the messages, move files between commits, or put whole commits in another
# order. Join two by moving all files of one to the other. A commit without files is
# dropped, and files under "not in any commit" stay uncommitted.
`;

/** As it is, unless a line cannot hold it that way. */
const writePath = (path: string) => /^["\s]|\s$|[\x00-\x1f]/.test(path) ? JSON.stringify(path) : path;

function readPath(line: string): string {
	try {
		return line.startsWith('"') ? JSON.parse(line) as string : line;
	} catch {
		return line;
	}
}

/** A plan as text to edit. */
export function writePlan({ commits, left }: Pick<SplitPlan, 'commits' | 'left'>): string {
	return `${HELP}\n${commits.map(({ message, files }) =>
		`=== commit ===\n${message}\n\n--- files ---\n${files.map(writePath).join('\n')}\n`).join('\n')}
=== not in any commit ===
${left.map(writePath).join('\n')}`;
}

/** Reads it back. Throws with what is wrong, for the user to correct. */
export function readPlan(text: string, plan: SplitPlan): SplitPlan {
	const free = new Set(plan.source.files.map(f => f.path));
	const commits: { message: string[]; files: string[] }[] = [];
	const left: string[] = [];
	/** Where the next line goes. What comes before the first heading is a comment. */
	let place: 'nowhere' | 'message' | 'files' | 'left' = 'nowhere';
	for (const line of text.split('\n')) {
		if (COMMIT.test(line)) {
			commits.push({ message: [], files: [] });
			place = 'message';
		} else if (LEFT.test(line)) {
			place = 'left';
		} else if (FILES.test(line) && place === 'message') {
			place = 'files';
		} else if (place === 'message') {
			commits[commits.length - 1].message.push(line);
		} else if (place !== 'nowhere' && line.trim()) {
			const path = readPath(line.trim());
			if (!free.delete(path)) {
				throw new Error(plan.source.files.some(f => f.path === path) ? `${path} is there twice.` : `${path} is not one of the changed files.`);
			}
			(place === 'left' ? left : commits[commits.length - 1].files).push(path);
		}
	}
	const kept = commits.filter(c => c.files.length).map(({ message, files }) => newCommit(message.join('\n').trim(), files));
	if (!kept.length) {
		throw new Error('There is no commit with files in it.');
	}
	const silent = kept.findIndex(c => !c.message);
	if (silent >= 0) {
		throw new Error(`The commit with ${kept[silent].files[0]} has no message.`);
	}
	// A line that was deleted must not take a change with it unnoticed.
	return { source: plan.source, commits: kept, left: [...left, ...free] };
}
