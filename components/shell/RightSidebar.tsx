import React, { Suspense, useMemo, useState } from 'react';
import { ListTree, Link2, Info, ArrowUpRight, ArrowDownLeft, Copy, Waypoints, Hash, Search, ArrowRight, ExternalLink } from 'lucide-react';
import { getFileItems, itemNounFor, FileItem, ITEM_NOUN } from '../../utils/fileItems';
import { showMenu } from '../../stores/useMenuStore';
import { Project, ProjectFile } from '../../types';
import { getFileTypeMeta } from '../fileTypes';
import { extractHeadings, findBacklinks, findOutgoingLinks, getFileText, countWords } from '../../utils/fileText';
import { extractTags } from '../../utils/markdown';
import { cn } from '../ui';
import { REVEAL_HEADING_EVENT, RevealHeadingDetail } from '../../utils/events';

export type RightTab = 'outline' | 'links' | 'graph' | 'info';

const GraphView = React.lazy(() => import('../GraphView'));

interface RightSidebarProps {
  project: Project;
  file: ProjectFile | undefined;
  tab: RightTab;
  onTabChange: (tab: RightTab) => void;
  onOpenFile: (fileId: string) => void;
  onOpenTag: (tag: string) => void;
  /** Tab showing `file` — outline clicks scroll that tab, not a duplicate in another pane. */
  leafId?: string;
  onCopyId: (fileId: string) => void;
  folderPath: string[];
  /** Jump to one item of the open structured file (newTab: open it in a new tab). */
  onOpenItem: (fileId: string, itemId: string, newTab?: boolean) => void;
  /** Copy a markdown item:// link to one item. */
  onCopyItemLink: (fileId: string, itemId: string) => void;
}

const TABS: { id: RightTab; label: string; short: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'outline', label: 'Outline', short: 'Outline', icon: ListTree },
  { id: 'links', label: 'Links', short: 'Links', icon: Link2 },
  { id: 'graph', label: 'Local graph', short: 'Graph', icon: Waypoints },
  { id: 'info', label: 'File info', short: 'Info', icon: Info },
];

const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="px-3 py-6 text-center text-xs text-faint">{children}</p>
);

const FileLinkRow: React.FC<{ file: ProjectFile; onOpen: () => void }> = ({ file, onOpen }) => {
  const Icon = getFileTypeMeta(file.type).icon;
  return (
    <button type="button" onClick={onOpen} className="nav-row px-2" title={file.name}>
      <Icon className="h-3.5 w-3.5 shrink-0 text-faint" />
      <span className="truncate">{file.name}</span>
    </button>
  );
};

const ITEM_FILTER_MIN = 12;

/** Outline of a structured file: its tasks, bugs, events, rows... grouped. */
const ItemOutline: React.FC<{
  file: ProjectFile;
  onOpenItem: RightSidebarProps['onOpenItem'];
  onCopyItemLink: RightSidebarProps['onCopyItemLink'];
}> = ({ file, onOpenItem, onCopyItemLink }) => {
  const [filter, setFilter] = useState('');
  const items = getFileItems(file);
  const noun = itemNounFor(file.type);
  const q = filter.trim().toLowerCase();
  const shown = q ? items.filter(item => item.label.toLowerCase().includes(q)) : items;
  const groups = useMemo(() => {
    const out: { name: string | undefined; items: FileItem[] }[] = [];
    for (const item of shown) {
      const last = out[out.length - 1];
      if (last && last.name === item.group) last.items.push(item);
      else out.push({ name: item.group, items: [item] });
    }
    return out;
  }, [shown]);

  if (!ITEM_NOUN[file.type]) return <Empty>This kind of file has no outline.</Empty>;
  if (items.length === 0) return <Empty>No {noun}s yet.</Empty>;

  const itemMenu = (e: React.MouseEvent, item: FileItem) => showMenu(e, [
    { label: `Go to ${noun}`, icon: ArrowRight, onSelect: () => onOpenItem(file.id, item.id) },
    { label: 'Open in new tab', icon: ExternalLink, onSelect: () => onOpenItem(file.id, item.id, true) },
    { kind: 'separator' },
    { label: 'Copy link', icon: Link2, onSelect: () => onCopyItemLink(file.id, item.id) },
  ]);

  return (
    <>
      {items.length >= ITEM_FILTER_MIN && (
        <div className="relative mx-1 mb-1.5">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            value={filter}
            onChange={e => setFilter(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape' && filter) { e.stopPropagation(); setFilter(''); } }}
            placeholder={`Filter ${items.length} ${noun}s`}
            aria-label={`Filter ${noun}s`}
            className="w-full rounded-md border border-border bg-bg py-1 pl-7 pr-2 text-xs text-content placeholder:text-faint outline-none focus:border-accent"
          />
        </div>
      )}
      {shown.length === 0 && <p className="px-2 py-2 text-xs text-faint">No {noun}s match.</p>}
      {groups.map((group, gi) => (
        <div key={`${group.name ?? ''}-${gi}`} className="mb-1.5">
          {group.name && (
            <div className="flex items-center gap-1.5 px-2 pb-0.5 pt-1 text-[11px] font-medium text-muted">
              <span className="truncate">{group.name}</span>
              <span className="ml-auto shrink-0 text-faint">{group.items.length}</span>
            </div>
          )}
          {group.items.map(item => (
            <button
              key={item.id}
              type="button"
              title={`${item.label} — click to go there, right-click for more`}
              onClick={e => onOpenItem(file.id, item.id, e.ctrlKey || e.metaKey)}
              onContextMenu={e => itemMenu(e, item)}
              className="nav-row pl-3 pr-2"
            >
              <span className={cn('min-w-0 flex-1 truncate', item.done && 'text-faint line-through')}>{item.label}</span>
              {item.detail && <span className="shrink-0 text-[11px] text-faint">{item.detail}</span>}
            </button>
          ))}
        </div>
      ))}
    </>
  );
};

/** Obsidian's right sidebar: outline, backlinks/outgoing links, and file info. */
const RightSidebar: React.FC<RightSidebarProps> = ({ project, file, tab, onTabChange, onOpenFile, onOpenTag, leafId, onCopyId, folderPath, onOpenItem, onCopyItemLink }) => {
  const headings = useMemo(
    () => (file && file.type === 'doc' && typeof file.content === 'string' ? extractHeadings(file.content) : []),
    [file],
  );
  const backlinks = useMemo(() => (file ? findBacklinks(project.files, file.id) : []), [project.files, file]);
  const outgoing = useMemo(() => (file ? findOutgoingLinks(file, project.files) : []), [project.files, file]);
  const stats = useMemo(() => {
    if (!file || tab !== 'info') return null;
    const text = getFileText(file);
    return {
      words: countWords(text),
      characters: text.length,
      tags: file.type === 'doc' && typeof file.content === 'string' ? extractTags(file.content) : [],
    };
  }, [file, tab]);

  const minLevel = headings.reduce((min, h) => Math.min(min, h.level), 6);
  const activeTab = TABS.find(t => t.id === tab) || TABS[0];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-2.5 pt-2">
        <div className="seg" role="tablist" aria-label="File details">
          {TABS.map(({ id, label, short }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-label={label}
              aria-selected={tab === id}
              onClick={() => onTabChange(id)}
              className="seg-item"
            >
              <span className="truncate">{short}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="shrink-0 truncate px-4 pb-1 pt-3 eyebrow">
        {activeTab.label}{file ? ` · ${file.name}` : ''}
      </div>

      {tab === 'graph' ? (
        <div className="m-2 min-h-0 flex-1 overflow-hidden rounded-lg border border-border bg-bg">
          <Suspense fallback={null}>
            <GraphView files={project.files} activeFileId={file?.id ?? null} onOpenFile={onOpenFile} onOpenTag={onOpenTag} local compact />
          </Suspense>
        </div>
      ) : (
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-6">
        {!file ? (
          <Empty>No file is open.</Empty>
        ) : tab === 'outline' ? (
          file.type !== 'doc' ? (
            <ItemOutline key={file.id} file={file} onOpenItem={onOpenItem} onCopyItemLink={onCopyItemLink} />
          ) : headings.length === 0 ? (
            <Empty>No headings in this document.</Empty>
          ) : (
            headings.map(h => (
              <button
                key={h.index}
                type="button"
                title={h.text}
                onClick={() => window.dispatchEvent(new CustomEvent<RevealHeadingDetail>(REVEAL_HEADING_EVENT, {
                  detail: { fileId: file.id, index: h.index, line: h.line, text: h.text, leafId },
                }))}
                className={cn('nav-row pr-2', h.level === minLevel && 'font-medium text-content')}
                style={{ paddingLeft: 8 + (h.level - minLevel) * 14 }}
              >
                <span className="truncate">{h.text}</span>
              </button>
            ))
          )
        ) : tab === 'links' ? (
          <>
            <div className="flex items-center gap-1.5 px-2 pb-1 pt-1 text-xs font-medium text-muted">
              <ArrowDownLeft className="h-3.5 w-3.5" /> Linked mentions
              <span className="ml-auto text-faint">{backlinks.length}</span>
            </div>
            {backlinks.length === 0
              ? <p className="px-2 pb-3 text-xs text-faint">No backlinks</p>
              : backlinks.map(f => <FileLinkRow key={f.id} file={f} onOpen={() => onOpenFile(f.id)} />)}
            <div className="mt-3 flex items-center gap-1.5 px-2 pb-1 pt-1 text-xs font-medium text-muted">
              <ArrowUpRight className="h-3.5 w-3.5" /> Outgoing links
              <span className="ml-auto text-faint">{outgoing.length}</span>
            </div>
            {outgoing.length === 0
              ? <p className="px-2 text-xs text-faint">This file doesn't link to other files.</p>
              : outgoing.map(f => <FileLinkRow key={f.id} file={f} onOpen={() => onOpenFile(f.id)} />)}
          </>
        ) : (
          <dl className="space-y-0.5 px-2 text-xs">
            {[
              ['Type', getFileTypeMeta(file.type).label],
              ['Location', [project.name, ...folderPath].join(' / ')],
              ['Words', stats?.words.toLocaleString() ?? '—'],
              ['Characters', stats?.characters.toLocaleString() ?? '—'],
              ['Linked mentions', String(backlinks.length)],
              ['Outgoing links', String(outgoing.length)],
            ].map(([label, value]) => (
              <div key={label} className="flex gap-3 border-b border-border/60 py-1.5">
                <dt className="w-28 shrink-0 text-faint">{label}</dt>
                <dd className="min-w-0 flex-1 break-words text-content">{value}</dd>
              </div>
            ))}
            <div className="flex items-center gap-3 py-1.5">
              <dt className="w-28 shrink-0 text-faint">File ID</dt>
              <dd className="flex min-w-0 flex-1 items-center gap-1">
                <code className="truncate font-mono text-[11px] text-muted">{file.id}</code>
                <button type="button" className="icon-btn h-6 w-6" title="Copy file ID" aria-label="Copy file ID" onClick={() => onCopyId(file.id)}>
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </dd>
            </div>
            {stats && stats.tags.length > 0 && (
              <div className="flex gap-3 border-t border-border/60 py-1.5">
                <dt className="w-28 shrink-0 text-faint">Tags</dt>
                <dd className="flex min-w-0 flex-1 flex-wrap gap-1">
                  {stats.tags.map(tag => (
                    <button key={tag} type="button" onClick={() => onOpenTag(tag)} className="inline-flex items-center gap-0.5 rounded-full bg-accent/15 px-1.5 text-[11px] text-accent hover:bg-accent/25">
                      <Hash className="h-3 w-3" />{tag}
                    </button>
                  ))}
                </dd>
              </div>
            )}
          </dl>
        )}
      </div>
      )}
    </div>
  );
};

export default RightSidebar;
