import * as vscode from 'vscode';

export type ProviderType = 'cli' | 'openai' | 'anthropic';

export const REASONING_EFFORTS = ['low', 'medium', 'high'] as const;
export type ReasoningEffort = typeof REASONING_EFFORTS[number];

export interface ProviderProfile {
	id: string;
	label: string;
	type: ProviderType;
	model?: string;
	/** cli */
	command?: string;
	promptArgs?: string[];
	extraArgs?: string[];
	/** How this CLI takes a model, such as ["--model", "{model}"]. Known CLIs need none. */
	modelArgs?: string[];
	/** openai | anthropic */
	baseUrl?: string;
	/** openai | anthropic: output token budget. Unset falls back to komit.maxOutputTokens. */
	maxTokens?: number;
	/** openai only: sent as `reasoning_effort` when set; unset leaves the model's default. */
	reasoningEffort?: ReasoningEffort;
	/** Cap on the whole commit message. Unset falls back to komit.limits.messageChars; 0 means no limit. */
	messageChars?: number;
}

export interface Provider {
	readonly profile: ProviderProfile;
	/** Human-readable destination, named in the FR-18 privacy notice. */
	readonly destination: string;
	generate(instruction: string, token: vscode.CancellationToken): Promise<string>;
	listModels?(): Promise<string[]>;
}

export interface HttpProviderOptions {
	apiKey: string;
	timeoutMs: number;
	maxTokens: number;
}
