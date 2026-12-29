import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { call } from '../client';
import type { Params } from '../protocol';
import { TOOLS } from './tools';

/** Often enough to stop a client giving up while the user reads the confirmation. */
const PROGRESS_MS = 10_000;

export async function serveMcp(home: string, version: string): Promise<void> {
	const server = new Server({ name: 'komit', title: 'Komit', version }, {
		capabilities: { tools: {} },
		instructions: 'Komit writes commit messages and pull requests in the user\'s own style. When the user asks for a commit: stage the files, call komit_generate_commit, show the message, then call komit_commit. For a pull request: komit_generate_pr, show it, then komit_create_pr. Only commit or create a pull request when the user asked for it. Do not add your own credit or trailer lines; the user configures those in Komit.',
	});

	// An agent Komit itself started to write a message gets no tools, or it could
	// call Komit in a circle.
	const tools = process.env.KOMIT_NESTED ? [] : TOOLS;

	server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools.map(t => t.tool) }));

	server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
		const found = tools.find(t => t.tool.name === request.params.name);
		if (!found) {
			return failure(`Unknown tool ${request.params.name}.`);
		}

		const progressToken = request.params._meta?.progressToken;
		let progress = 0;
		const timer = progressToken === undefined ? undefined : setInterval(() => {
			extra.sendNotification({
				method: 'notifications/progress',
				params: { progressToken, progress: ++progress, message: 'Waiting for Komit' },
			}).catch(() => { /* the client has gone */ });
		}, PROGRESS_MS);

		try {
			const { repoPath, ...rest } = readArguments(request.params.arguments);
			const result = await call(home, found.method, { ...rest, path: repoPath }, extra.signal);
			return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
		} catch (error) {
			return failure(error instanceof Error ? error.message : String(error));
		} finally {
			clearInterval(timer);
		}
	});

	await server.connect(new StdioServerTransport());
}

type Arguments = Omit<Params, 'path'> & { repoPath?: string };

/** Keeps only known fields of the right type; a model can send anything. */
function readArguments(raw: Record<string, unknown> | undefined): Arguments {
	const out: Record<string, unknown> = {};
	for (const key of ['repoPath', 'draftId', 'hint', 'message', 'base', 'title', 'body']) {
		if (typeof raw?.[key] === 'string') {
			out[key] = raw[key];
		}
	}
	if (typeof raw?.draft === 'boolean') {
		out.draft = raw.draft;
	}
	return out as Arguments;
}

function failure(text: string) {
	return { isError: true, content: [{ type: 'text' as const, text }] };
}
