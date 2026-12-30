import { h } from '../dom';
import { send, type ProviderState } from '../store';
import { combobox } from './combobox';

/** Chooses a provider's model. `id` tells apart the places it appears in. */
export function modelPicker(p: ProviderState, id: string, disabled = false): HTMLElement {
	if (!p.takesModel) {
		return h('p', { class: 'muted small' }, `Set in ${p.command ?? 'the CLI'} itself. To choose it here, add modelArgs to this provider in settings.json.`);
	}
	return combobox({
		id,
		label: `Model of ${p.label}`,
		value: p.values.model,
		placeholder: p.type === 'cli' ? 'CLI default' : 'Pick a model',
		items: p.catalogue?.models ?? [],
		loading: p.catalogue?.loading,
		problem: p.catalogue?.problem,
		disabled,
		onopen: () => send({ type: 'loadModels', id: p.id }),
		onpick: value => send({ type: 'provider', id: p.id, action: 'field', field: 'model', value }),
	});
}
