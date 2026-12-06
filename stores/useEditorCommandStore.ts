import type React from 'react';
import { useEffect, useRef } from 'react';
import { create } from 'zustand';

// Each open editor tells the app what it can do: commands for the command
// palette and the keyboard shortcuts it handles, for the help dialog. The app
// shows the set registered by the active tab's editor.

export interface EditorCommand {
  id: string;
  label: string;
  /** Shown in the palette, e.g. "N" or "Ctrl Shift L". */
  hotkey?: string;
  icon?: React.ComponentType<{ className?: string }>;
  run: () => void;
}

export interface EditorShortcut {
  keys: string;
  desc: string;
}

export interface EditorCommandSet {
  /** Palette group and help heading, e.g. "Task list". */
  title: string;
  commands: EditorCommand[];
  shortcuts: EditorShortcut[];
}

interface EditorCommandState {
  sets: Record<string, EditorCommandSet>;
}

export const useEditorCommandStore = create<EditorCommandState>(() => ({ sets: {} }));

const register = (instanceId: string, set: EditorCommandSet) =>
  useEditorCommandStore.setState(s => ({ sets: { ...s.sets, [instanceId]: set } }));

const unregister = (instanceId: string) =>
  useEditorCommandStore.setState(s => {
    if (!(instanceId in s.sets)) return s;
    const { [instanceId]: _gone, ...rest } = s.sets;
    return { sets: rest };
  });

/** Shortcuts every editor built on useEditorDocument handles. */
export const COMMON_EDITOR_SHORTCUTS: EditorShortcut[] = [
  { keys: 'Ctrl + S', desc: 'Save now' },
  { keys: 'Ctrl + Z', desc: 'Undo' },
  { keys: 'Ctrl + Y', desc: 'Redo (Ctrl + Shift + Z also works)' },
];

/**
 * Registers this editor's commands and shortcuts while it is mounted.
 * Re-registers only when the list itself changes (ids, labels, hotkeys);
 * each command runs the latest version of its function.
 */
export function useEditorCommands(
  instanceId: string | undefined,
  title: string,
  commands: EditorCommand[],
  shortcuts: EditorShortcut[] = [],
) {
  const latest = useRef(commands);
  latest.current = commands;
  const signature = JSON.stringify([title, commands.map(c => [c.id, c.label, c.hotkey ?? '']), shortcuts]);
  useEffect(() => {
    if (!instanceId) return;
    register(instanceId, {
      title,
      shortcuts,
      commands: latest.current.map(command => ({
        ...command,
        run: () => latest.current.find(c => c.id === command.id)?.run(),
      })),
    });
    // The signature stands for title, commands and shortcuts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId, signature]);
  useEffect(() => () => { if (instanceId) unregister(instanceId); }, [instanceId]);
}
