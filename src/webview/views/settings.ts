import type { AgentAction } from '../../agent/permission';
import { settingField, type SettingState } from '../components/setting-field';
import { button, chevron, h, select } from '../dom';
import { act, closedByDefault, isOpened, toggle, type State } from '../store';

const PERMISSIONS = [['ask', 'Ask me in the editor'], ['allow', 'Allow without asking'], ['never', 'Never']] as const;

export function settingsView(state: State) {
	return [
		agentCard(state),
		state.hasWorkspace && h('div', { class: 'field' }, h('label', { for: 'scope' }, 'Settings below apply to'),
			select([['user', 'All my projects'], ['workspace', 'This workspace only']], state.settingScope,
				value => act({ type: 'settingScope', value }), { id: 'scope' })),
		...groups(state.settings ?? []),
		button('Install the terminal command', { type: 'command', value: 'komit.installCommand' }, { class: 'secondary', title: 'Makes komit work in every terminal' }),
		button('Open settings', { type: 'command', value: 'komit.openSettings' }, { class: 'secondary' }),
		h('div', { class: 'row' },
			button('Show Git output', { type: 'command', value: 'git.showOutput' }, { class: 'secondary grow', title: 'What the editor ran, and what git said' }),
			button('Show Komit output', { type: 'command', value: 'komit.showOutput' }, { class: 'secondary grow', title: 'Errors in full, and what was synced' })),
	];
}

function agentCard(state: State): HTMLElement {
	const permission = (field: AgentAction, label: string) => h('div', { class: 'field' },
		h('label', { for: `agent-${field}` }, label),
		select([...PERMISSIONS], state.agent[field],
			value => act({ type: 'agentPermission', field, value }), { id: `agent-${field}` }));
	return h('section', { class: 'card' },
		h('div', { class: 'row head' }, h('h2', { class: 'grow' }, 'AI agents')),
		h('div', { class: 'details' },
			state.trusted
				? h('p', { class: 'muted small' }, 'Let Claude Code, Codex and other agents write messages, commit and open pull requests through Komit.')
				: h('p', { class: 'note' }, 'Agents cannot use Komit in this window until you trust the folder. ',
					button('Manage trust', { type: 'command', value: 'workbench.trust.manage' }, { class: 'link' })),
			state.agents
				? h('ul', { class: 'agents' }, state.agents.map(a => h('li', { class: 'row' },
					h('span', { class: 'grow' }, a.label, a.connected && h('span', { class: 'badge' }, 'Connected')),
					button(a.connected ? 'Disconnect' : 'Connect', { type: 'connectAgent', id: a.id }, {
						class: 'link', 'aria-label': `${a.connected ? 'Disconnect' : 'Connect'} ${a.label}`,
					}))))
				: h('p', { class: 'muted small' }, 'Looking for agents…'),
			h('div', { class: 'field' }, h('span', { class: 'label' }, 'Another agent'),
				h('div', { class: 'row' },
					button('Copy MCP setup', { type: 'copyAgentSetup', value: 'mcp' }, { class: 'secondary grow', title: 'JSON for agents that support MCP servers' }),
					button('Copy instructions', { type: 'copyAgentSetup', value: 'cli' }, { class: 'secondary grow', title: 'For AGENTS.md or a rules file, when the agent has no MCP' }))),
			permission('commit', 'When an agent wants to commit'),
			permission('createPr', 'When an agent wants to create a PR or MR')));
}

/** One card per group, closed until opened, so the tab stays short. */
function groups(settings: SettingState[]): HTMLElement[] {
	return [...new Set(settings.map(s => s.group))].map(group => {
		const key = `settings|${group}`;
		const open = isOpened(key);
		return h('section', { class: 'card' },
			h('div', { class: 'row head' }, h('h2', { class: 'grow' }, h('button', {
				type: 'button', class: 'toggle', id: key, 'aria-expanded': String(open), onclick: () => toggle(closedByDefault(key)),
			}, chevron(open), group))),
			open && h('div', { class: 'details' }, settings.filter(s => s.group === group).flatMap(s => [settingField(s), extra(s.key)])));
	});
}

function extra(key: string): HTMLElement | false {
	switch (key) {
		case 'prompt':
			return button('Open .komit.md', { type: 'repoPrompt' }, { class: 'secondary', title: 'A prompt for everyone who works on this repository. Created if there is none.' });
		case 'signature':
			return button('Add me as co-author', { type: 'addCoauthor' }, { class: 'secondary', title: 'Uses your name and email from git' });
		default:
			return false;
	}
}
