import * as vscode from 'vscode';
import { HttpProvider } from './http';

interface AnthropicResponse {
	stop_reason?: string;
	content?: { type?: string; text?: string }[];
}

export class AnthropicProvider extends HttpProvider {
	async generate(instruction: string, token: vscode.CancellationToken): Promise<string> {
		const { json, details } = await this.request('/v1/messages', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'x-api-key': this.apiKey,
				'anthropic-version': '2023-06-01',
			},
			body: JSON.stringify({
				...this.extraBody,
				model: this.model,
				max_tokens: this.maxTokens,
				messages: [{ role: 'user', content: instruction }],
			}),
		}, token);

		const response = json as AnthropicResponse;
		const text = response.content?.find(block => block.type === 'text')?.text;
		if (!text) {
			throw this.emptyResponse(response.stop_reason === 'max_tokens', details);
		}
		return text;
	}
}
