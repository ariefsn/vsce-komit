import * as vscode from 'vscode';
import { HttpProvider } from './http';

interface OpenAiResponse {
	choices?: {
		finish_reason?: string;
		message?: { content?: string; reasoning_content?: string; reasoning?: string };
	}[];
}

interface OpenAiModels {
	data?: { id?: string }[];
}

export class OpenAiProvider extends HttpProvider {
	async generate(instruction: string, token: vscode.CancellationToken): Promise<string> {
		const headers: Record<string, string> = { 'content-type': 'application/json' };
		if (this.apiKey) {
			headers.authorization = `Bearer ${this.apiKey}`;
		}

		const { json, details } = await this.request('/chat/completions', {
			method: 'POST',
			headers,
			body: JSON.stringify({
				...this.extraBody,
				model: this.model,
				messages: [{ role: 'user', content: instruction }],
				max_tokens: this.maxTokens,
				// Only when set: strict APIs reject fields they do not know.
				...(this.profile.reasoningEffort ? { reasoning_effort: this.profile.reasoningEffort } : {}),
			}),
		}, token);

		const choice = (json as OpenAiResponse).choices?.[0];
		const text = choice?.message?.content;
		if (!text) {
			const reasoned = Boolean(choice?.message?.reasoning_content || choice?.message?.reasoning);
			throw this.emptyResponse(choice?.finish_reason === 'length' || reasoned, details);
		}
		return text;
	}

	async listModels(): Promise<string[]> {
		const headers: Record<string, string> = {};
		if (this.apiKey) {
			headers.authorization = `Bearer ${this.apiKey}`;
		}

		const source = new vscode.CancellationTokenSource();
		try {
			const { json } = await this.request('/models', { method: 'GET', headers }, source.token);
			return ((json as OpenAiModels).data ?? []).map(m => m.id).filter((id): id is string => Boolean(id)).sort();
		} finally {
			source.dispose();
		}
	}
}
