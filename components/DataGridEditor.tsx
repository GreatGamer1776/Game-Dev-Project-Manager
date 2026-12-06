import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  Download,
  Hash,
  Plus,
  Search,
  ToggleLeft,
  Type as TypeIcon,
  Trash2,
  Upload,
  Undo2,
  Redo2,
  Link2,
  X
} from 'lucide-react';
import { EditorProps, ProjectFile } from '../types';
import SearchPicker from './ui/SearchPicker';
import { linkPickerItems } from './ui/linkTargets';
import { describeHref } from './ui/LinkedText';
import { showMenu } from '../stores/useMenuStore';
import { useEditorDocument } from '../hooks/useEditorDocument';
import { useItemNavigation, revealItemElement } from '../hooks/useItemNavigation';
import { confirmDialog, toast } from '../stores/useUiStore';
import { uid } from '../utils/id';
import { useEditorCommands, COMMON_EDITOR_SHORTCUTS } from '../stores/useEditorCommandStore';

interface GridColumn {
  id: string;
  name: string;
  type: 'text' | 'number' | 'boolean' | 'link';
}

interface GridRow {
  id: string;
  [key: string]: any;
}

interface GridData {
  columns: GridColumn[];
  rows: GridRow[];
}

type SortDirection = 'asc' | 'desc' | null;

const ROW_HEIGHT = 50;
const ROW_OVERSCAN = 10;

const normalizeInitialData = (content: any): GridData => {
  const defaultColumns: GridColumn[] = [
    { id: 'col_1', name: 'Name', type: 'text' },
    { id: 'col_2', name: 'Priority', type: 'text' },
    { id: 'col_3', name: 'Estimate', type: 'number' }
  ];

  const rawColumns = Array.isArray(content?.columns) ? content.columns : [];
  const columns: GridColumn[] = rawColumns.length
    ? rawColumns.map((column: any, index: number) => ({
        id: typeof column?.id === 'string' ? column.id : `col_${index + 1}`,
        name: typeof column?.name === 'string' && column.name.trim() ? column.name : `Column ${index + 1}`,
        type: column?.type === 'number' || column?.type === 'boolean' || column?.type === 'link' ? column.type : 'text'
      }))
    : defaultColumns;

  const rawRows = Array.isArray(content?.rows) ? content.rows : [];
  const rows: GridRow[] = rawRows.map((row: any) => {
    const normalized: GridRow = { id: typeof row?.id === 'string' ? row.id : uid() };
    for (const col of columns) {
      normalized[col.id] = row?.[col.id] ?? defaultValueForType(col.type);
    }
    return normalized;
  });

  return { columns, rows };
};

const defaultValueForType = (type: GridColumn['type']) => {
  if (type === 'number') return 0;
  if (type === 'boolean') return false;
  return '';
};

const toBoolean = (value: unknown): boolean => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return ['true', '1', 'yes', 'y'].includes(normalized);
};

const toNumber = (value: unknown): number | '' => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : '';
  }
  return '';
};

const castForColumnType = (value: unknown, type: GridColumn['type']) => {
  if (type === 'boolean') return toBoolean(value);
  if (type === 'number') return toNumber(value);
  return value == null ? '' : String(value);
};

const compareValues = (a: unknown, b: unknown, type: GridColumn['type']) => {
  if (type === 'number') {
    const aNum = toNumber(a);
    const bNum = toNumber(b);
    const aVal = aNum === '' ? Number.POSITIVE_INFINITY : aNum;
    const bVal = bNum === '' ? Number.POSITIVE_INFINITY : bNum;
    return aVal - bVal;
  }
  if (type === 'boolean') {
    return Number(toBoolean(a)) - Number(toBoolean(b));
  }
  return String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true, sensitivity: 'base' });
};

const escapeCsvCell = (value: unknown) => {
  const text = value == null ? '' : String(value);
  if (!/[",\n]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
};

const parseCsvLine = (line: string): string[] => {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === ',' && !inQuotes) {
      cells.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current);
  return cells;
};

const detectImportedType = (values: string[]): GridColumn['type'] => {
  const nonEmpty = values.map(v => v.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return 'text';

  const allBoolean = nonEmpty.every(v => ['true', 'false', '1', '0', 'yes', 'no', 'y', 'n'].includes(v.toLowerCase()));
  if (allBoolean) return 'boolean';

  const allNumber = nonEmpty.every(v => Number.isFinite(Number(v)));
  if (allNumber) return 'number';

  return 'text';
};

const parseCsvToGrid = (text: string): GridData => {
  const lines = text.replace(/\r/g, '').split('\n').filter(line => line.trim().length > 0);
  if (lines.length === 0) {
    throw new Error('CSV is empty.');
  }

  const headers = parseCsvLine(lines[0]).map((header, index) => header.trim() || `Column ${index + 1}`);
  const parsedRows = lines.slice(1).map(line => {
    const cells = parseCsvLine(line);
    while (cells.length < headers.length) cells.push('');
    return cells.slice(0, headers.length);
  });

  const detectedTypes = headers.map((_, index) => detectImportedType(parsedRows.map(row => row[index] || '')));
  const columns: GridColumn[] = headers.map((name, index) => ({
    id: uid(),
    name,
    type: detectedTypes[index]
  }));

  const rows: GridRow[] = parsedRows.map(cells => {
    const row: GridRow = { id: uid() };
    columns.forEach((column, index) => {
      row[column.id] = castForColumnType(cells[index], column.type);
    });
    return row;
  });

  return { columns, rows };
};

const TYPE_LABEL: Record<GridColumn['type'], string> = { text: 'Text', number: 'Number', boolean: 'Checkbox', link: 'Link' };
const TYPE_ICON: Record<GridColumn['type'], React.ComponentType<{ className?: string }>> = { text: TypeIcon, number: Hash, boolean: ToggleLeft, link: Link2 };

/**
 * A link cell: shows what it points at (a file, a task or other item, a web
 * page) and follows it on click. Empty, it offers the link picker;
 * double-click edits the address as text (for web links).
 */
const LinkCell: React.FC<{
  value: string;
  files: ProjectFile[];
  onChange: (value: string) => void;
  onOpenHref?: (href: string, newTab?: boolean) => void;
  onPick: (anchor: HTMLElement) => void;
}> = ({ value, files, onChange, onOpenHref, onPick }) => {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <input
        autoFocus
        defaultValue={value}
        placeholder="https://… or pick a file"
        onBlur={e => { onChange(e.target.value.trim()); setEditing(false); }}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setEditing(false);
        }}
        className="w-full bg-surface border border-accent rounded px-2 py-1.5 text-sm text-content focus:outline-none"
      />
    );
  }
  if (!value) {
    return (
      <button
        type="button"
        onClick={e => onPick(e.currentTarget)}
        onDoubleClick={() => setEditing(true)}
        title="Link to a file or item — double-click to type a web address"
        className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-xs text-faint hover:bg-surface-hover hover:text-content"
      >
        <Link2 className="h-3.5 w-3.5" /> Link…
      </button>
    );
  }
  const { exists, title, label } = describeHref(value, files);
  return (
    <div className="group/link flex items-center gap-1">
      <button
        type="button"
        onClick={e => onOpenHref?.(value, e.ctrlKey || e.metaKey)}
        onDoubleClick={() => setEditing(true)}
        title={`${title} — double-click to edit`}
        className={`min-w-0 flex-1 truncate rounded px-2 py-1.5 text-left text-sm underline underline-offset-2 hover:bg-surface-hover ${exists ? 'text-accent' : 'text-faint line-through'}`}
      >
        {label}
      </button>
      <button type="button" onClick={e => onPick(e.currentTarget)} className="icon-btn h-6 w-6 opacity-0 group-hover/link:opacity-100" title="Change link" aria-label="Change link">
        <Link2 className="h-3.5 w-3.5" />
      </button>
      <button type="button" onClick={() => onChange('')} className="icon-btn h-6 w-6 opacity-0 group-hover/link:opacity-100" title="Remove link" aria-label="Remove link">
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};

type Updater<V> = V | ((current: V) => V);
const applyUpdater = <V,>(value: Updater<V>, current: V): V =>
  (typeof value === 'function' ? (value as (c: V) => V)(current) : value);

const DataGridEditor: React.FC<EditorProps> = ({ initialContent, onSave, fileName, instanceId, isActive, activeFileId, navigationTarget, onNavigationHandled, projectFiles = [], onOpenHref }) => {
  const doc = useEditorDocument<GridData>(() => normalizeInitialData(initialContent), onSave, {
    content: initialContent, parse: normalizeInitialData, instanceId, isActive,
  });
  const { columns, rows } = doc.data;
  const setColumns = (next: Updater<GridColumn[]>, batch = false) =>
    doc.update(grid => ({ ...grid, columns: applyUpdater(next, grid.columns) }), { batch });
  const setRows = (next: Updater<GridRow[]>, batch = false) =>
    doc.update(grid => ({ ...grid, rows: applyUpdater(next, grid.rows) }), { batch });
  const [searchQuery, setSearchQuery] = useState('');
  const [linkPicker, setLinkPicker] = useState<{ rowId: string; column: GridColumn; anchor: HTMLElement } | null>(null);
  const linkItems = useMemo(() => (linkPicker ? linkPickerItems(projectFiles, activeFileId) : []), [linkPicker, projectFiles, activeFileId]);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [sortColumnId, setSortColumnId] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(null);
  const [focusColumnId, setFocusColumnId] = useState<string | null>(null);

  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  useEffect(() => {
    const updateViewportHeight = () => {
      setViewportHeight(tableScrollRef.current?.clientHeight || 600);
    };
    updateViewportHeight();
    window.addEventListener('resize', updateViewportHeight);
    return () => window.removeEventListener('resize', updateViewportHeight);
  }, []);

  useEffect(() => {
    const existing = new Set(rows.map(row => row.id));
    setSelectedRowIds(prev => {
      const next = new Set<string>();
      prev.forEach(id => {
        if (existing.has(id)) next.add(id);
      });
      return next;
    });
  }, [rows]);

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return rows;

    return rows.filter(row => {
      if (row.id.toLowerCase().includes(query)) return true;
      return columns.some(column => String(row[column.id] ?? '').toLowerCase().includes(query));
    });
  }, [columns, rows, searchQuery]);

  const displayedRows = useMemo(() => {
    if (!sortColumnId || !sortDirection) return filteredRows;
    const column = columns.find(col => col.id === sortColumnId);
    if (!column) return filteredRows;

    const sorted = [...filteredRows].sort((a, b) => {
      const result = compareValues(a[column.id], b[column.id], column.type);
      return sortDirection === 'asc' ? result : -result;
    });
    return sorted;
  }, [columns, filteredRows, sortColumnId, sortDirection]);

  // A followed link, search result, or outline click: clear the search,
  // scroll the (virtualized) table to the row, and highlight it.
  const [pendingRevealId, setPendingRevealId] = useState<string | null>(null);
  useItemNavigation(navigationTarget, activeFileId, onNavigationHandled, target => {
    if (!target.itemId || !doc.dataRef.current.rows.some(r => r.id === target.itemId)) return;
    setSearchQuery('');
    setPendingRevealId(target.itemId);
  });
  useEffect(() => {
    if (!pendingRevealId) return;
    setPendingRevealId(null);
    const index = displayedRows.findIndex(r => r.id === pendingRevealId);
    const el = tableScrollRef.current;
    if (index < 0 || !el) return;
    const top = Math.max(0, index * ROW_HEIGHT - el.clientHeight / 2);
    el.scrollTop = top;
    setScrollTop(top);
    revealItemElement(instanceId, pendingRevealId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRevealId]);

  const totalRows = displayedRows.length;
  const visibleRowCount = Math.ceil(viewportHeight / ROW_HEIGHT) + ROW_OVERSCAN * 2;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - ROW_OVERSCAN);
  const endIndex = Math.min(totalRows, startIndex + visibleRowCount);
  const visibleRows = displayedRows.slice(startIndex, endIndex);
  const topSpacerHeight = startIndex * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalRows - endIndex) * ROW_HEIGHT);
  const allVisibleSelected = displayedRows.length > 0 && displayedRows.every(row => selectedRowIds.has(row.id));

  /** Adds a column with a placeholder name and puts the cursor in its name so it can be typed over. */
  const addColumn = (type: GridColumn['type'] = 'text') => {
    const nextColumn: GridColumn = { id: uid(), name: `Column ${columns.length + 1}`, type };
    setColumns(prev => [...prev, nextColumn]);
    setRows(prev => prev.map(row => ({ ...row, [nextColumn.id]: defaultValueForType(type) })));
    setFocusColumnId(nextColumn.id);
  };

  const addRow = () => {
    const newRow: GridRow = { id: uid() };
    columns.forEach(column => {
      newRow[column.id] = defaultValueForType(column.type);
    });
    setRows(prev => [...prev, newRow]);
    setSearchQuery('');
    // Scroll the new row into view and put the cursor in its first cell.
    window.setTimeout(() => {
      const el = tableScrollRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
      window.setTimeout(() => el.querySelector<HTMLInputElement>(`[data-row="${newRow.id}"] input`)?.focus(), 30);
    }, 0);
  };

  const updateCell = (rowId: string, column: GridColumn, value: unknown) => {
    setRows(prev => prev.map(row => (row.id === rowId ? { ...row, [column.id]: castForColumnType(value, column.type) } : row)), true);
  };

  const updateColumnName = (columnId: string, name: string) => {
    setColumns(prev => prev.map(column => (column.id === columnId ? { ...column, name } : column)), true);
  };

  const updateColumnType = (columnId: string, type: GridColumn['type']) => {
    setColumns(prev => prev.map(column => (column.id === columnId ? { ...column, type } : column)));
    setRows(prev =>
      prev.map(row => ({
        ...row,
        [columnId]: castForColumnType(row[columnId], type)
      }))
    );
  };

  const deleteColumn = async (columnId: string) => {
    const column = columns.find(c => c.id === columnId);
    if (!column) return;
    const confirmed = await confirmDialog({
      title: `Delete "${column.name}" column?`,
      message: 'This removes all values in that column.',
      confirmText: 'Delete column',
      danger: true,
    });
    if (!confirmed) return;

    setColumns(prev => prev.filter(c => c.id !== columnId));
    setRows(prev =>
      prev.map(row => {
        const next = { ...row };
        delete next[columnId];
        return next;
      })
    );

    if (sortColumnId === columnId) {
      setSortColumnId(null);
      setSortDirection(null);
    }
  };

  const deleteRow = (rowId: string) => {
    setRows(prev => prev.filter(row => row.id !== rowId));
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      next.delete(rowId);
      return next;
    });
  };

  const deleteSelectedRows = async () => {
    if (selectedRowIds.size === 0) return;
    const confirmed = await confirmDialog({
      title: `Delete ${selectedRowIds.size} selected row${selectedRowIds.size === 1 ? '' : 's'}?`,
      confirmText: 'Delete rows',
      danger: true,
    });
    if (!confirmed) return;
    setRows(prev => prev.filter(row => !selectedRowIds.has(row.id)));
    setSelectedRowIds(new Set());
  };

  const toggleRowSelection = (rowId: string) => {
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = displayedRows.map(row => row.id);
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleIds.forEach(id => next.delete(id));
      } else {
        visibleIds.forEach(id => next.add(id));
      }
      return next;
    });
  };

  const toggleSort = (columnId: string) => {
    if (sortColumnId !== columnId) {
      setSortColumnId(columnId);
      setSortDirection('asc');
      return;
    }
    if (sortDirection === 'asc') {
      setSortDirection('desc');
      return;
    }
    if (sortDirection === 'desc') {
      setSortColumnId(null);
      setSortDirection(null);
      return;
    }
    setSortDirection('asc');
  };

  const exportCsv = () => {
    const header = columns.map(column => escapeCsvCell(column.name)).join(',');
    const body = rows.map(row => columns.map(column => escapeCsvCell(row[column.id])).join(',')).join('\n');
    const csv = `${header}\n${body}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${fileName}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const importCsv = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv';
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    document.body.appendChild(input);

    input.onchange = async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;

      try {
        const text = await file.text();
        const parsed = parseCsvToGrid(text);
        if (rows.length > 0 || columns.length > 0) {
          const confirmed = await confirmDialog({
            title: 'Replace current grid?',
            message: 'The imported CSV will replace all existing columns and rows.',
            confirmText: 'Replace',
            danger: true,
          });
          if (!confirmed) return;
        }
        setColumns(parsed.columns);
        setRows(parsed.rows);
        setSelectedRowIds(new Set());
        setSortColumnId(null);
        setSortDirection(null);
        setSearchQuery('');
      } catch (error) {
        console.error(error);
        toast.error('Failed to import CSV.');
      }
    };
    input.click();
  };

  const renderSortIcon = (columnId: string) => {
    if (sortColumnId !== columnId || !sortDirection) return <ArrowUpDown className="h-3.5 w-3.5" />;
    return sortDirection === 'asc' ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />;
  };

  // The command palette and help dialog show these while this tab is active.
  useEditorCommands(instanceId, 'Data grid', [
    { id: 'grid:add-row', label: 'Add row', icon: Plus, run: () => addRow() },
    { id: 'grid:add-column', label: 'Add column', icon: Plus, run: () => addColumn('text') },
    { id: 'grid:add-link-column', label: 'Add link column', icon: Link2, run: () => addColumn('link') },
    ...(selectedRowIds.size > 0 ? [{ id: 'grid:delete-selected', label: `Delete ${selectedRowIds.size} selected row${selectedRowIds.size === 1 ? '' : 's'}`, icon: Trash2, run: () => void deleteSelectedRows() }] : []),
    { id: 'grid:export', label: 'Export as CSV', icon: Download, run: () => exportCsv() },
    { id: 'grid:import', label: 'Import CSV…', icon: Upload, run: () => importCsv() },
    { id: 'grid:undo', label: 'Undo', hotkey: 'Ctrl Z', icon: Undo2, run: () => doc.undo() },
    { id: 'grid:redo', label: 'Redo', hotkey: 'Ctrl Y', icon: Redo2, run: () => doc.redo() },
  ], [
    { keys: 'Tab', desc: 'Next cell' },
    { keys: 'Double-click', desc: 'Edit a link cell as text (for web addresses)' },
    ...COMMON_EDITOR_SHORTCUTS,
  ]);

  return (
    <div className="h-full flex flex-col bg-bg">
      <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-bg px-3 [scrollbar-width:thin]">
        <button onClick={doc.undo} disabled={!doc.canUndo} className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo"><Undo2 className="w-4 h-4" /></button>
        <button onClick={doc.redo} disabled={!doc.canRedo} className="icon-btn" title="Redo (Ctrl+Y)" aria-label="Redo"><Redo2 className="w-4 h-4" /></button>
        <span className="mx-1 h-4 w-px shrink-0 bg-border" />
        <button onClick={addRow} className="btn-tool">
          <Plus className="w-3.5 h-3.5" /> Row
        </button>
        <button onClick={() => addColumn()} className="btn-tool" title="Add a column">
          <Plus className="w-3.5 h-3.5" /> Column
        </button>
        {selectedRowIds.size > 0 && (
          <button onClick={deleteSelectedRows} className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] text-muted hover:bg-danger/10 hover:text-danger">
            <Trash2 className="w-3.5 h-3.5" /> Delete {selectedRowIds.size} row{selectedRowIds.size === 1 ? '' : 's'}
          </button>
        )}
        <div className="relative ml-2 w-56 shrink-0">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter rows…"
            aria-label="Filter rows"
            className="h-7 w-full rounded-md border border-border bg-surface-raised pl-7 pr-2 text-[12px] text-content outline-none placeholder:text-faint focus:border-accent"
          />
        </div>
        <span className="ml-auto shrink-0 pl-3 text-[11px] tabular-nums text-faint">
          {displayedRows.length === rows.length ? `${rows.length} row${rows.length === 1 ? '' : 's'}` : `${displayedRows.length} of ${rows.length} rows`} · {columns.length} column{columns.length === 1 ? '' : 's'}
        </span>
        <button onClick={importCsv} className="icon-btn shrink-0" title="Import CSV" aria-label="Import CSV"><Upload className="w-4 h-4" /></button>
        <button onClick={exportCsv} className="icon-btn shrink-0" title="Export CSV" aria-label="Export CSV"><Download className="w-4 h-4" /></button>
      </div>

      <div
        ref={tableScrollRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-auto custom-scrollbar p-6"
      >
        <div className="min-w-full inline-block align-middle">
          <div className="border border-border rounded-lg overflow-hidden bg-bg">
            <table className="min-w-full">
              <thead className="sticky top-0 z-10 bg-surface border-b border-border">
                <tr>
                  <th className="w-10 px-2 py-2 text-left">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={allVisibleSelected}
                      onClick={toggleSelectAllVisible}
                      className={`inline-flex h-5 w-5 items-center justify-center rounded border transition-colors focus:outline-none focus:ring-2 focus:ring-accent/70 focus:ring-offset-1 focus:ring-offset-surface ${
                        allVisibleSelected
                          ? 'border-accent bg-accent text-accent-content'
                          : 'border-border-strong bg-surface text-transparent hover:border-content hover:bg-surface-hover'
                      }`}
                      aria-label="Select all visible rows"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </th>
                  <th className="w-12 px-2 py-2 text-left eyebrow">#</th>
                  {columns.map((column) => (
                    <th key={column.id} className="min-w-[220px] px-2 py-2 text-left align-top border-l border-border">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title={`${TYPE_LABEL[column.type]} column — click to change type`}
                          aria-label={`Change type of ${column.name}`}
                          onClick={(e) => showMenu(e, (['text', 'number', 'boolean', 'link'] as GridColumn['type'][]).map(t => ({
                            label: TYPE_LABEL[t], icon: TYPE_ICON[t], checked: column.type === t, onSelect: () => updateColumnType(column.id, t),
                          })), 'below')}
                          className="flex shrink-0 items-center rounded p-1 text-faint hover:bg-surface-hover hover:text-content"
                        >
                          {React.createElement(TYPE_ICON[column.type], { className: 'h-3.5 w-3.5' })}
                          <ChevronDown className="h-2.5 w-2.5" />
                        </button>
                        <input
                          value={column.name}
                          aria-label="Column name"
                          ref={el => { if (el && focusColumnId === column.id) { el.focus(); el.select(); setFocusColumnId(null); } }}
                          onChange={(e) => updateColumnName(column.id, e.target.value)}
                          className="w-full bg-transparent text-sm font-medium text-content focus:outline-none"
                        />
                        <button
                          onClick={() => toggleSort(column.id)}
                          className="p-1 text-faint hover:text-content hover:bg-surface-hover rounded"
                          title="Sort"
                        >
                          {renderSortIcon(column.id)}
                        </button>
                        <button
                          onClick={() => deleteColumn(column.id)}
                          className="p-1 text-faint hover:text-danger hover:bg-surface-hover rounded"
                          title="Delete column"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </th>
                  ))}
                  <th className="w-10 px-1 py-2 border-l border-border">
                    <button type="button" onClick={() => addColumn()} className="icon-btn h-7 w-7" title="Add column" aria-label="Add column"><Plus className="h-4 w-4" /></button>
                  </th>
                </tr>
              </thead>

              <tbody>
                {topSpacerHeight > 0 && (
                  <tr>
                    <td colSpan={columns.length + 3} style={{ height: topSpacerHeight }} />
                  </tr>
                )}

                {visibleRows.map((row, idx) => {
                  const isSelected = selectedRowIds.has(row.id);
                  return (
                    <tr key={row.id} data-row={row.id} data-item-id={row.id} className={`border-b border-border hover:bg-surface-hover/60 ${isSelected ? 'bg-accent/10' : 'bg-bg'}`}>
                      <td className="px-2 py-2 align-middle" style={{ height: ROW_HEIGHT }}>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isSelected}
                          onClick={() => toggleRowSelection(row.id)}
                          className={`inline-flex h-5 w-5 items-center justify-center rounded border transition-colors focus:outline-none focus:ring-2 focus:ring-accent/70 focus:ring-offset-1 focus:ring-offset-surface ${
                            isSelected
                              ? 'border-accent bg-accent text-accent-content'
                              : 'border-border-strong bg-surface text-transparent hover:border-content hover:bg-surface-hover'
                          }`}
                          aria-label={`Select row ${startIndex + idx + 1}`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </td>
                      <td className="px-2 py-2 text-xs text-faint align-middle" style={{ height: ROW_HEIGHT }}>
                        {startIndex + idx + 1}
                      </td>
                      {columns.map((column) => (
                        <td key={column.id} className="px-2 py-2 align-middle border-l border-border" style={{ height: ROW_HEIGHT }}>
                          {column.type === 'boolean' ? (
                            <button
                              onClick={() => updateCell(row.id, column, !toBoolean(row[column.id]))}
                              className={`w-full text-left px-2 py-1.5 rounded border text-xs transition-colors ${
                                toBoolean(row[column.id])
                                  ? 'bg-success/20 border-success/40 text-success'
                                  : 'bg-surface border-border-strong text-muted hover:text-content'
                              }`}
                            >
                              {toBoolean(row[column.id]) ? 'True' : 'False'}
                            </button>
                          ) : column.type === 'link' ? (
                            <LinkCell
                              value={String(row[column.id] ?? '')}
                              files={projectFiles}
                              onChange={value => updateCell(row.id, column, value)}
                              onOpenHref={onOpenHref}
                              onPick={anchor => setLinkPicker({ rowId: row.id, column, anchor })}
                            />
                          ) : (
                            <input
                              type={column.type === 'number' ? 'number' : 'text'}
                              value={column.type === 'number' ? toNumber(row[column.id]) : String(row[column.id] ?? '')}
                              onChange={(e) => updateCell(row.id, column, e.target.value)}
                              className={`w-full bg-surface border border-border rounded px-2 py-1.5 text-sm text-content focus:outline-none focus:border-accent ${
                                column.type === 'number' ? 'text-right' : ''
                              }`}
                            />
                          )}
                        </td>
                      ))}
                      <td className="px-2 py-2 align-middle border-l border-border" style={{ height: ROW_HEIGHT }}>
                        <button onClick={() => deleteRow(row.id)} className="p-1.5 text-faint hover:text-danger hover:bg-surface-hover rounded" title="Delete row">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}

                {bottomSpacerHeight > 0 && (
                  <tr>
                    <td colSpan={columns.length + 3} style={{ height: bottomSpacerHeight }} />
                  </tr>
                )}

                {displayedRows.length === 0 && (
                  <tr>
                    <td colSpan={columns.length + 3} className="px-6 py-10 text-center text-sm text-faint">
                      {rows.length === 0 ? (
                        <>No rows. <button type="button" onClick={addRow} className="text-accent hover:underline">Add row</button></>
                      ) : (
                        <>No rows match “{searchQuery}”. <button type="button" onClick={() => setSearchQuery('')} className="text-accent hover:underline">Clear filter</button></>
                      )}
                    </td>
                  </tr>
                )}
                {displayedRows.length > 0 && (
                  <tr>
                    <td colSpan={columns.length + 3} className="p-0">
                      <button type="button" onClick={addRow} className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[12px] text-faint hover:bg-surface-hover hover:text-content">
                        <Plus className="h-3.5 w-3.5" /> New row
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <SearchPicker
              anchor={linkPicker?.anchor ?? null}
              items={linkItems}
              placeholder="Link to…"
              emptyText="Nothing to link to."
              onPick={item => { if (linkPicker) updateCell(linkPicker.rowId, linkPicker.column, item.id); }}
              onClose={() => setLinkPicker(null)}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export default DataGridEditor;
