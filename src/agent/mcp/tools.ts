import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Method } from '../protocol';

const REPO_PATH = {
	type: 'string',
	description: 'Absolute path of the repository, or any folder inside it. Defaults to the folder the server was started in.',
} as const;

interface KomitTool {
	method: Method;
	tool: Tool;
}

export const TOOLS: KomitTool[] = [
	{
		method: 'generateCommit',
		tool: {
			name: 'komit_generate_commit',
			title: 'Write commit message',
			description: 'Write a commit message for the staged changes, following the repository\'s conventions and the user\'s Komit settings. Stage exactly the files for this commit with git add first. Commits nothing. Returns the message and a draftId: show the message to the user, then pass the draftId to komit_commit.',
			inputSchema: {
				type: 'object',
				properties: {
					repoPath: REPO_PATH,
					hint: { type: 'string', description: 'Why the change was made, when the diff alone does not say.' },
				},
			},
			annotations: { readOnlyHint: true, openWorldHint: true },
		},
	},
	{
		method: 'commit',
		tool: {
			name: 'komit_commit',
			title: 'Commit staged changes',
			description: 'Commit the staged changes with a message from komit_generate_commit. Use this instead of git commit. The user is asked to confirm in their editor, so the call can take a while; if they decline, do not commit another way. Fails if the staged changes differ from those the message was written for.',
			inputSchema: {
				type: 'object',
				properties: {
					draftId: { type: 'string', description: 'The draftId from komit_generate_commit.' },
					message: { type: 'string', description: 'Full replacement message. Only when the user asked for a change. Add no Co-authored-by or "Generated with" line: the user sets trailers in Komit, and others are removed.' },
				},
				required: ['draftId'],
			},
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
	},
	{
		method: 'generatePr',
		tool: {
			name: 'komit_generate_pr',
			title: 'Write PR description',
			description: 'Write a pull request (or GitLab merge request) title and description from the commits on the current branch. Creates nothing. Returns the title, the body and a draftId for komit_create_pr. Works for any host.',
			inputSchema: {
				type: 'object',
				properties: {
					repoPath: REPO_PATH,
					base: { type: 'string', description: 'Branch to merge into, such as main. Detected when left out.' },
				},
			},
			annotations: { readOnlyHint: true, openWorldHint: true },
		},
	},
	{
		method: 'createPr',
		tool: {
			name: 'komit_create_pr',
			title: 'Create PR or MR',
			description: 'Open a GitHub pull request or GitLab merge request from a komit_generate_pr draft, using the user\'s gh or glab. Pushes the branch first if needed. The user is asked to confirm in their editor; if they decline, do not push or create it another way. If this fails because gh or glab is missing, give the user the title and body to paste.',
			inputSchema: {
				type: 'object',
				properties: {
					draftId: { type: 'string', description: 'The draftId from komit_generate_pr.' },
					title: { type: 'string', description: 'Replacement title. Only when the user asked for a change.' },
					body: { type: 'string', description: 'Replacement description, Markdown. Only when the user asked for a change.' },
					draft: { type: 'boolean', description: 'Open it as a draft.' },
				},
				required: ['draftId'],
			},
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
		},
	},
];
