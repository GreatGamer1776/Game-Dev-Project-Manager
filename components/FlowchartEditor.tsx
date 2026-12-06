import React, { useCallback, useMemo, useState, useRef, useEffect } from 'react';
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  Node,
  Edge,
  Connection,
  addEdge,
  useNodesState,
  useEdgesState,
  BackgroundVariant,
  Handle,
  Position,
  NodeProps,
  useReactFlow,
  ReactFlowProvider,
  ConnectionMode,
  MarkerType,
} from 'reactflow';
import {
  Trash2, Square, Diamond, Database,
  ArrowRightLeft, Hexagon, StickyNote, PlayCircle, StopCircle,
  Undo2, Redo2, Link2, Unlink, Pencil
} from 'lucide-react';
import { EditorProps } from '../types';
import { promptDialog } from '../stores/useUiStore';
import { showMenu } from '../stores/useMenuStore';
import SearchPicker from './ui/SearchPicker';
import { linkPickerItems } from './ui/linkTargets';
import { describeHref } from './ui/LinkedText';
import { useEditorDocument } from '../hooks/useEditorDocument';
import { useItemNavigation, revealFlowNode } from '../hooks/useItemNavigation';
import { uid } from '../utils/id';
import { useEditorCommands, COMMON_EDITOR_SHORTCUTS } from '../stores/useEditorCommandStore';

// --- CUSTOM NODE COMPONENTS ---

// Inline label editing: double-click a node (or add a new one) and type in place.
// A node can link to a file or item (data.href); its badge follows the link.
interface EditContext {
  editingId: string | null;
  finish: (id: string, label: string | null) => void;
  openHref?: (href: string, newTab?: boolean) => void;
  describe: (href: string) => { exists: boolean; title: string };
}
const EditCtx = React.createContext<EditContext>({ editingId: null, finish: () => {}, describe: href => ({ exists: true, title: href }) });

const NodeLink: React.FC<{ href: string }> = ({ href }) => {
  const { openHref, describe } = React.useContext(EditCtx);
  const { exists, title } = describe(href);
  return (
    <button
      type="button"
      onClick={e => { e.stopPropagation(); openHref?.(href, e.ctrlKey || e.metaKey); }}
      onDoubleClick={e => e.stopPropagation()}
      title={title}
      aria-label={title}
      className={`nodrag nopan ml-1 inline-flex align-middle rounded p-0.5 hover:bg-surface-hover ${exists ? 'text-accent' : 'text-faint line-through'}`}
    >
      <Link2 className="h-3 w-3" />
    </button>
  );
};

const NodeLabel: React.FC<{ id: string; label: string; href?: string }> = ({ id, label, href }) => {
  const { editingId, finish } = React.useContext(EditCtx);
  const [draft, setDraft] = useState(label);
  const ref = useRef<HTMLTextAreaElement>(null);
  const editing = editingId === id;
  useEffect(() => {
    if (!editing) return;
    setDraft(label);
    // React Flow keeps a new node hidden until it's measured, so autoFocus would miss.
    const t = window.setTimeout(() => { ref.current?.focus(); ref.current?.select(); }, 60);
    return () => window.clearTimeout(t);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!editing) return <>{label}{typeof href === 'string' && href && <NodeLink href={href} />}</>;
  return (
    <textarea
      ref={ref}
      value={draft}
      rows={Math.min(4, draft.split('\n').length)}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => finish(id, draft)}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(id, draft); }
        if (e.key === 'Escape') { e.preventDefault(); finish(id, null); }
      }}
      className="nodrag nopan w-full min-w-[6rem] resize-none rounded bg-bg/80 px-1 text-center text-inherit outline-none ring-1 ring-accent"
    />
  );
};

// Handle styling helper to ensure they sit on the border and don't clip
const HandleStyle = "w-3 h-3 !bg-muted border border-border z-50 transition-colors hover:!bg-accent";

// Every handle can both START and END a connection so you can link any side to
// any side (e.g. top-to-top). Without isConnectableStart, target handles can't
// begin a drag, which made many connections impossible even in loose mode.
const AnyHandle: React.FC<React.ComponentProps<typeof Handle>> = (props) => (
  <Handle isConnectableStart isConnectableEnd {...props} />
);

// 1. Terminal Node (Start/End)
const TerminalNode = ({ id, data, selected }: NodeProps) => (
  <div className={`px-6 py-3 rounded-full flex items-center justify-center min-w-[120px] bg-surface border-2 transition-colors ${selected ? 'border-accent' : 'border-border-strong'}`}>
    <div className="text-center text-xs text-content font-medium"><NodeLabel id={id} label={data.label} href={data.href} /></div>
    <AnyHandle type="source" position={Position.Top} id="top" className={`${HandleStyle} -mt-[2px]`} />
    <AnyHandle type="source" position={Position.Bottom} id="bottom" className={`${HandleStyle} -mb-[2px]`} />
    <AnyHandle type="source" position={Position.Right} id="right" className={`${HandleStyle} -mr-[2px]`} />
    <AnyHandle type="source" position={Position.Left} id="left" className={`${HandleStyle} -ml-[2px]`} />
  </div>
);

// 2. Process Node (Action)
const ProcessNode = ({ id, data, selected }: NodeProps) => (
  <div className={`px-4 py-4 rounded-lg flex items-center justify-center min-w-[140px] bg-surface border-2 transition-colors ${selected ? 'border-accent' : 'border-border-strong'}`}>
    <div className="text-center text-xs text-content font-medium"><NodeLabel id={id} label={data.label} href={data.href} /></div>
    <AnyHandle type="source" position={Position.Top} id="top" className={`${HandleStyle} -mt-[2px]`} />
    <AnyHandle type="source" position={Position.Bottom} id="bottom" className={`${HandleStyle} -mb-[2px]`} />
    <AnyHandle type="source" position={Position.Right} id="right" className={`${HandleStyle} -mr-[2px]`} />
    <AnyHandle type="source" position={Position.Left} id="left" className={`${HandleStyle} -ml-[2px]`} />
  </div>
);

// 3. Decision Node - Diamond
// Handles pushed out further to prevent diagonal clipping
const DecisionNode = ({ id, data, selected }: NodeProps) => (
  <div className="w-28 h-28 relative flex items-center justify-center">
    <div className={`absolute inset-0 transform rotate-45 bg-surface border-2 transition-colors ${selected ? 'border-accent' : 'border-border-strong'}`}></div>
    <div className="relative z-10 p-2 text-[11px] text-content font-medium text-center leading-tight max-w-[70%]">
      <NodeLabel id={id} label={data.label} href={data.href} />
    </div>
    <AnyHandle type="source" position={Position.Top} id="top" className={`${HandleStyle} -mt-1`} />
    <AnyHandle type="source" position={Position.Bottom} id="bottom" className={`${HandleStyle} -mb-1`} />
    <AnyHandle type="source" position={Position.Right} id="right" className={`${HandleStyle} -mr-1`} />
    <AnyHandle type="source" position={Position.Left} id="left" className={`${HandleStyle} -ml-1`} />
  </div>
);

// 4. Input/Output Node
const InputOutputNode = ({ id, data, selected }: NodeProps) => (
  <div className="relative p-1">
    <div
        className={`px-6 py-3 min-w-[140px] transform -skew-x-12 bg-surface border-2 transition-colors flex items-center justify-center ${selected ? 'border-accent' : 'border-border-strong'}`}
    >
        <div className="transform skew-x-12 text-center text-xs text-content font-medium">
            <NodeLabel id={id} label={data.label} href={data.href} />
        </div>
    </div>
    <AnyHandle type="source" position={Position.Top} id="top" className={`${HandleStyle} top-0`} />
    <AnyHandle type="source" position={Position.Bottom} id="bottom" className={`${HandleStyle} bottom-0`} />
    <AnyHandle type="source" position={Position.Right} id="right" className={`${HandleStyle} right-1`} />
    <AnyHandle type="source" position={Position.Left} id="left" className={`${HandleStyle} left-1`} />
  </div>
);

// 5. Database Node
const DatabaseNode = ({ id, data, selected }: NodeProps) => (
  <div className={`w-24 h-24 relative flex flex-col items-center justify-center bg-surface border-x-2 border-border-strong ${selected ? 'ring-2 ring-accent border-accent' : ''}`}>
    <div className="absolute top-0 w-full h-6 bg-surface-raised border-2 border-border-strong rounded-[50%] -mt-3 z-10"></div>
    <div className="text-[11px] text-content text-center px-1 z-0 mt-2 font-mono"><NodeLabel id={id} label={data.label} href={data.href} /></div>
    <div className="absolute bottom-0 w-full h-6 bg-surface border-b-2 border-x-2 border-border-strong rounded-[50%] -mb-3 z-0"></div>
    <AnyHandle type="source" position={Position.Top} id="top" className={`${HandleStyle} -mt-3`} />
    <AnyHandle type="source" position={Position.Bottom} id="bottom" className={`${HandleStyle} -mb-3`} />
    <AnyHandle type="source" position={Position.Right} id="right" className={`${HandleStyle} -mr-[2px]`} />
    <AnyHandle type="source" position={Position.Left} id="left" className={`${HandleStyle} -ml-[2px]`} />
  </div>
);

// 6. Event Node
const EventNode = ({ id, data, selected }: NodeProps) => (
  <div className={`w-32 h-16 relative flex items-center justify-center`}>
    <div
        className={`absolute inset-0 bg-surface border-2 transition-colors ${selected ? 'border-accent' : 'border-border-strong'}`}
        style={{ clipPath: 'polygon(15% 0%, 85% 0%, 100% 50%, 85% 100%, 15% 100%, 0% 50%)' }}
    ></div>
    <div className="relative z-10 text-[11px] font-medium text-content text-center px-6">
      <NodeLabel id={id} label={data.label} href={data.href} />
    </div>
    <AnyHandle type="source" position={Position.Top} id="top" className={`${HandleStyle} -mt-[2px]`} />
    <AnyHandle type="source" position={Position.Bottom} id="bottom" className={`${HandleStyle} -mb-[2px]`} />
    <AnyHandle type="source" position={Position.Right} id="right" className={`${HandleStyle} -mr-[2px]`} />
    <AnyHandle type="source" position={Position.Left} id="left" className={`${HandleStyle} -ml-[2px]`} />
  </div>
);

// 7. Note Node
const NoteNode = ({ id, data, selected }: NodeProps) => (
  <div className={`w-40 min-h-[80px] bg-warning/10 border-l-2 border-warning/60 rounded-md p-2 flex flex-col relative ${selected ? 'ring-1 ring-accent' : ''}`}>
    <div className="field-label mb-1">Note</div>
    <div className="text-xs text-content text-left whitespace-pre-wrap"><NodeLabel id={id} label={data.label} href={data.href} /></div>
    <AnyHandle type="source" position={Position.Left} id="left" className="w-2 h-2 !bg-faint opacity-0 hover:opacity-100" />
  </div>
);

// --- EDITOR COMPONENT ---

type Graph = { nodes: Node[]; edges: Edge[] };

const parseGraph = (raw: unknown): Graph => {
  const content = raw as { nodes?: unknown; edges?: unknown } | null;
  return {
    nodes: Array.isArray(content?.nodes) ? content.nodes as Node[] : [],
    edges: Array.isArray(content?.edges) ? content.edges as Edge[] : [],
  };
};

// React Flow decorates nodes with view state (selection, drag, measured
// size); only the drawing itself is stored and undone.
const storedNode = (node: Node): Node => {
  const { selected: _s, dragging: _d, width: _w, height: _h, positionAbsolute: _p, resizing: _r, ...rest } = node as Node & { resizing?: boolean };
  return rest as Node;
};
const storedEdge = (edge: Edge): Edge => {
  const { selected: _s, ...rest } = edge;
  return rest as Edge;
};

const FlowchartEditorContent: React.FC<EditorProps> = ({ initialContent, onSave, fileName, instanceId, isActive, activeFileId, navigationTarget, onNavigationHandled, projectFiles = [], onOpenHref }) => {
  const doc = useEditorDocument<Graph>(() => parseGraph(initialContent), onSave, {
    content: initialContent, parse: parseGraph, instanceId, isActive,
  });
  const [nodes, setNodes, onNodesChange] = useNodesState(doc.data.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(doc.data.edges);
  const { deleteElements, screenToFlowPosition, fitView } = useReactFlow();

  // A followed link, search result, or outline click: select the node and
  // bring it into view.
  useItemNavigation(navigationTarget, activeFileId, onNavigationHandled, target => {
    if (!target.itemId || !doc.dataRef.current.nodes.some(n => n.id === target.itemId)) return;
    revealFlowNode(
      instanceId,
      target.itemId,
      id => setNodes(ns => ns.map(n => (n.selected === (n.id === id) ? n : { ...n, selected: n.id === id }))),
      id => fitView({ nodes: [{ id }], padding: 0.6, maxZoom: 1.2, duration: 300 }),
    );
  });
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  /** JSON of the drawing both sides last agreed on. */
  const graphJsonRef = useRef(JSON.stringify(doc.data));

  // Canvas edits → the document (saves and undo history).
  useEffect(() => {
    const next = { nodes: nodes.map(storedNode), edges: edges.map(storedEdge) };
    const json = JSON.stringify(next);
    if (json === graphJsonRef.current) return;
    graphJsonRef.current = json;
    // A drag in progress folds into one undo step.
    doc.update(() => next, { batch: nodes.some(n => n.dragging) });
  }, [nodes, edges]); // eslint-disable-line react-hooks/exhaustive-deps

  // Undo, redo, or a change made elsewhere → the canvas, keeping the selection.
  useEffect(() => {
    const json = JSON.stringify(doc.data);
    if (json === graphJsonRef.current) return;
    graphJsonRef.current = json;
    setNodes(prev => {
      const selected = new Set(prev.filter(n => n.selected).map(n => n.id));
      return doc.data.nodes.map(n => (selected.has(n.id) ? { ...n, selected: true } : n));
    });
    setEdges(doc.data.edges);
  }, [doc.data, setNodes, setEdges]);

  const nodeTypes = useMemo(() => ({
    terminal: TerminalNode,
    process: ProcessNode,
    decision: DecisionNode,
    io: InputOutputNode,
    database: DatabaseNode,
    event: EventNode,
    note: NoteNode
  }), []);

  const finishEdit = useCallback((id: string, label: string | null) => {
    setEditingId(null);
    if (label === null) return;
    setNodes(nds => nds.map(n => (n.id === id ? { ...n, data: { ...n.data, label: label.trim() || n.data.label } } : n)));
  }, [setNodes]);
  const filesRef = useRef(projectFiles);
  filesRef.current = projectFiles;
  const describe = useCallback((href: string) => describeHref(href, filesRef.current), []);
  const editCtx = useMemo<EditContext>(() => ({ editingId, finish: finishEdit, openHref: onOpenHref, describe }), [editingId, finishEdit, onOpenHref, describe]);

  // Linking a node to a file or item.
  const linkButtonRef = useRef<HTMLButtonElement>(null);
  const [linkPicker, setLinkPicker] = useState<{ nodeId: string; anchor: HTMLElement } | null>(null);
  const linkItems = useMemo(() => (linkPicker ? linkPickerItems(projectFiles, activeFileId) : []), [linkPicker, projectFiles, activeFileId]);
  const setNodeLink = (nodeId: string, href: string | null) =>
    setNodes(nds => nds.map(n => {
      if (n.id !== nodeId) return n;
      const { href: _old, ...data } = n.data || {};
      return { ...n, data: href ? { ...data, href } : data };
    }));
  const openLinkPicker = (nodeId: string) => {
    const anchor = linkButtonRef.current ?? wrapperRef.current;
    if (anchor) setLinkPicker({ nodeId, anchor });
  };
  const selectedNodes = nodes.filter(n => n.selected);
  const singleSelected = selectedNodes.length === 1 ? selectedNodes[0] : null;

  const handleNodeContextMenu = (event: React.MouseEvent, node: Node) => {
    const href = typeof node.data?.href === 'string' ? node.data.href : '';
    showMenu(event, [
      { label: 'Rename', icon: Pencil, onSelect: () => setEditingId(node.id) },
      { label: href ? 'Change link…' : 'Link to file or item…', icon: Link2, onSelect: () => openLinkPicker(node.id) },
      ...(href ? [
        { label: 'Open link', icon: Link2, onSelect: () => onOpenHref?.(href) },
        { label: 'Remove link', icon: Unlink, onSelect: () => setNodeLink(node.id, null) },
      ] : []),
      { kind: 'separator' as const },
      { label: 'Delete', icon: Trash2, danger: true, onSelect: () => deleteElements({ nodes: [node] }) },
    ]);
  };

  // Connect Logic - Adds arrows by default
  const onConnect = useCallback(
    (params: Connection) => setEdges((eds) => addEdge({
        ...params,
        animated: false,
        type: 'smoothstep',
        style: { stroke: '#a1a1aa', strokeWidth: 2 },
        markerEnd: {
            type: MarkerType.ArrowClosed,
            color: '#a1a1aa',
            width: 20,
            height: 20,
        }
    }, eds)),
    [setEdges]
  );

  /** Adds a node at a screen point (default: the middle of the view), selected and ready to rename. */
  const addNode = (type: string, label: string, at?: { x: number; y: number }) => {
    const id = uid();
    const rect = wrapperRef.current?.getBoundingClientRect();
    const screen = at || (rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: 300, y: 200 });
    const p = screenToFlowPosition(screen);
    // Nudge repeated adds so they don't stack exactly on top of each other.
    const offset = at ? 0 : (nodes.length % 5) * 24;
    const newNode: Node = { id, position: { x: p.x - 60 + offset, y: p.y - 24 + offset }, data: { label }, type, selected: true };
    setNodes(nds => nds.map(n => (n.selected ? { ...n, selected: false } : n)).concat(newNode));
    setEditingId(id);
  };

  const onDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('application/x-flow-node')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData('application/x-flow-node');
    if (!raw) return;
    e.preventDefault();
    const { type, label } = JSON.parse(raw);
    addNode(type, label, { x: e.clientX, y: e.clientY });
  };
  const selectedCount = nodes.filter(n => n.selected).length + edges.filter(e => e.selected).length;

  const handleDeleteSelected = () => {
    const selectedNodes = nodes.filter((n) => n.selected);
    const selectedEdges = edges.filter((e) => e.selected);
    deleteElements({ nodes: selectedNodes, edges: selectedEdges });
  };

  const handleNodeDoubleClick = (_event: React.MouseEvent, node: Node) => setEditingId(node.id);

  // NEW: Double-click edge to add label (Yes/No/True/False)
  const handleEdgeDoubleClick = async (event: React.MouseEvent, edge: Edge) => {
      const existingLabel = typeof edge.label === 'string' ? edge.label : edge.label != null ? String(edge.label) : '';
      const newLabel = await promptDialog({
        title: 'Edit connection label',
        label: "Label",
        defaultValue: existingLabel,
        confirmText: 'Save',
        allowEmpty: true,
      });
      if (newLabel !== null) {
          setEdges((eds) => eds.map((e) => {
              if (e.id === edge.id) {
                  return {
                      ...e,
                      label: newLabel,
                      labelStyle: { fill: '#ffffff', fontWeight: 700, fontSize: 12 },
                      labelBgStyle: { fill: '#18181b', fillOpacity: 0.8 },
                      labelBgPadding: [4, 4],
                      labelBgBorderRadius: 4,
                  };
              }
              return e;
          }));
      }
  };

  const ToolButton = ({ type, defaultLabel, icon: Icon, label }: any) => (
      <button
        onClick={() => addNode(type, defaultLabel)}
        draggable
        onDragStart={e => { e.dataTransfer.setData('application/x-flow-node', JSON.stringify({ type, label: defaultLabel })); e.dataTransfer.effectAllowed = 'copy'; }}
        className={`flex flex-col items-center justify-center p-2 rounded-lg hover:bg-surface-hover transition-colors gap-1 group w-16 h-16 border border-transparent hover:border-border-strong cursor-grab`}
        title={`Add ${label} — click, or drag onto the canvas`}
      >
         <Icon className="h-5 w-5 text-muted group-hover:text-content" strokeWidth={1.75} />
         <span className="text-[11px] text-faint group-hover:text-content">{label}</span>
      </button>
  );

  // The command palette and help dialog show these while this tab is active.
  useEditorCommands(instanceId, 'Flowchart', [
    { id: 'flow:add-process', label: 'Add process node', icon: Square, run: () => addNode('process', 'Action') },
    { id: 'flow:add-decision', label: 'Add decision node', icon: Diamond, run: () => addNode('decision', 'Condition?') },
    { id: 'flow:add-start', label: 'Add start node', icon: PlayCircle, run: () => addNode('terminal', 'Start') },
    { id: 'flow:add-end', label: 'Add end node', icon: StopCircle, run: () => addNode('terminal', 'End') },
    { id: 'flow:add-note', label: 'Add note', icon: StickyNote, run: () => addNode('note', 'Add comment...') },
    ...(singleSelected ? [
      { id: 'flow:rename', label: 'Rename selected node', icon: Pencil, run: () => setEditingId(singleSelected.id) },
      { id: 'flow:link', label: 'Link selected node to a file or item…', icon: Link2, run: () => openLinkPicker(singleSelected.id) },
    ] : []),
    ...(selectedCount > 0 ? [{ id: 'flow:delete', label: 'Delete selection', hotkey: 'Del', icon: Trash2, run: () => handleDeleteSelected() }] : []),
    { id: 'flow:fit', label: 'Zoom to fit', run: () => fitView({ padding: 0.3, maxZoom: 1, duration: 250 }) },
    { id: 'flow:undo', label: 'Undo', hotkey: 'Ctrl Z', icon: Undo2, run: () => doc.undo() },
    { id: 'flow:redo', label: 'Redo', hotkey: 'Ctrl Y', icon: Redo2, run: () => doc.redo() },
  ], [
    { keys: 'Del', desc: 'Delete the selected nodes and connections' },
    { keys: 'Double-click', desc: 'Rename a node, or label a connection' },
    { keys: 'Right-click', desc: 'Node menu: rename, link to a file or item, delete' },
    { keys: 'Shift + drag', desc: 'Select several nodes' },
    ...COMMON_EDITOR_SHORTCUTS,
  ]);

  return (
    <div className="h-full w-full flex flex-col bg-bg">
      <div className="h-10 border-b border-border flex items-center gap-1 px-3 bg-bg z-10 shrink-0">
        <button onClick={doc.undo} disabled={!doc.canUndo} className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo"><Undo2 className="w-4 h-4" /></button>
        <button onClick={doc.redo} disabled={!doc.canRedo} className="icon-btn" title="Redo (Ctrl+Y)" aria-label="Redo"><Redo2 className="w-4 h-4" /></button>
        {singleSelected && (
          <button
            ref={linkButtonRef}
            onClick={() => openLinkPicker(singleSelected.id)}
            className="ml-1 flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted transition-colors hover:bg-surface-hover hover:text-content"
            title="Link this node to a file, task, bug or other item (right-click a node for more)"
          >
            <Link2 className="w-3.5 h-3.5" /> {singleSelected.data?.href ? 'Change link' : 'Link'}
          </button>
        )}
        {selectedCount > 0 && (
          <button
            onClick={handleDeleteSelected}
            className="ml-1 flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted transition-colors hover:bg-danger/10 hover:text-danger"
            title="Delete selected (Del)"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete {selectedCount} selected
          </button>
        )}
      </div>

      <div className="flex-1 flex overflow-hidden">
         <div className="w-20 bg-bg border-r border-border flex flex-col items-center py-4 gap-2 overflow-y-auto custom-scrollbar z-10">
            <div className="eyebrow mb-2">Flow</div>
            <ToolButton type="terminal" defaultLabel="Start" icon={PlayCircle} label="Start" />
            <ToolButton type="terminal" defaultLabel="End" icon={StopCircle} label="End" />
            <ToolButton type="process" defaultLabel="Action" icon={Square} label="Process" />
            <ToolButton type="decision" defaultLabel="Condition?" icon={Diamond} label="Decision" />

            <div className="w-10 h-px bg-border my-2"></div>
            <div className="eyebrow mb-2">Data</div>

            <ToolButton type="io" defaultLabel="Input/Output" icon={ArrowRightLeft} label="I/O" />
            <ToolButton type="database" defaultLabel="Database" icon={Database} label="Data" />
            <ToolButton type="event" defaultLabel="On Trigger" icon={Hexagon} label="Event" />

            <div className="w-10 h-px bg-border my-2"></div>

            <ToolButton type="note" defaultLabel="Add comment..." icon={StickyNote} label="Note" />
         </div>

         <div ref={wrapperRef} className="flex-1 h-full w-full relative" onDragOver={onDragOver} onDrop={onDrop}>
            <EditCtx.Provider value={editCtx}>
            <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeDoubleClick={handleNodeDoubleClick}
            onNodeContextMenu={handleNodeContextMenu}
            onEdgeDoubleClick={handleEdgeDoubleClick}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ maxZoom: 1, padding: 0.3 }}
            className="bg-surface"
            deleteKeyCode={isActive === false ? null : ['Backspace', 'Delete']}
            connectionMode={ConnectionMode.Loose}
            >
            <Background variant={BackgroundVariant.Dots} gap={24} size={1} color="#3f3f46" />
            <Controls className="bg-surface-raised border-border-strong fill-content text-content [&>button]:border-border-strong [&>button:hover]:bg-surface-raised" />
            <MiniMap
                nodeStrokeColor="rgb(var(--color-border-strong))"
                nodeColor="rgb(var(--color-surface-raised))"
                maskColor="rgb(0 0 0 / 0.35)"
                style={{ backgroundColor: 'rgb(var(--color-surface))' }}
                pannable
                zoomable
                className="bg-bg border border-border rounded-lg overflow-hidden"
            />
            </ReactFlow>
            </EditCtx.Provider>
            <SearchPicker
              anchor={linkPicker?.anchor ?? null}
              items={linkItems}
              placeholder="Link node to…"
              emptyText="Nothing to link to."
              onPick={item => { if (linkPicker) setNodeLink(linkPicker.nodeId, item.id); }}
              onClose={() => setLinkPicker(null)}
            />
         </div>
      </div>
    </div>
  );
};

const FlowchartEditor: React.FC<EditorProps> = (props) => (
  <ReactFlowProvider>
    <FlowchartEditorContent {...props} />
  </ReactFlowProvider>
);

export default FlowchartEditor;
