export interface FlowchartNode {
  id: string;
  type?: string;
  position: { x: number; y: number };
  data: { label: string };
  style?: any;
}

export interface FlowchartEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  animated?: boolean;
  style?: any;
}

export interface FlowchartData {
  nodes: FlowchartNode[];
  edges: FlowchartEdge[];
}

export type Priority = 'Low' | 'Medium' | 'High';

export interface SubTask {
  id: string;
  text: string;
  completed: boolean;
}

export type TodoStatus = 'Backlog' | 'To Do' | 'In Progress' | 'Review' | 'Done';

export interface TodoItem {
  id: string;
  text: string;
  completed: boolean;
  status: TodoStatus;
  priority: Priority;
  dueDate?: string;
  description?: string;
  subTasks?: SubTask[];
  tags?: string[];
  estimateHours?: number;
  /** Roadmap phase or milestone this task counts toward (an item of the project's roadmap). */
  roadmapItemId?: string;
  /** Bug (in the project's bug tracker) this task was created to fix. */
  bugId?: string;
}

export interface TodoData {
  items: TodoItem[];
}

export type BugSeverity = 'Low' | 'Medium' | 'High' | 'Critical';
export type BugStatus = 'Open' | 'In Progress' | 'Resolved' | 'Closed';

export interface Bug {
  id: string;
  title: string;
  description: string;
  severity: BugSeverity;
  status: BugStatus;
  createdAt: number;
  dueDate?: string;
  tags?: string[];
  reproducible?: boolean;
  /** Task (in the project's task list) created to fix this bug. */
  taskId?: string;
}

export interface KanbanData {
  tasks: Bug[];
}

export type RoadmapItemType = 'phase' | 'milestone';
export type RoadmapStatus = 'planned' | 'in-progress' | 'completed' | 'delayed' | 'dropped';

export interface RoadmapItem {
  id: string;
  title: string;
  startDate: string; 
  endDate: string;   
  type: RoadmapItemType;
  status: RoadmapStatus;
  progress: number; 
  description?: string;
}

export interface RoadmapData {
  items: RoadmapItem[];
}

export interface GridColumn {
  id: string;
  name: string;
  /** 'link': a file://, item:// or web address. */
  type: 'text' | 'number' | 'boolean' | 'link';
}

export interface GridRow {
  id: string;
  [key: string]: any;
}

export interface GridData {
  columns: GridColumn[];
  rows: GridRow[];
}

export type FileContent = string | FlowchartData | TodoData | KanbanData | RoadmapData | GridData | any;

export type FileType = 
  | 'doc' 
  | 'flowchart' 
  | 'todo' 
  | 'kanban' 
  | 'roadmap' 
  | 'grid' 
  | 'whiteboard' 
  | 'asset-gallery' 
  | string;

export interface ProjectFile {
  id: string;
  name: string;
  type: FileType;
  content: FileContent;
  folderId?: string | null; // Added for folder support
}

// Added Folder Interface
export interface ProjectFolder {
  id: string;
  name: string;
  parentId: string | null;
}

export interface Project {
  id: string;
  name: string;
  /** Key from PROJECT_ICON_GROUPS (components/shell/ProjectIcon.tsx). */
  icon?: string;
  /** Legacy: projects made before icons had a type; only used for their fallback icon. */
  type?: 'Software' | 'Game' | 'Web';
  description: string;
  lastModified: number;
  files: ProjectFile[];
  folders: ProjectFolder[]; // Added folders list
  assets: Record<string, string>; 
}

export enum ViewState {
  DASHBOARD = 'DASHBOARD',
  PROJECT = 'PROJECT',
}

/** A request to show one place inside a file: an item (task, bug, event...) or a document line. */
export interface ItemNavigationTarget {
  fileId: string;
  /** Item to reveal in a structured file. */
  itemId?: string;
  /** 0-based document line to reveal. */
  line?: number;
  /** Text to look for when a line can't be shown directly (reading view). */
  text?: string;
  requestKey: number;
}

export interface EditorProps {
  initialContent: any;
  onSave: (content: any) => void;
  fileName: string;
  assets?: Record<string, string>;
  onAddAsset?: (file: File) => Promise<string>; 
  onDeleteAsset?: (assetId: string) => void;
  projectFiles?: ProjectFile[];
  activeFileId?: string | null;
  onOpenFile?: (fileId: string) => void;
  onOpenTask?: (fileId: string, taskId: string) => void;
  /** Opens a file at one item (item:// links, search results, the outline). */
  onOpenItem?: (fileId: string, itemId: string) => void;
  /** Set when this editor should scroll to and highlight an item or line. */
  navigationTarget?: ItemNavigationTarget | null;
  onNavigationHandled?: () => void;
  /** Follows any link the app understands: file://, item://, task://, wikilink:, tag:, http(s). */
  onOpenHref?: (href: string, newTab?: boolean) => void;
  projectFolders?: ProjectFolder[];
  /** Identifies this editor instance (its tab) when one file is open in two panes. */
  instanceId?: string;
  /** Whether this editor's pane is the active one (keyboard shortcuts with nothing focused go there). */
  isActive?: boolean;
  /** Adds a task to the project's task list; returns its id. */
  onCreateTask?: (task: Partial<TodoItem> & { text: string }) => string | null;
}
