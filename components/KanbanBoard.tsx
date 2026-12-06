import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Plus, AlertCircle, ChevronLeft, ChevronRight, X, Trash2, Search, Filter, Pencil, Check, Link as LinkIcon, ArrowUpDown, Calendar, Undo2, Redo2, ListPlus, CheckSquare } from 'lucide-react';
import { Bug, BugSeverity, BugStatus, EditorProps, Priority } from '../types';
import { useEditorDocument } from '../hooks/useEditorDocument';
import { useItemNavigation, revealItemElement } from '../hooks/useItemNavigation';
import { confirmDialog, toast } from '../stores/useUiStore';
import { getFileItems, itemMarkdownLink } from '../utils/fileItems';
import LinkedText from './ui/LinkedText';
import { uid } from '../utils/id';
import { useEditorCommands, COMMON_EDITOR_SHORTCUTS } from '../stores/useEditorCommandStore';

const FILE_LINK_DRAG_MIME = 'application/x-gdpm-file-id';
type BugSort = 'Newest' | 'Oldest' | 'Severity' | 'Due Date';
const BUG_COLUMNS: BugStatus[] = ['Open', 'In Progress', 'Resolved', 'Closed'];
/** Column status dot: open bugs read as danger, work in flight as the accent. */
const BUG_STATUS_DOT: Record<BugStatus, string> = {
  Open: 'bg-danger',
  'In Progress': 'bg-accent',
  Resolved: 'bg-success',
  Closed: 'bg-faint',
};
/** Starting guess for one card plus its gap; replaced by the measured average. */
const COLUMN_CARD_ESTIMATE = 150;
const COLUMN_OVERSCAN = 3;

const migrateBug = (bug: any): Bug => {
  const { category: _legacyCategory, ...rest } = bug || {};
  return {
    ...rest,
    status: BUG_COLUMNS.includes(rest.status as BugStatus) ? rest.status as BugStatus : 'Open',
    description: typeof rest.description === 'string' ? rest.description : '',
    createdAt: typeof rest.createdAt === 'number' ? rest.createdAt : Date.now()
  };
};

const parseBugs = (raw: unknown): Bug[] => {
  const tasks = (raw as { tasks?: unknown } | null)?.tasks;
  return Array.isArray(tasks) ? tasks.map(migrateBug) : [];
};
const serializeBugs = (tasks: Bug[]) => ({ tasks });

const KanbanBoard: React.FC<EditorProps> = ({ initialContent, onSave, fileName, projectFiles = [], onOpenFile, activeFileId, instanceId, isActive, navigationTarget, onNavigationHandled, onOpenItem, onOpenHref, onCreateTask }) => {
  const doc = useEditorDocument<Bug[]>(() => parseBugs(initialContent), onSave, {
    content: initialContent, parse: parseBugs, serialize: serializeBugs, instanceId, isActive,
  });
  const bugs = doc.data;
  const setBugs = doc.set;

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBug, setEditingBug] = useState<Bug | null>(null);
  
  const [searchQuery, setSearchQuery] = useState('');
  const [filterSeverity, setFilterSeverity] = useState<'All' | BugSeverity>('All');
  const [filterStatus, setFilterStatus] = useState<'All' | BugStatus>('All');
  const [sortBy, setSortBy] = useState<BugSort>('Newest');
  const [selectedBugIds, setSelectedBugIds] = useState<string[]>([]);
  
  const [newTitle, setNewTitle] = useState('');
  const [newSeverity, setNewSeverity] = useState<BugSeverity>('Medium');
  const [newStatus, setNewStatus] = useState<BugStatus>('Open');
  const [newDueDate, setNewDueDate] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newReproducible, setNewReproducible] = useState(true);
  const [newDesc, setNewDesc] = useState('');
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [linkPickerQuery, setLinkPickerQuery] = useState('');
  const linkPickerRef = useRef<HTMLDivElement | null>(null);

  const [draggedBugIds, setDraggedBugIds] = useState<string[]>([]);
  const [activeDropZone, setActiveDropZone] = useState<BugStatus | null>(null);
  const columnBodyRefs = useRef<Record<BugStatus, HTMLDivElement | null>>({
    Open: null,
    'In Progress': null,
    Resolved: null,
    Closed: null
  });
  const [columnScrollTop, setColumnScrollTop] = useState<Record<BugStatus, number>>({
    Open: 0,
    'In Progress': 0,
    Resolved: 0,
    Closed: 0
  });
  const [columnViewportHeights, setColumnViewportHeights] = useState<Record<BugStatus, number>>({
    Open: 600,
    'In Progress': 600,
    Resolved: 600,
    Closed: 600
  });
  // The project's task list, for the "fixed by" task on each bug.
  const taskFile = projectFiles.find(f => f.type === 'todo');
  const taskById = React.useMemo(() => new Map((taskFile ? getFileItems(taskFile) : []).map(i => [i.id, i])), [taskFile]);

  const createTaskForBug = (bug: Bug) => {
    if (!onCreateTask || !activeFileId) return;
    const priority: Priority = bug.severity === 'Critical' || bug.severity === 'High' ? 'High' : bug.severity === 'Medium' ? 'Medium' : 'Low';
    const taskId = onCreateTask({
      text: `Fix: ${bug.title}`,
      priority,
      bugId: bug.id,
      description: `Bug: ${itemMarkdownLink(bug.title, activeFileId, bug.id)}`,
      ...(bug.dueDate ? { dueDate: bug.dueDate } : {}),
      ...(bug.tags?.length ? { tags: bug.tags } : {}),
    });
    if (!taskId) {
      toast.error('This project has no task list.');
      return;
    }
    setBugs(prev => prev.map(b => (b.id === bug.id ? { ...b, taskId } : b)));
    const todoId = taskFile?.id;
    if (todoId) toast.withAction('Task created in the task list.', { label: 'Open', run: () => onOpenItem?.(todoId, taskId) });
  };
  const linkableFiles = React.useMemo(
    () => projectFiles.filter(f => f.id !== activeFileId).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    [projectFiles, activeFileId]
  );
  const filteredLinkableFiles = React.useMemo(() => {
    const query = linkPickerQuery.trim().toLowerCase();
    if (!query) return linkableFiles;
    return linkableFiles.filter(file =>
      file.name.toLowerCase().includes(query) || file.id.toLowerCase().includes(query)
    );
  }, [linkableFiles, linkPickerQuery]);

  useEffect(() => {
    if (linkableFiles.length > 0) return;
    setLinkPickerOpen(false);
    setLinkPickerQuery('');
  }, [linkableFiles]);

  useEffect(() => {
    if (!isModalOpen || !linkPickerOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (!linkPickerRef.current) return;
      if (linkPickerRef.current.contains(event.target as Node)) return;
      setLinkPickerOpen(false);
      setLinkPickerQuery('');
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isModalOpen, linkPickerOpen]);

  useEffect(() => {
    setSelectedBugIds(current => current.filter(id => bugs.some(bug => bug.id === id)));
  }, [bugs]);

  const resetForm = () => {
    setNewTitle('');
    setNewDesc('');
    setNewSeverity('Medium');
    setNewStatus('Open');
    setNewDueDate('');
    setNewTags('');
    setNewReproducible(true);
    setLinkPickerOpen(false);
    setLinkPickerQuery('');
    setEditingBug(null);
    setIsModalOpen(false);
  };

  const handleOpenCreate = () => {
    setEditingBug(null);
    setNewTitle('');
    setNewDesc('');
    setNewSeverity('Medium');
    setNewStatus('Open');
    setNewDueDate('');
    setNewTags('');
    setNewReproducible(true);
    setLinkPickerOpen(false);
    setLinkPickerQuery('');
    setIsModalOpen(true);
  };

  const handleOpenEdit = (e: React.MouseEvent, bug: Bug) => {
    e.stopPropagation();
    e.preventDefault();
    setEditingBug(bug);
    setNewTitle(bug.title);
    setNewDesc(bug.description);
    setNewSeverity(bug.severity);
    setNewStatus(bug.status);
    setNewDueDate(bug.dueDate || '');
    setNewTags((bug.tags || []).join(', '));
    setNewReproducible(bug.reproducible ?? true);
    setLinkPickerOpen(false);
    setLinkPickerQuery('');
    setIsModalOpen(true);
  };

  const parseTagInput = (value: string) =>
    Array.from(new Set(value.split(',').map(tag => tag.trim()).filter(Boolean))).slice(0, 8);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const parsedTags = parseTagInput(newTags);

    if (editingBug) {
      setBugs(prev => prev.map(b => b.id === editingBug.id ? {
        ...b,
        title: newTitle,
        description: newDesc,
        severity: newSeverity,
        status: newStatus,
        dueDate: newDueDate || undefined,
        tags: parsedTags.length ? parsedTags : undefined,
        reproducible: newReproducible
      } : b));
    } else {
      const newBug: Bug = {
        id: uid(),
        title: newTitle,
        description: newDesc,
        severity: newSeverity,
        status: newStatus,
        createdAt: Date.now(),
        dueDate: newDueDate || undefined,
        tags: parsedTags.length ? parsedTags : undefined,
        reproducible: newReproducible
      };
      setBugs([...bugs, newBug]);
    }
    
    resetForm();
  };

  const updateStatus = (id: string, newStatus: BugStatus) => {
    setBugs(prev => prev.map(b => b.id === id ? { ...b, status: newStatus } : b));
  };

  const deleteBug = async (id: string) => {
    const confirmed = await confirmDialog({
      title: 'Delete this bug ticket?',
      confirmText: 'Delete',
      danger: true,
    });
    if (confirmed) {
      setBugs(prev => prev.filter(b => b.id !== id));
    }
  };

  const handleDragStart = (e: React.DragEvent, id: string) => {
    const nextDraggedIds = selectedBugIds.includes(id) ? selectedBugIds : [id];
    setDraggedBugIds(nextDraggedIds);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-gdpm-bug-ids', JSON.stringify(nextDraggedIds));
    e.dataTransfer.setData('text/plain', id);
  };

  const handleDragOver = (e: React.DragEvent, status: BugStatus) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (activeDropZone !== status) {
        setActiveDropZone(status);
    }
  };

  const handleDrop = (e: React.DragEvent, status: BugStatus) => {
    e.preventDefault();
    setActiveDropZone(null);
    const ids = getDraggedBugIds(e);
    moveBugsToStatus(ids, status);
    setDraggedBugIds([]);
  };

  const handleDragEnd = () => {
    setDraggedBugIds([]);
    setActiveDropZone(null);
  };

  const getSeverityColor = (s: BugSeverity) => {
    switch (s) {
      case 'Critical': return 'bg-danger/15 text-danger border-danger/30';
      case 'High': return 'bg-warning/15 text-warning border-warning/30';
      case 'Medium': return 'bg-surface-raised text-muted border-border';
      case 'Low': return 'bg-surface-raised text-faint border-border';
    }
  };

  const getSeverityIcon = (s: BugSeverity) => {
    if (s === 'Critical') return <AlertCircle className="w-3 h-3 fill-white text-danger" />;
    return <AlertCircle className="w-3 h-3" />;
  };

  const appendFileLinkToDescription = (fileId: string) => {
    const file = projectFiles.find(f => f.id === fileId);
    if (!file) return;
    setNewDesc(prev => `${prev}${prev ? '\n' : ''}[${file.name}](file://${file.id})`);
    setLinkPickerOpen(false);
    setLinkPickerQuery('');
  };

  const toggleLinkPicker = () => {
    if (linkableFiles.length === 0) return;
    setLinkPickerOpen(prev => !prev);
    setLinkPickerQuery('');
  };

  const getDraggedProjectFile = (e: React.DragEvent): { id: string; name: string } | null => {
    const raw = e.dataTransfer.getData(FILE_LINK_DRAG_MIME);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { id?: string; name?: string };
        if (parsed?.id) return { id: parsed.id, name: parsed.name || projectFiles.find(f => f.id === parsed.id)?.name || 'Linked File' };
      } catch {
        const fallback = projectFiles.find(f => f.id === raw);
        if (fallback) return { id: fallback.id, name: fallback.name };
      }
    }
    const uri = e.dataTransfer.getData('text/uri-list');
    if (uri?.startsWith('file://')) {
      const uriId = uri.replace('file://', '').trim();
      const file = projectFiles.find(f => f.id === uriId);
      if (file) return { id: file.id, name: file.name };
    }
    const text = e.dataTransfer.getData('text/plain');
    const mdMatch = text.match(/\[([^\]]+)\]\(file:\/\/([^)]+)\)/);
    if (mdMatch?.[2]) {
      const mdFile = projectFiles.find(f => f.id === mdMatch[2]);
      if (mdFile) return { id: mdFile.id, name: mdFile.name };
    }
    const file = projectFiles.find(f => f.id === text.trim());
    if (!file) return null;
    return { id: file.id, name: file.name };
  };

  const handleDescriptionDragOver = (e: React.DragEvent<HTMLTextAreaElement>) => {
    if (!getDraggedProjectFile(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDescriptionDrop = (e: React.DragEvent<HTMLTextAreaElement>) => {
    const file = getDraggedProjectFile(e);
    if (!file) return;
    e.preventDefault();
    setNewDesc(prev => `${prev}${prev ? '\n' : ''}[${file.name}](file://${file.id})`);
  };

  const filteredBugIdsRef = useRef<Set<string>>(new Set());
  const [pendingRevealId, setPendingRevealId] = useState<string | null>(null);

  // A followed link, search result, or outline click: show that bug.
  useItemNavigation(navigationTarget, activeFileId, onNavigationHandled, target => {
    const bug = target.itemId ? doc.dataRef.current.find(b => b.id === target.itemId) : undefined;
    if (!bug) return;
    if (!filteredBugIdsRef.current.has(bug.id)) resetBoardFilters();
    setPendingRevealId(bug.id);
  });

  const resetBoardFilters = () => {
    setSearchQuery('');
    setFilterSeverity('All');
    setFilterStatus('All');
    setSortBy('Newest');
  };

  const toggleBugSelection = (id: string) => {
    setSelectedBugIds(current =>
      current.includes(id) ? current.filter(selectedId => selectedId !== id) : [...current, id]
    );
  };

  const clearBugSelection = () => {
    setSelectedBugIds([]);
  };

  const deleteSelectedBugs = async () => {
    if (selectedBugIds.length === 0) return;
    const confirmed = await confirmDialog({
      title: `Delete ${selectedBugIds.length} selected bug${selectedBugIds.length === 1 ? '' : 's'}?`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!confirmed) return;

    const selectedSet = new Set(selectedBugIds);
    setBugs(currentBugs => currentBugs.filter(bug => !selectedSet.has(bug.id)));
    clearBugSelection();
  };

  const moveBugsToStatus = (ids: string[], status: BugStatus) => {
    if (ids.length === 0) return;
    const draggedSet = new Set(ids);
    setBugs(currentBugs =>
      currentBugs.map(bug => (draggedSet.has(bug.id) ? { ...bug, status } : bug))
    );
  };

  const getDraggedBugIds = (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData('application/x-gdpm-bug-ids');
    if (!raw) return draggedBugIds;
    try {
      const parsed = JSON.parse(raw) as string[];
      return Array.isArray(parsed) ? parsed : draggedBugIds;
    } catch {
      return [raw];
    }
  };

  const severityRank: Record<BugSeverity, number> = {
    Critical: 4,
    High: 3,
    Medium: 2,
    Low: 1
  };

  const filteredBugs = [...bugs]
    .filter(bug => {
      if (filterSeverity !== 'All' && bug.severity !== filterSeverity) return false;
      if (filterStatus !== 'All' && bug.status !== filterStatus) return false;

      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const searchable = [
          bug.title,
          bug.description,
          ...(bug.tags || [])
        ].join(' ').toLowerCase();
        if (!searchable.includes(q)) return false;
      }

      return true;
    })
    .sort((a, b) => {
      switch (sortBy) {
        case 'Oldest':
          return a.createdAt - b.createdAt;
        case 'Severity':
          return severityRank[b.severity] - severityRank[a.severity];
        case 'Due Date': {
          const aDue = a.dueDate ? new Date(a.dueDate).getTime() : Number.POSITIVE_INFINITY;
          const bDue = b.dueDate ? new Date(b.dueDate).getTime() : Number.POSITIVE_INFINITY;
          return aDue - bDue;
        }
        case 'Newest':
        default:
          return b.createdAt - a.createdAt;
      }
    });

  filteredBugIdsRef.current = new Set(filteredBugs.map(bug => bug.id));

  // Long columns render only the cards in view, sized by this estimate. Keep
  // it at the real average so spacers match and nothing jumps while scrolling.
  const [cardEstimate, setCardEstimate] = useState(COLUMN_CARD_ESTIMATE);
  useLayoutEffect(() => {
    let total = 0;
    let count = 0;
    for (const body of Object.values(columnBodyRefs.current)) {
      if (!body) continue;
      for (const el of Array.from(body.querySelectorAll<HTMLElement>(':scope > [data-item-id]'))) {
        total += el.offsetHeight + 8; // space-y-2
        count += 1;
      }
    }
    if (count < 3) return;
    const average = Math.round(total / count);
    if (Math.abs(average - cardEstimate) > 10) setCardEstimate(average);
  });

  // Once filters are clear, scroll the bug's column to it (columns with many
  // cards only render what is in view) and highlight the card.
  useEffect(() => {
    if (!pendingRevealId) return;
    setPendingRevealId(null);
    const bug = filteredBugs.find(b => b.id === pendingRevealId);
    if (!bug) return;
    const column = filteredBugs.filter(b => b.status === bug.status);
    const body = columnBodyRefs.current[bug.status];
    if (body && column.length > 32) {
      const index = column.findIndex(b => b.id === bug.id);
      const top = Math.max(0, index * cardEstimate - body.clientHeight / 2 + cardEstimate / 2);
      body.scrollTop = top;
      setColumnScrollTop(prev => ({ ...prev, [bug.status]: top }));
      // Already centred; a smooth scroll here would re-window the list mid-flight.
      revealItemElement(instanceId, bug.id, 20, false);
      return;
    }
    revealItemElement(instanceId, bug.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRevealId]);

  const selectedBugSet = new Set(selectedBugIds);
  const visibleColumns: BugStatus[] = filterStatus === 'All' ? BUG_COLUMNS : [filterStatus];

  useEffect(() => {
    const observers: ResizeObserver[] = [];
    const statuses = visibleColumns.length > 0 ? visibleColumns : BUG_COLUMNS;
    for (const status of statuses) {
      const el = columnBodyRefs.current[status];
      if (!el) continue;
      const updateHeight = () => {
        const nextHeight = el.clientHeight || 600;
        setColumnViewportHeights(prev => (prev[status] === nextHeight ? prev : { ...prev, [status]: nextHeight }));
      };
      updateHeight();
      const observer = new ResizeObserver(updateHeight);
      observer.observe(el);
      observers.push(observer);
    }
    return () => observers.forEach(observer => observer.disconnect());
  }, [visibleColumns]);

  // Stable ref callbacks: a new one each render would run (and set state) on every commit.
  const columnRefCallbacks = useRef<Partial<Record<BugStatus, (el: HTMLDivElement | null) => void>>>({});
  const setColumnBodyRef = (status: BugStatus) => {
    columnRefCallbacks.current[status] ??= (el: HTMLDivElement | null) => {
      columnBodyRefs.current[status] = el;
      if (!el) return;
      const nextHeight = el.clientHeight || 600;
      setColumnViewportHeights(prev => (prev[status] === nextHeight ? prev : { ...prev, [status]: nextHeight }));
    };
    return columnRefCallbacks.current[status]!;
  };

  const handleColumnScroll = (status: BugStatus) => (e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    setColumnScrollTop(prev => (prev[status] === nextTop ? prev : { ...prev, [status]: nextTop }));
  };

  // The command palette and help dialog show these while this tab is active.
  useEditorCommands(instanceId, 'Bug tracker', [
    { id: 'kanban:new', label: 'Report bug', icon: Plus, run: () => handleOpenCreate() },
    { id: 'kanban:clear-filters', label: 'Clear filters and search', icon: Filter, run: () => resetBoardFilters() },
    ...(selectedBugIds.length > 0 ? [
      { id: 'kanban:delete-selected', label: `Delete ${selectedBugIds.length} selected bug${selectedBugIds.length === 1 ? '' : 's'}`, icon: Trash2, run: () => void deleteSelectedBugs() },
      { id: 'kanban:clear-selection', label: 'Clear selection', icon: X, run: () => clearBugSelection() },
    ] : []),
    { id: 'kanban:undo', label: 'Undo', hotkey: 'Ctrl Z', icon: Undo2, run: () => doc.undo() },
    { id: 'kanban:redo', label: 'Redo', hotkey: 'Ctrl Y', icon: Redo2, run: () => doc.redo() },
  ], [
    { keys: 'Drag', desc: 'Move a bug to another column (selected bugs move together)' },
    ...COMMON_EDITOR_SHORTCUTS,
  ]);

  return (
    <div className="h-full flex flex-col bg-bg">
      {/* Toolbar */}
      <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-bg px-3 [scrollbar-width:thin]">
        <button onClick={doc.undo} disabled={!doc.canUndo} className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo"><Undo2 className="w-4 h-4" /></button>
        <button onClick={doc.redo} disabled={!doc.canRedo} className="icon-btn" title="Redo (Ctrl+Y)" aria-label="Redo"><Redo2 className="w-4 h-4" /></button>
        <span className="mx-1 h-4 w-px shrink-0 bg-border" />
        <button onClick={handleOpenCreate} className="btn-tool" title="Report a bug">
          <Plus className="w-3.5 h-3.5" /> Report bug
        </button>
        <div className="relative ml-2 w-44 shrink-0">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter bugs"
            aria-label="Filter bugs by title, description, or tags"
            className="h-7 w-full rounded-md border border-border bg-surface-raised pl-7 pr-2 text-[12px] text-content outline-none placeholder:text-faint focus:border-accent"
          />
        </div>
        <select
          value={filterSeverity}
          onChange={(e) => setFilterSeverity(e.target.value as 'All' | BugSeverity)}
          aria-label="Filter by severity"
          title="Filter by severity"
          className={`h-7 shrink-0 rounded-md border bg-surface-raised px-1.5 text-[12px] outline-none focus:border-accent ${filterSeverity === 'All' ? 'border-border text-muted' : 'border-accent/60 text-content'}`}
        >
          <option value="All">Any severity</option>
          {(['Critical', 'High', 'Medium', 'Low'] as const).map(sev => <option key={sev} value={sev}>{sev}</option>)}
        </select>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value as 'All' | BugStatus)}
          aria-label="Show one column"
          title="Show one column"
          className={`h-7 shrink-0 rounded-md border bg-surface-raised px-1.5 text-[12px] outline-none focus:border-accent ${filterStatus === 'All' ? 'border-border text-muted' : 'border-accent/60 text-content'}`}
        >
          <option value="All">All columns</option>
          {BUG_COLUMNS.map(status => <option key={status} value={status}>{status}</option>)}
        </select>
        <label className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-surface-raised pl-1.5 text-[12px] text-muted focus-within:border-accent" title="Sort cards in each column">
          <ArrowUpDown className="h-3.5 w-3.5 text-faint" />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as BugSort)}
            aria-label="Sort bugs"
            className="h-full bg-transparent pr-1 text-[12px] text-muted outline-none"
          >
            <option value="Newest">Newest</option>
            <option value="Oldest">Oldest</option>
            <option value="Severity">Severity</option>
            <option value="Due Date">Due date</option>
          </select>
        </label>
        {(searchQuery || filterSeverity !== 'All' || filterStatus !== 'All' || sortBy !== 'Newest') && (
          <button onClick={resetBoardFilters} className="icon-btn" title="Clear filters" aria-label="Clear filters">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        <span className="ml-auto shrink-0 pl-3 text-[11px] tabular-nums text-faint">
          {filteredBugs.length === bugs.length ? `${bugs.length} bug${bugs.length === 1 ? '' : 's'}` : `${filteredBugs.length} of ${bugs.length} bugs`}
        </span>
      </div>

      {selectedBugIds.length > 0 && (
        <div className="border-b border-border bg-surface px-6 py-3">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/30 bg-accent/5 p-3">
            <span className="text-xs font-medium text-accent">
              {selectedBugIds.length} selected
            </span>
            <button
              onClick={clearBugSelection}
              className="rounded-md border border-border-strong bg-bg px-2.5 py-1 text-[11px] text-content hover:text-content"
            >
              Clear Selection
            </button>
            <button
              onClick={deleteSelectedBugs}
              className="ml-auto rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1 text-[11px] text-danger hover:bg-danger/20"
            >
              Delete Selected
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-x-auto p-4">
        <div className={`flex gap-3 h-full ${visibleColumns.length === 1 ? 'min-w-[320px]' : 'min-w-[1000px]'}`}>
          {visibleColumns.map(status => {
             const colBugs = filteredBugs.filter(b => b.status === status);
             const isActiveDrop = activeDropZone === status;
             const shouldVirtualize = colBugs.length > 32;
             const viewportHeight = columnViewportHeights[status] || 600;
             const scrollTop = columnScrollTop[status] || 0;
             // Cards vary in height; render enough that shorter ones still fill the view.
             const virtualCount = Math.ceil(viewportHeight / Math.max(60, cardEstimate * 0.7)) + COLUMN_OVERSCAN * 2;
             const virtualStart = shouldVirtualize ? Math.max(0, Math.floor(scrollTop / cardEstimate) - COLUMN_OVERSCAN) : 0;
             const virtualEnd = shouldVirtualize ? Math.min(colBugs.length, virtualStart + virtualCount) : colBugs.length;
             const visibleBugs = shouldVirtualize ? colBugs.slice(virtualStart, virtualEnd) : colBugs;
             const topSpacerHeight = shouldVirtualize ? virtualStart * cardEstimate : 0;
             const bottomSpacerHeight = shouldVirtualize ? Math.max(0, (colBugs.length - virtualEnd) * cardEstimate) : 0;
             
             return (
               <div 
                  key={status}
                  onDragOver={(e) => handleDragOver(e, status)}
                  onDrop={(e) => handleDrop(e, status)}
                  className={`
                    flex-1 flex flex-col min-w-[280px] h-full rounded-lg overflow-hidden transition-colors
                    ${isActiveDrop ? 'bg-accent/5 ring-1 ring-accent/40' : 'bg-surface'}
                  `}
               >
                 <div className="sticky top-0 flex h-10 items-center gap-2 px-3">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${BUG_STATUS_DOT[status] || 'bg-faint'}`} />
                    <h4 className={`text-sm font-medium transition-colors ${isActiveDrop ? 'text-accent' : 'text-content'}`}>{status}</h4>
                    <span className="count">{colBugs.length}</span>
                 </div>
                 
                 <div
                    ref={setColumnBodyRef(status)}
                    onScroll={handleColumnScroll(status)}
                    className="flex-1 overflow-y-auto px-2 pb-2 space-y-2 custom-scrollbar"
                 >
                    {topSpacerHeight > 0 && <div style={{ height: topSpacerHeight }} />}
                     {visibleBugs.map(bug => {
                       const isSelected = selectedBugSet.has(bug.id);

                       return (
                        <div 
                          key={bug.id}
                          data-item-id={bug.id}
                          draggable
                          onDragStart={(e) => handleDragStart(e, bug.id)}
                          onDragEnd={handleDragEnd}
                          className={`border bg-surface p-4 rounded-lg shadow-sm transition-colors group cursor-grab active:cursor-grabbing ${draggedBugIds.includes(bug.id) ? 'opacity-40 grayscale border-dashed border-border-strong' : 'opacity-100'} ${isSelected ? 'border-accent/60 ring-2 ring-accent/20' : 'border-border hover:border-border-strong'}`}
                        >
                         <div className="flex justify-between items-start mb-2 relative">
                            <span className={`text-[11px] font-medium px-2 py-0.5 rounded border flex items-center gap-1 pointer-events-none ${getSeverityColor(bug.severity)}`}>
                              {getSeverityIcon(bug.severity)}
                              {bug.severity}
                            </span>
                            <div className="flex items-center gap-1 relative z-20">
                                <button
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      toggleBugSelection(bug.id);
                                    }}
                                    className="rounded-md p-1 text-faint transition-colors hover:bg-surface-hover hover:text-content"
                                    title={isSelected ? 'Deselect bug' : 'Select bug'}
                                >
                                    <span className={`flex h-4 w-4 items-center justify-center rounded border ${isSelected ? 'border-accent bg-accent text-accent-content' : 'border-border-strong bg-bg text-transparent group-hover:text-muted'}`}>
                                      <Check className="h-3 w-3" />
                                    </span>
                                </button>
                                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                 {onCreateTask && taskFile && !(bug.taskId && taskById.has(bug.taskId)) && (
                                   <button
                                     onClick={(e) => { e.preventDefault(); e.stopPropagation(); createTaskForBug(bug); }}
                                     className="p-1 text-faint hover:text-accent hover:bg-surface-hover rounded cursor-pointer"
                                     title="Create a task to fix this bug"
                                     aria-label="Create task"
                                   >
                                     <ListPlus className="w-4 h-4" />
                                   </button>
                                 )}
                                 <button 
                                     onClick={(e) => handleOpenEdit(e, bug)}
                                     className="p-1 text-faint hover:text-accent hover:bg-surface-hover rounded cursor-pointer"
                                    title="Edit Bug"
                                >
                                    <Pencil className="w-4 h-4" />
                                </button>
                                <button 
                                    onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        deleteBug(bug.id);
                                    }} 
                                    className="p-1 text-faint hover:text-danger hover:bg-surface-hover rounded cursor-pointer"
                                    title="Delete Bug"
                                 >
                                     <Trash2 className="w-4 h-4" />
                                 </button>
                                </div>
                            </div>
                         </div>
                         <h5 className="text-sm font-medium text-content mb-1 pointer-events-none">{bug.title}</h5>
                          <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px] text-faint">
                            {bug.dueDate && (
                              <span className="inline-flex items-center gap-1 rounded border border-border-strong bg-bg px-1.5 py-0.5">
                                <Calendar className="h-3 w-3" /> {new Date(bug.dueDate).toLocaleDateString()}
                             </span>
                           )}
                           {bug.reproducible === false && (
                             <span className="rounded border border-border-strong bg-bg px-1.5 py-0.5 text-muted">Intermittent</span>
                           )}
                         </div>
                         {bug.tags && bug.tags.length > 0 && (
                           <div className="mb-2 flex flex-wrap gap-1">
                             {bug.tags.map(tag => (
                               <span key={`${bug.id}-${tag}`} className="rounded bg-surface-raised/80 px-1.5 py-0.5 text-[11px] text-content">
                                 #{tag}
                               </span>
                             ))}
                           </div>
                         )}
                         {bug.description && (
                           <p className="text-xs text-faint line-clamp-2 mb-3 break-words">
                             <LinkedText text={bug.description} files={projectFiles} onOpenHref={onOpenHref} />
                           </p>
                         )}
                         {bug.taskId && taskFile && (() => {
                           const task = taskById.get(bug.taskId);
                           return (
                             <button
                               type="button"
                               onClick={(e) => { e.stopPropagation(); onOpenItem?.(taskFile.id, bug.taskId!); }}
                               title={task ? `Fixed by task: ${task.label}` : 'The linked task was deleted'}
                               className={`mb-1 flex max-w-full items-center gap-1 rounded border border-border bg-bg px-1.5 py-0.5 text-[11px] hover:border-border-strong ${!task ? 'text-faint line-through' : task.done ? 'text-success' : 'text-muted hover:text-content'}`}
                             >
                               <CheckSquare className="h-3 w-3 shrink-0" />
                               <span className="truncate">Task · {task ? task.group : 'deleted'}</span>
                             </button>
                           );
                         })()}
                         
                         <div className="flex justify-between items-center mt-3 pt-3 border-t border-border pointer-events-auto relative z-10">
                           {status !== 'Open' ? (
                             <button 
                               onClick={() => updateStatus(bug.id, BUG_COLUMNS[BUG_COLUMNS.indexOf(status) - 1])}
                               className="text-xs text-faint hover:text-content flex items-center gap-1 hover:bg-surface-hover px-2 py-1 rounded transition-colors"
                             >
                               <ChevronLeft className="w-3 h-3" /> Prev
                             </button>
                           ) : <div></div>}
                           
                           {status !== 'Closed' ? (
                             <button 
                               onClick={() => updateStatus(bug.id, BUG_COLUMNS[BUG_COLUMNS.indexOf(status) + 1])}
                               className="text-xs text-faint hover:text-content flex items-center gap-1 hover:bg-surface-hover px-2 py-1 rounded transition-colors"
                             >
                               Next <ChevronRight className="w-3 h-3" />
                             </button>
                           ) : <div></div>}
                         </div>
                       </div>
                     )})}
                    {bottomSpacerHeight > 0 && <div style={{ height: bottomSpacerHeight }} />}
                    {colBugs.length === 0 && (
                      <div className={`text-center py-8 pointer-events-none transition-opacity ${isActiveDrop ? 'opacity-50 text-accent' : 'text-faint'}`}>
                        <div className="text-sm">{isActiveDrop ? 'Move here' : 'No bugs'}</div>
                      </div>
                    )}
                 </div>
               </div>
             )
          })}
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-surface border border-border rounded-xl w-full max-w-2xl p-6 shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-lg font-medium text-content">{editingBug ? 'Edit bug report' : 'Report bug'}</h2>
              <button onClick={resetForm} className="text-faint hover:text-content">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-muted mb-1">Title</label>
                <input
                  autoFocus
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full bg-bg border border-border-strong/80 rounded-lg px-3 py-2 text-[0.8125rem] text-content placeholder:text-faint hover:border-border-strong focus:border-accent focus:ring-2 focus:ring-accent/25 outline-none transition-[border-color,box-shadow]"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-muted mb-1">Severity</label>
                <div className="grid grid-cols-4 gap-2">
                  {(['Low', 'Medium', 'High', 'Critical'] as const).map((sev) => (
                    <button
                      key={sev}
                      type="button"
                      onClick={() => setNewSeverity(sev)}
                      className={`py-2 px-1 rounded-lg text-xs font-medium border transition-colors ${
                        newSeverity === sev
                          ? 'bg-surface-raised border-border-strong text-content ring-1 ring-accent'
                          : 'bg-bg border-border text-muted hover:bg-surface-hover'
                      }`}
                    >
                      {sev}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-muted mb-1">Status</label>
                  <select
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value as BugStatus)}
                    className="w-full bg-bg border border-border-strong/80 rounded-lg px-3 py-2 text-[0.8125rem] text-content placeholder:text-faint hover:border-border-strong focus:border-accent focus:ring-2 focus:ring-accent/25 outline-none transition-[border-color,box-shadow]"
                  >
                      {BUG_COLUMNS.map(status => (
                        <option key={status} value={status}>{status}</option>
                      ))}
                    </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-muted mb-1">Target Date</label>
                  <input
                    type="date"
                    value={newDueDate}
                    onChange={(e) => setNewDueDate(e.target.value)}
                    className="w-full bg-bg border border-border-strong/80 rounded-lg px-3 py-2 text-[0.8125rem] text-content placeholder:text-faint hover:border-border-strong focus:border-accent focus:ring-2 focus:ring-accent/25 outline-none transition-[border-color,box-shadow] [color-scheme:dark]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-muted mb-1">Tags</label>
                <input
                  type="text"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  className="w-full bg-bg border border-border-strong/80 rounded-lg px-3 py-2 text-[0.8125rem] text-content placeholder:text-faint hover:border-border-strong focus:border-accent focus:ring-2 focus:ring-accent/25 outline-none transition-[border-color,box-shadow]"
                  placeholder="rendering, crash, multiplayer"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-muted mb-1">Reproducibility</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setNewReproducible(true)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      newReproducible ? 'border-border-strong bg-surface-raised text-content' : 'border-border bg-bg text-muted hover:bg-surface-hover'
                    }`}
                  >
                    Always Reproducible
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewReproducible(false)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      !newReproducible ? 'border-border-strong bg-surface-raised text-content' : 'border-border bg-bg text-muted hover:bg-surface-hover'
                    }`}
                  >
                    Intermittent
                  </button>
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-muted">Description</label>
                  <div className="relative" ref={linkPickerRef}>
                    <button
                      type="button"
                      onClick={toggleLinkPicker}
                      disabled={linkableFiles.length === 0}
                      className="text-xs text-accent hover:text-accent disabled:text-faint disabled:cursor-not-allowed flex items-center gap-1"
                      title={linkableFiles.length === 0 ? 'No files available to link' : 'Insert File Link'}
                    >
                      <LinkIcon className="w-3 h-3" /> Link File
                    </button>
                    {linkPickerOpen && (
                      <div className="absolute right-0 top-5 z-30 w-72 rounded-md border border-border-strong bg-surface p-2 shadow-lg">
                        <input
                          type="text"
                          value={linkPickerQuery}
                          onChange={(e) => setLinkPickerQuery(e.target.value)}
                          placeholder="Search files..."
                          className="mb-2 w-full rounded border border-border-strong bg-bg px-2 py-1.5 text-xs text-content focus:outline-none focus:border-accent"
                          autoFocus
                        />
                        <div className="max-h-44 overflow-y-auto space-y-1 custom-scrollbar">
                          {filteredLinkableFiles.length === 0 ? (
                            <p className="px-2 py-2 text-xs text-faint">No matching files.</p>
                          ) : (
                            filteredLinkableFiles.map(file => (
                              <button
                                key={file.id}
                                type="button"
                                onClick={() => appendFileLinkToDescription(file.id)}
                                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-content transition hover:bg-surface-hover hover:text-content"
                                title={file.id}
                              >
                                <span className="truncate pr-2">{file.name}</span>
                                <span className="text-[11px] text-faint">{file.id.slice(0, 8)}</span>
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                <textarea
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  onDragOver={handleDescriptionDragOver}
                  onDrop={handleDescriptionDrop}
                  className="w-full bg-bg border border-border-strong/80 rounded-lg px-3 py-2 text-[0.8125rem] text-content placeholder:text-faint hover:border-border-strong focus:border-accent focus:ring-2 focus:ring-accent/25 outline-none transition-[border-color,box-shadow] min-h-[100px]"
                  placeholder="Steps to reproduce..."
                />
              </div>
              
              <div className="pt-4 border-t border-border">
                <button
                  type="submit"
                  className="btn-ink w-full"
                >
                  {editingBug ? 'Save Changes' : 'Create Ticket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default KanbanBoard;
