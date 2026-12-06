import { useEffect, useRef } from 'react';
import type { ItemNavigationTarget } from '../types';
import { EDITOR_INSTANCE_ATTR } from './useEditorDocument';

/** Attribute every editor puts on the element that shows one item. */
export const ITEM_ID_ATTR = 'data-item-id';

const editorRoot = (instanceId?: string): ParentNode =>
  (instanceId && document.querySelector(`[${EDITOR_INSTANCE_ATTR}="${CSS.escape(instanceId)}"]`)) || document;

/** Scroll an element into view and pulse a highlight around it. */
export const flashElement = (el: HTMLElement, scroll = true) => {
  if (scroll) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  el.classList.remove('item-flash');
  void el.offsetWidth; // restart the animation
  el.classList.add('item-flash');
  window.setTimeout(() => el.classList.remove('item-flash'), 2200);
};

/**
 * Find the element showing `itemId` in this editor and highlight it. Editors
 * load lazily and lists may render a frame late, so it retries briefly.
 */
export const revealItemElement = (instanceId: string | undefined, itemId: string, attempts = 20, scroll = true) => {
  const tryReveal = (left: number) => {
    const el = editorRoot(instanceId).querySelector<HTMLElement>(`[${ITEM_ID_ATTR}="${CSS.escape(itemId)}"]`);
    if (el) flashElement(el, scroll);
    else if (left > 0) window.setTimeout(() => tryReveal(left - 1), 50);
  };
  window.requestAnimationFrame(() => tryReveal(attempts));
};

/**
 * For React Flow editors: select the node, pan and zoom to it, and pulse it.
 * Waits a moment so a freshly opened flow has measured its nodes first.
 */
export const revealFlowNode = (
  instanceId: string | undefined,
  nodeId: string,
  select: (id: string) => void,
  fit: (id: string) => void,
) => {
  select(nodeId);
  window.setTimeout(() => {
    fit(nodeId);
    const el = editorRoot(instanceId).querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`);
    if (el) flashElement(el, false);
  }, 120);
};

/**
 * Runs `reveal` once per navigation request aimed at this file (a followed
 * item:// link, a search result, an outline click), then clears the request.
 */
export function useItemNavigation(
  target: ItemNavigationTarget | null | undefined,
  fileId: string | null | undefined,
  onHandled: (() => void) | undefined,
  reveal: (target: ItemNavigationTarget) => void,
) {
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  const onHandledRef = useRef(onHandled);
  onHandledRef.current = onHandled;
  const key = target && target.fileId === fileId ? target.requestKey : null;
  useEffect(() => {
    if (key === null || !target) return;
    onHandledRef.current?.();
    revealRef.current(target);
    // Only a new request (key) should trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
