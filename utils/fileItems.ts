import type { ProjectFile } from '../types';
import { parseBase, cellText } from './baseModel';
import { parseTimeline, compareEvents, eraFor, formatDate } from './timelineModel';
import { parsePlot, beatsByAct } from './plotModel';

// The individual things inside a structured file (a task, a bug, a timeline
// event, a base row...). One description of them drives item links
// (item://<fileId>/<itemId>), the outline for non-document files, full-text
// search results that jump to the item, and the "link to item" picker.

export interface FileItem {
  /** Stable id inside the file. */
  id: string;
  label: string;
  /** Outline heading the item is listed under (status, act, lane...). */
  group?: string;
  /** Short secondary text (priority, date...). */
  detail?: string;
  /** Searchable text: the label plus descriptions and notes. */
  text: string;
  /** Finished/closed, shown struck through. */
  done?: boolean;
}

/** What one item of each file type is called. */
export const ITEM_NOUN: Record<string, string> = {
  todo: 'task',
  kanban: 'bug',
  roadmap: 'roadmap item',
  timeline: 'event',
  plot: 'scene',
  base: 'row',
  canvas: 'card',
  flowchart: 'node',
  grid: 'row',
};

export const itemNounFor = (type: string) => ITEM_NOUN[type] || 'item';

export const ITEM_SCHEME = 'item://';

export const itemHref = (fileId: string, itemId: string) => `${ITEM_SCHEME}${fileId}/${itemId}`;

/** item://file/item, or the older task://file/task. */
export const parseItemHref = (href: string): { fileId: string; itemId: string } | null => {
  const rest = href.startsWith(ITEM_SCHEME) ? href.slice(ITEM_SCHEME.length) : href.startsWith('task://') ? href.slice('task://'.length) : null;
  if (rest === null) return null;
  const slash = rest.indexOf('/');
  if (slash <= 0 || slash === rest.length - 1) return null;
  let itemId = rest.slice(slash + 1);
  try { itemId = decodeURIComponent(itemId); } catch { /* keep raw */ }
  return { fileId: rest.slice(0, slash), itemId };
};

/** Markdown link to an item. */
export const itemMarkdownLink = (label: string, fileId: string, itemId: string) =>
  `[${label.replace(/[[\]]/g, '').trim() || 'Item'}](${itemHref(fileId, itemId)})`;

const str = (value: unknown) => (typeof value === 'string' ? value : '');
const join = (...parts: unknown[]) => parts.map(p => (Array.isArray(p) ? p.join(' ') : str(p))).filter(Boolean).join('\n');
const firstLine = (text: string) => text.split('\n').map(l => l.replace(/^#+\s*/, '').trim()).find(Boolean) || '';

const TODO_ORDER = ['Backlog', 'To Do', 'In Progress', 'Review', 'Done'];
const BUG_ORDER = ['Open', 'In Progress', 'Resolved', 'Closed'];
const byOrder = (order: string[]) => (a: FileItem, b: FileItem) =>
  (order.indexOf(a.group || '') + 1 || 99) - (order.indexOf(b.group || '') + 1 || 99);

const cache = new WeakMap<object, FileItem[]>();

/** Items of a structured file, in outline order. Documents have none (they have headings). */
export const getFileItems = (file: ProjectFile): FileItem[] => {
  const content = file.content;
  if (!content || typeof content !== 'object') return [];
  const cached = cache.get(content);
  if (cached) return cached;
  const items = computeItems(file.type, content);
  cache.set(content, items);
  return items;
};

const computeItems = (type: string, content: any): FileItem[] => {
  switch (type) {
    case 'todo': {
      const items = Array.isArray(content.items) ? content.items : [];
      return items
        .filter((t: any) => t && typeof t.id === 'string')
        .map((t: any): FileItem => ({
          id: t.id,
          label: str(t.text) || 'Untitled task',
          group: str(t.status) || 'To Do',
          detail: str(t.priority),
          text: join(t.text, t.description, t.tags, (t.subTasks || []).map((s: any) => str(s?.text))),
          done: t.status === 'Done',
        }))
        .sort(byOrder(TODO_ORDER));
    }
    case 'kanban': {
      const tasks = Array.isArray(content.tasks) ? content.tasks : [];
      return tasks
        .filter((b: any) => b && typeof b.id === 'string')
        .map((b: any): FileItem => ({
          id: b.id,
          label: str(b.title) || 'Untitled bug',
          group: str(b.status) || 'Open',
          detail: str(b.severity),
          text: join(b.title, b.description, b.tags),
          done: b.status === 'Resolved' || b.status === 'Closed',
        }))
        .sort(byOrder(BUG_ORDER));
    }
    case 'roadmap': {
      const items = Array.isArray(content.items) ? content.items : [];
      return items
        .filter((r: any) => r && typeof r.id === 'string')
        .sort((a: any, b: any) => str(a.startDate).localeCompare(str(b.startDate)))
        .map((r: any): FileItem => ({
          id: r.id,
          label: str(r.title) || 'Untitled',
          group: r.type === 'milestone' ? 'Milestones' : 'Phases',
          detail: str(r.startDate),
          text: join(r.title, r.description),
          done: r.status === 'completed',
        }));
    }
    case 'timeline': {
      const data = parseTimeline(content);
      return [...data.events].sort(compareEvents).map(e => ({
        id: e.id,
        label: e.title || 'Untitled event',
        group: eraFor(e.start.year, data.eras)?.name || 'Events',
        detail: formatDate(e.start, data),
        text: join(e.title, e.description),
      }));
    }
    case 'plot': {
      const data = parsePlot(content);
      const lineName = new Map(data.lines.map(l => [l.id, l.name]));
      const out: FileItem[] = [];
      for (const { act, beats } of beatsByAct(data)) {
        for (const beat of beats) {
          for (const card of data.cards.filter(c => c.beatId === beat.id)) {
            out.push({
              id: card.id,
              label: card.title || 'Untitled scene',
              group: act ? `${act.title} · ${beat.title}` : beat.title,
              detail: lineName.get(card.lineId),
              text: join(card.title, card.summary, card.pov, card.location),
              done: card.status === 'final',
            });
          }
        }
      }
      return out;
    }
    case 'base': {
      const data = parseBase(content);
      const title = data.columns[0];
      return data.rows.map(row => ({
        id: row.id,
        label: (title && cellText(title, row.cells[title.id])) || 'Untitled',
        text: join(data.columns.map(c => cellText(c, row.cells[c.id])), row.notes),
      }));
    }
    case 'canvas': {
      const nodes = Array.isArray(content.nodes) ? content.nodes : [];
      const groupOf: Record<string, string> = { group: 'Groups', text: 'Cards', file: 'Files', link: 'Links' };
      return nodes
        .filter((n: any) => n && typeof n.id === 'string')
        .map((n: any): FileItem => ({
          id: n.id,
          label: firstLine(str(n.label) || str(n.text)) || str(n.url) || (n.type === 'file' ? 'Embedded file' : 'Card'),
          group: groupOf[n.type] || 'Cards',
          text: join(n.label, n.text, n.url),
        }));
    }
    case 'flowchart': {
      const nodes = Array.isArray(content.nodes) ? content.nodes : [];
      return nodes
        .filter((n: any) => n && typeof n.id === 'string')
        .map((n: any): FileItem => ({
          id: n.id,
          label: firstLine(str(n.data?.label)) || 'Node',
          group: n.type ? `${String(n.type).charAt(0).toUpperCase()}${String(n.type).slice(1)}` : 'Nodes',
          text: str(n.data?.label),
        }));
    }
    case 'grid': {
      const columns = Array.isArray(content.columns) ? content.columns : [];
      const rows = Array.isArray(content.rows) ? content.rows : [];
      const first = columns[0];
      return rows
        .filter((r: any) => r && typeof r.id === 'string')
        .map((r: any, i: number): FileItem => ({
          id: r.id,
          label: (first && String(r[first.id] ?? '').trim()) || `Row ${i + 1}`,
          text: columns.map((c: any) => String(r[c.id] ?? '')).join(' '),
        }));
    }
    default:
      return [];
  }
};

/** Every item in the project, for pickers. */
export const projectItems = (files: ProjectFile[]) =>
  files.flatMap(file => getFileItems(file).map(item => ({ file, item })));
