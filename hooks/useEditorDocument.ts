import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useUndoRedo } from './useUndoRedo';
import type { SaveStatus } from '../components/ui';
import { reportEditorSaveStatus } from '../stores/useEditorStatusStore';

const SAVE_DEBOUNCE_MS = 300;

/** Attribute App puts on the element wrapping each open editor (value: the tab's leaf id). */
export const EDITOR_INSTANCE_ATTR = 'data-editor-instance';

/** True while the user is typing into a field, so single-key shortcuts must stay out of the way. */
export const isTypingTarget = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
};

/**
 * Whether a key event belongs to the editor `instanceId`. With split panes
 * several editors listen on `window`; a key belongs to the editor that
 * contains the focused element, or, when nothing is focused, to the editor of
 * the active pane. Keys pressed in sidebars, dialogs, or another pane are not
 * this editor's.
 */
export const ownsKeyEvent = (e: Event, instanceId?: string, isActive?: boolean): boolean => {
  const target = e.target as HTMLElement | null;
  if (!instanceId) return isActive !== false;
  const owner = target?.closest?.(`[${EDITOR_INSTANCE_ATTR}]`);
  if (owner) return owner.getAttribute(EDITOR_INSTANCE_ATTR) === instanceId;
  return isActive !== false && (!target || target === document.body || target === document.documentElement);
};

const toJson = (value: unknown): string => {
  if (typeof value === 'string') return `s:${value}`;
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
};

export interface EditorDocumentOptions<T> {
  /**
   * The file's current stored content (the editor's `initialContent` prop).
   * When it changes from elsewhere (the same file in another pane, a rename
   * rewriting [[links]], another editor adding an item) and this editor has
   * no unsaved edits, the editor takes the new content. Requires `parse`.
   */
  content?: unknown;
  /** Stored content → editor data. */
  parse?: (raw: unknown) => T;
  /** Editor data → stored content. Defaults to the data itself. */
  serialize?: (data: T) => unknown;
  /** The tab (leaf) id; scopes keyboard shortcuts to this editor. */
  instanceId?: string;
  /** Whether this editor's pane is the active one. */
  isActive?: boolean;
  /** Set false when the editor handles Ctrl+Z / Ctrl+Y / Ctrl+S itself. */
  keys?: boolean;
  /** Runs after content from elsewhere replaced the data. */
  onExternalChange?: (next: T) => void;
}

export interface EditorDocument<T> {
  data: T;
  /** Applies a change. `batch` folds rapid edits (typing) into one undo step. */
  update: (fn: (current: T) => T, options?: { batch?: boolean }) => void;
  /** Like `update`, for code written against useState: takes a value or an updater. */
  set: (next: T | ((current: T) => T)) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  saveStatus: SaveStatus;
  flushSave: () => void;
  /** Latest data, readable from callbacks without re-binding. */
  dataRef: MutableRefObject<T>;
}

/**
 * State plumbing shared by the structured editors: debounced saves through
 * `onSave`, undo/redo history, Ctrl+S / Ctrl+Z / Ctrl+Y scoped to this
 * editor, live pick-up of changes made elsewhere, and a final save when the
 * editor unmounts.
 */
export function useEditorDocument<T>(
  initial: () => T,
  onSave: (data: any) => void,
  options: EditorDocumentOptions<T> = {},
): EditorDocument<T> {
  const [data, setData] = useState<T>(initial);
  const dataRef = useRef(data);
  const history = useUndoRedo<T>(data);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');

  const historyTimer = useRef<number | null>(null);
  const saveTimer = useRef<number | null>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  /** Content as last written by (or received into) this editor. */
  const lastStoredRef = useRef<unknown>(options.content);
  const lastStoredJsonRef = useRef<string | null>(null);

  const setStatus = useCallback((status: SaveStatus) => {
    setSaveStatus(status);
    if (optionsRef.current.instanceId) reportEditorSaveStatus(optionsRef.current.instanceId, status);
  }, []);

  const flushSave = useCallback(() => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const { serialize } = optionsRef.current;
    const out = serialize ? serialize(dataRef.current) : dataRef.current;
    lastStoredRef.current = out;
    lastStoredJsonRef.current = null;
    onSaveRef.current(out);
    setStatus('saved');
  }, [setStatus]);

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(flushSave, SAVE_DEBOUNCE_MS);
    setStatus('unsaved');
  }, [flushSave, setStatus]);

  const update = useCallback((fn: (current: T) => T, { batch = false } = {}) => {
    const next = fn(dataRef.current);
    if (next === dataRef.current) return;
    dataRef.current = next;
    setData(next);
    if (historyTimer.current) window.clearTimeout(historyTimer.current);
    historyTimer.current = window.setTimeout(() => {
      historyTimer.current = null;
      history.pushState(dataRef.current);
    }, batch ? 500 : 0);
    scheduleSave();
  }, [history, scheduleSave]);

  const set = useCallback((next: T | ((current: T) => T)) => {
    update(current => (typeof next === 'function' ? (next as (c: T) => T)(current) : next));
  }, [update]);

  const restore = useCallback((next: T | undefined) => {
    if (next === undefined) return;
    if (historyTimer.current) window.clearTimeout(historyTimer.current);
    historyTimer.current = null;
    dataRef.current = next;
    setData(next);
    scheduleSave();
  }, [scheduleSave]);

  const undo = useCallback(() => restore(history.undo()), [history, restore]);
  const redo = useCallback(() => restore(history.redo()), [history, restore]);

  // Content changed outside this editor.
  const { content } = options;
  useEffect(() => {
    const { parse, onExternalChange } = optionsRef.current;
    if (!parse || content === lastStoredRef.current) return;
    if (lastStoredJsonRef.current === null) lastStoredJsonRef.current = toJson(lastStoredRef.current);
    const json = toJson(content);
    lastStoredRef.current = content;
    // Same content in a new object (e.g. the project was re-normalized).
    if (json === lastStoredJsonRef.current) return;
    lastStoredJsonRef.current = json;
    // Unsaved edits here win; they are written over it shortly.
    if (saveTimer.current) return;
    if (historyTimer.current) {
      window.clearTimeout(historyTimer.current);
      historyTimer.current = null;
      history.pushState(dataRef.current);
    }
    const next = parse(content);
    dataRef.current = next;
    setData(next);
    history.pushState(next);
    onExternalChange?.(next);
  }, [content, history]);

  useEffect(() => {
    if (options.keys === false) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const { instanceId, isActive } = optionsRef.current;
      if (!ownsKeyEvent(e, instanceId, isActive)) return;
      const target = e.target as HTMLElement;
      const key = e.key.toLowerCase();
      if (key === 's') { e.preventDefault(); flushSave(); return; }
      // Text fields keep their own undo; dialogs own their keys.
      if (isTypingTarget(target) || target.closest?.('[role="dialog"]')) return;
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (key === 'y' || (key === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flushSave, undo, redo, options.keys]);

  useEffect(() => () => {
    if (historyTimer.current) window.clearTimeout(historyTimer.current);
    if (saveTimer.current) flushSave();
    const { instanceId } = optionsRef.current;
    if (instanceId) reportEditorSaveStatus(instanceId, null);
  }, [flushSave]);

  return { data, update, set, undo, redo, canUndo: history.canUndo, canRedo: history.canRedo, saveStatus, flushSave, dataRef };
}
