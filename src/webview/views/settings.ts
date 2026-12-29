import type { AgentAction } from '../../agent/permission';
import { button, h, select } from '../dom';
import { act, type State } from '../store';

const PERMISSIONS = [['ask', 'Ask me in the editor'], ['allow', 'Allow without asking'], ['never', 'Never']] as const;

export function settingsView(state: State) {
	const command = (label: string, value: string) => button(label, { type: 'command', value }, { class: 'secondary' });
	const permission = (field: AgentAction, label: string) => h('div', { class: 'field' },
		h('label', { for: `agent-${field}` }, label),
		select([...PERMISSIONS], state.agent[field],
			value => act({ type: 'agentPermission', field, value }), { id: `agent-${field}` }));
	return [
		h('h2', {}, 'AI agents'),
		state.trusted
			? h('p', { class: 'muted small' }, 'Let Claude Code, Codex and other agents write messages, commit and open pull requests through Komit.')
			: h('p', { class: 'note' }, 'Agents cannot use Komit in this window until you trust the folder. ',
				button('Manage trust', { type: 'command', value: 'workbench.trust.manage' }, { class: 'link' })),
		command('Connect AI agents', 'komit.connectAgents'),
		permission('commit', 'When an agent wants to commit'),
		permission('createPr', 'When an agent wants to create a PR or MR'),
		h('h2', {}, 'Messages'),
		command('Edit prompt', 'komit.editPrompt'),
		command('Edit signature', 'komit.editSignature'),
		h('h2', {}, 'Everything else'),
		command('Configure', 'komit.configure'),
		command('Open settings', 'komit.openSettings'),
	];
}
