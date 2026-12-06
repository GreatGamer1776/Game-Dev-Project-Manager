import React from 'react';
import { Modal } from './ui';
import type { EditorCommandSet } from '../stores/useEditorCommandStore';

interface HelpModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The open editor's own shortcuts, listed first. */
  editor?: EditorCommandSet;
}

/** Every global shortcut, shared by this modal and Settings → Hotkeys. */
export const SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: 'Ctrl + O', desc: 'Quick switcher — open a file or project (Ctrl + K also works)' },
  { keys: 'Ctrl + P', desc: 'Command palette' },
  { keys: 'Alt + N', desc: 'New document (Ctrl + N where the browser allows it)' },
  { keys: 'F2', desc: 'Rename the current file' },
  { keys: 'Ctrl + Shift + F', desc: 'Search in all files' },
  { keys: 'Ctrl + \\', desc: 'Toggle left sidebar' },
  { keys: 'Ctrl + Shift + \\', desc: 'Toggle right sidebar (outline, links, file info)' },
  { keys: 'Ctrl + Alt + ←', desc: 'Navigate back in the current tab' },
  { keys: 'Ctrl + Alt + →', desc: 'Navigate forward in the current tab' },
  { keys: 'Ctrl + Alt + \\', desc: 'Split the current pane to the right' },
  { keys: 'Ctrl + Alt + ↓', desc: 'Focus the next pane (↑ for the previous one)' },
  { keys: 'Ctrl + Alt + click', desc: 'Open a file to the right (from the sidebar)' },
  { keys: 'Ctrl + G', desc: 'Open graph view' },
  { keys: 'Alt + D', desc: "Open today's daily note" },
  { keys: 'Alt + C', desc: 'Open the world codex' },
  { keys: 'Ctrl + ,', desc: 'Open settings' },
  { keys: 'Ctrl + B', desc: 'Bold (inside documents)' },
  { keys: 'Ctrl + I', desc: 'Italic (inside documents)' },
  { keys: 'Ctrl + K', desc: 'Insert link (inside documents)' },
  { keys: 'Ctrl + L', desc: 'Toggle task checkbox (inside documents)' },
  { keys: 'Ctrl + Shift + H', desc: 'Highlight (inside documents)' },
  { keys: 'Ctrl + F', desc: 'Find and replace in the document (inside documents)' },
  { keys: 'Ctrl + S', desc: 'Save now (inside editors)' },
  { keys: 'Ctrl + Z', desc: 'Undo (inside editors)' },
  { keys: 'Ctrl + Y', desc: 'Redo (inside editors)' },
];

const ShortcutList: React.FC<{ shortcuts: { keys: string; desc: string }[] }> = ({ shortcuts }) => (
  <div className="divide-y divide-border rounded-lg border border-border">
    {shortcuts.map(({ keys, desc }) => (
      <div key={`${keys}-${desc}`} className="flex items-center gap-4 px-3 py-2">
        <span className="flex w-40 shrink-0 flex-wrap gap-1">
          {keys.split(' + ').map(k => <kbd key={k} className="kbd h-5 px-1.5">{k}</kbd>)}
        </span>
        <span className="text-[0.8125rem] text-muted">{desc}</span>
      </div>
    ))}
  </div>
);

const HelpModal: React.FC<HelpModalProps> = ({ isOpen, onClose, editor }) => (
  <Modal open={isOpen} onClose={onClose} title="Keyboard shortcuts" size="lg">
    {editor && editor.shortcuts.length > 0 && (
      <section className="mb-5">
        <h3 className="mb-2 text-[0.8125rem] font-medium text-content">In this {editor.title.toLowerCase()}</h3>
        <ShortcutList shortcuts={editor.shortcuts} />
      </section>
    )}
    <section>
      {editor && editor.shortcuts.length > 0 && <h3 className="mb-2 text-[0.8125rem] font-medium text-content">Everywhere</h3>}
      {/* With an editor open, its own list above covers the in-editor keys. */}
      <ShortcutList shortcuts={editor && editor.shortcuts.length > 0 ? SHORTCUTS.filter(s => !/\(inside (documents|editors)\)/.test(s.desc)) : SHORTCUTS} />
    </section>
  </Modal>
);

export default HelpModal;
