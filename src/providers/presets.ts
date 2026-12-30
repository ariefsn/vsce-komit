import { spawn } from 'node:child_process';
import type { ProviderProfile } from './types';

/** Built-in profiles offered by the setup QuickPick (§5.1). */
export const CLI_PRESETS: ProviderProfile[] = [
	{ id: 'claude-cli', label: 'Claude Code (subscription)', type: 'cli', command: 'claude', promptArgs: ['-p'] },
	{ id: 'codex-cli', label: 'Codex CLI (subscription)', type: 'cli', command: 'codex', promptArgs: ['exec'] },
	{ id: 'gemini-cli', label: 'Gemini CLI (subscription)', type: 'cli', command: 'gemini', promptArgs: ['-p'] },
	{ id: 'opencode-cli', label: 'OpenCode (subscription)', type: 'cli', command: 'opencode', promptArgs: ['run'] },
];

export const HOSTED_PRESETS: ProviderProfile[] = [
	{ id: 'anthropic', label: 'Anthropic API', type: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-haiku-4-5' },
	{ id: 'openai', label: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1' },
	{ id: 'openrouter', label: 'OpenRouter', type: 'openai', baseUrl: 'https://openrouter.ai/api/v1' },
	{ id: 'groq', label: 'Groq', type: 'openai', baseUrl: 'https://api.groq.com/openai/v1' },
	{ id: 'deepseek', label: 'DeepSeek', type: 'openai', baseUrl: 'https://api.deepseek.com' },
	{ id: 'glm', label: 'GLM (Zhipu)', type: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
	{ id: 'sumopod', label: 'SumoPod', type: 'openai', baseUrl: 'https://ai.sumopod.com/v1' },
	{ id: 'ollama', label: 'Ollama (local)', type: 'openai', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5-coder:7b' },
	{ id: 'lmstudio', label: 'LM Studio (local)', type: 'openai', baseUrl: 'http://localhost:1234/v1' },
];

/** Probes PATH so the setup QuickPick can list CLI agents the user already has. */
export async function detectCliPresets(): Promise<ProviderProfile[]> {
	const found = await Promise.all(CLI_PRESETS.map(async preset => (
		await isOnPath(preset.command!) ? preset : undefined
	)));
	return found.filter((p): p is ProviderProfile => p !== undefined);
}

function isOnPath(command: string): Promise<boolean> {
	return new Promise(resolve => {
		const child = spawn(process.platform === 'win32' ? 'where' : 'which', [command]);
		child.on('error', () => resolve(false));
		child.on('close', code => resolve(code === 0));
	});
}
