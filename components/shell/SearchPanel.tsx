import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Search, X } from 'lucide-react';
import { ProjectFile } from '../../types';
import { getFileTypeMeta } from '../fileTypes';
import { getFileText, searchText, SearchMatch } from '../../utils/fileText';
import { getFileItems, itemNounFor } from '../../utils/fileItems';
import { cn } from '../ui';

interface SearchPanelProps {
  files: ProjectFile[];
  onOpenFile: (fileId: string, newTab?: boolean) => void;
  /** Open a structured file at one item (task, bug, row...). */
  onOpenItem?: (fileId: string, itemId: string, newTab?: boolean) => void;
  /** Open a document at a 0-based line, selecting `text` there. */
  onOpenLine?: (fileId: string, line: number, text: string, newTab?: boolean) => void;
  /** Bumped by the "search in all files" command to refocus the field. */
  focusSignal: number;
  /** Fill the box with a query (e.g. a clicked #tag). */
  queryRequest?: { query: string; nonce: number } | null;
}

interface ResultMatch extends SearchMatch {
  /** Set for a match inside one item of a structured file. */
  itemId?: string;
  itemLabel?: string;
  /** Set for a match in a document: its 0-based line. */
  line?: number;
}

interface FileResult {
  file: ProjectFile;
  count: number;
  nameMatch: boolean;
  matches: ResultMatch[];
}

const ITEM_MATCH_LIMIT = 5;

/** Matches for one file, pointing at the item or line they are in where there is one. */
const matchFile = (file: ProjectFile, text: string, query: string): { count: number; matches: ResultMatch[] } => {
  const { count, matches } = searchText(text, query);
  if (count === 0) return { count, matches };
  if (file.type === 'doc') {
    return { count, matches: matches.map(m => ({ ...m, line: text.slice(0, m.at).split('\n').length - 1 })) };
  }
  const items = getFileItems(file);
  if (items.length === 0) return { count, matches };
  const itemMatches: ResultMatch[] = [];
  for (const item of items) {
    const hit = searchText(item.text, query, 1).matches[0];
    if (!hit) continue;
    itemMatches.push({ ...hit, itemId: item.id, itemLabel: item.label });
    if (itemMatches.length >= ITEM_MATCH_LIMIT) break;
  }
  // A match outside any item (a lane name, a column header...) just opens the file.
  return { count, matches: itemMatches.length ? itemMatches : matches };
};

/** Obsidian-style full-text search across every file in the project. */
const SearchPanel: React.FC<SearchPanelProps> = ({ files, onOpenFile, onOpenItem, onOpenLine, focusSignal, queryRequest }) => {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const deferredQuery = useDeferredValue(query.trim());
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusSignal]);

  useEffect(() => {
    if (queryRequest) setQuery(queryRequest.query);
  }, [queryRequest]);

  // Text extraction is the expensive part; redo it only when files change.
  const corpus = useMemo(() => files.map(file => ({ file, text: getFileText(file) })), [files]);

  const results = useMemo<FileResult[]>(() => {
    if (!deferredQuery) return [];
    const q = deferredQuery.toLowerCase();
    return corpus
      .map(({ file, text }) => {
        const { count, matches } = matchFile(file, text, deferredQuery);
        const nameMatch = file.name.toLowerCase().includes(q);
        return { file, count, nameMatch, matches };
      })
      .filter(r => r.count > 0 || r.nameMatch)
      .sort((a, b) => Number(b.nameMatch) - Number(a.nameMatch) || b.count - a.count);
  }, [corpus, deferredQuery]);

  const total = results.reduce((sum, r) => sum + r.count, 0);

  const openMatch = (file: ProjectFile, m: ResultMatch, e: React.MouseEvent) => {
    const newTab = e.ctrlKey || e.metaKey;
    if (m.itemId && onOpenItem) onOpenItem(file.id, m.itemId, newTab);
    else if (m.line !== undefined && onOpenLine) onOpenLine(file.id, m.line, m.match, newTab);
    else onOpenFile(file.id, newTab);
  };

  const toggle = (id: string) =>
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-2.5 pb-2 pt-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
            placeholder="Search files..."
            aria-label="Search all files"
            className="w-full rounded-md border border-border bg-bg py-1.5 pl-7 pr-7 text-[0.8125rem] text-content placeholder:text-faint outline-none focus:border-accent"
          />
          {query && (
            <button
              type="button"
              onClick={() => { setQuery(''); inputRef.current?.focus(); }}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-faint hover:text-content"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {deferredQuery && (
          <p className="mt-2 px-0.5 text-[11px] text-faint">
            {results.length === 0 ? 'No matches found.' : `${total} ${total === 1 ? 'result' : 'results'} in ${results.length} ${results.length === 1 ? 'file' : 'files'}`}
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-6">
        {results.map(({ file, count, matches }) => {
          const Icon = getFileTypeMeta(file.type).icon;
          const open = !collapsed.has(file.id);
          return (
            <div key={file.id} className="mb-0.5">
              <div className="nav-row group cursor-pointer pl-1 pr-2" onClick={e => onOpenFile(file.id, e.ctrlKey || e.metaKey)}>
                <button
                  type="button"
                  aria-label={open ? 'Collapse matches' : 'Expand matches'}
                  onClick={e => { e.stopPropagation(); toggle(file.id); }}
                  className={cn('shrink-0 rounded p-px text-faint hover:text-content', matches.length === 0 && 'invisible')}
                >
                  <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-90')} />
                </button>
                <Icon className="h-3.5 w-3.5 shrink-0 text-faint" />
                <span className="min-w-0 flex-1 truncate font-medium text-content">{file.name}</span>
                {count > 0 && <span className="count shrink-0">{count}</span>}
              </div>
              {open && matches.length > 0 && (
                <div className="ml-3 border-l border-border pl-1">
                  {matches.map((m, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={e => openMatch(file, m, e)}
                      title={m.itemId ? `Open this ${itemNounFor(file.type)}` : m.line !== undefined ? `Go to line ${m.line + 1}` : undefined}
                      className="block w-full rounded-md px-2 py-1 text-left text-xs leading-relaxed text-muted hover:bg-surface-hover"
                    >
                      {m.itemLabel && <span className="block truncate text-content">{m.itemLabel}</span>}
                      <span className="line-clamp-2 break-words">
                        {m.before}
                        <mark className="rounded-sm bg-warning/30 px-px text-content">{m.match}</mark>
                        {m.after}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default SearchPanel;
