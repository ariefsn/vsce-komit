import { type AgentStatus, findAgents } from '../agent/connect/agents';

/** The agents on this machine. Looked up when the Settings tab is opened, because it reads several files. */
export class AgentStore {
	private agents: AgentStatus[] | undefined;
	private loading = false;

	constructor(private readonly update: () => void) { }

	find(id: string): AgentStatus | undefined {
		return this.agents?.find(a => a.agent.id === id);
	}

	async load(): Promise<void> {
		this.agents = await findAgents();
	}

	describe(visible: boolean) {
		if (visible && !this.agents && !this.loading) {
			this.loading = true;
			this.load().catch(() => { this.agents = []; }).finally(() => {
				this.loading = false;
				this.update();
			});
		}
		return this.agents?.map(a => ({ id: a.agent.id, label: a.agent.label, connected: a.connected }));
	}
}
