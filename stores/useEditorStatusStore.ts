import { create } from 'zustand';
import type { SaveStatus } from '../components/ui';

// Save state of every open editor, keyed by its tab (leaf) id, so the status
// bar can show one save indicator for the whole workspace instead of each
// editor drawing its own.

interface EditorStatusState {
  statuses: Record<string, SaveStatus>;
}

export const useEditorStatusStore = create<EditorStatusState>(() => ({ statuses: {} }));

/** Called by editors; `null` removes the entry when the editor closes. */
export const reportEditorSaveStatus = (instanceId: string, status: SaveStatus | null) => {
  useEditorStatusStore.setState(state => {
    if (status === null) {
      if (!(instanceId in state.statuses)) return state;
      const statuses = { ...state.statuses };
      delete statuses[instanceId];
      return { statuses };
    }
    if (state.statuses[instanceId] === status) return state;
    return { statuses: { ...state.statuses, [instanceId]: status } };
  });
};

/** True while any open editor holds edits it hasn't handed to the project yet. */
export const useAnyEditorUnsaved = () =>
  useEditorStatusStore(state => Object.values(state.statuses).some(s => s !== 'saved'));
