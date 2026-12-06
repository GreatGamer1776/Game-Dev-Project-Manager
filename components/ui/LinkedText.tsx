import React from 'react';
import type { ProjectFile } from '../../types';
import { resolveWikilink } from '../../utils/markdown';
import { getFileItems, itemNounFor, parseItemHref } from '../../utils/fileItems';
import { cn } from './cn';

// Plain-text fields (task and bug descriptions, roadmap notes...) render the
// same links a document does: [label](file://id), [label](item://file/item),
// [label](https://...), [[Wikilinks]] and bare URLs. Everything else stays
// plain text, line breaks included.

const TOKEN = /\[([^\]\n]+)\]\(((?:file|item|task):\/\/[^)\s]+|https?:\/\/[^)\s]+)\)|\[\[([^\]\n|#]+)(?:#[^\]\n|]*)?(?:\|([^\]\n]+))?\]\]|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

interface LinkTarget {
  exists: boolean;
  title: string;
  /** Short name of what the link points at (file name, item label, or the address). */
  label: string;
}

/** Whether a link points at something that exists, and a tooltip for it. */
export const describeHref = (href: string, files: ProjectFile[]): LinkTarget => {
  if (href.startsWith('file://')) {
    const file = files.find(f => f.id === href.slice('file://'.length));
    return { exists: Boolean(file), title: file ? `Open ${file.name}` : 'Linked file not found', label: file?.name ?? 'Missing file' };
  }
  const item = parseItemHref(href);
  if (item) {
    const file = files.find(f => f.id === item.fileId);
    if (!file) return { exists: false, title: 'Linked file not found', label: 'Missing file' };
    const found = getFileItems(file).find(i => i.id === item.itemId);
    const noun = itemNounFor(file.type);
    return found
      ? { exists: true, title: `Open ${noun} “${found.label}” in ${file.name}`, label: found.label }
      : { exists: false, title: `This ${noun} was deleted from ${file.name}`, label: `Deleted ${noun}` };
  }
  if (href.startsWith('wikilink:')) {
    const name = href.slice('wikilink:'.length);
    const file = resolveWikilink(name, files);
    return { exists: Boolean(file), title: file ? `Open ${file.name}` : `${name} (not created yet — click to create)`, label: name };
  }
  return { exists: true, title: href, label: href.replace(/^https?:\/\//, '') };
};

interface LinkedTextProps {
  text: string;
  files: ProjectFile[];
  /** Follows a link (App's openHref); newTab with Ctrl/Cmd. */
  onOpenHref?: (href: string, newTab?: boolean) => void;
  className?: string;
}

const LinkedText: React.FC<LinkedTextProps> = ({ text, files, onOpenHref, className }) => {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const [, label, target, wikiName, wikiAlias, bareUrl] = m;
    const href = target ?? (wikiName ? `wikilink:${wikiName.trim()}` : bareUrl);
    const shown = label ?? (wikiName ? (wikiAlias || wikiName).trim() : bareUrl);
    const external = /^https?:/i.test(href);
    const { exists, title } = describeHref(href, files);
    nodes.push(
      <a
        key={m.index}
        href={external ? href : undefined}
        target={external ? '_blank' : undefined}
        rel={external ? 'noopener noreferrer' : undefined}
        title={title}
        onClick={e => {
          e.stopPropagation();
          if (external && !onOpenHref) return;
          e.preventDefault();
          onOpenHref?.(href, e.ctrlKey || e.metaKey);
        }}
        className={cn(
          'cursor-pointer underline underline-offset-2',
          exists ? 'text-accent hover:text-accent-hover' : 'text-faint line-through',
        )}
      >
        {shown}
      </a>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return <span className={cn('whitespace-pre-wrap break-words', className)}>{nodes}</span>;
};

export default LinkedText;
