import type { ProjectFile } from '../../types';
import { getFileTypeMeta } from '../fileTypes';
import { itemHref, itemNounFor, projectItems } from '../../utils/fileItems';
import type { PickerItem } from './SearchPicker';

/**
 * Everything a link can point at, for a SearchPicker: every file (as
 * file://id) and every item in a structured file (as item://file/item). The
 * picker item's id is the href.
 */
export const linkPickerItems = (files: ProjectFile[], excludeFileId?: string | null): PickerItem[] => [
  ...files
    .filter(f => f.id !== excludeFileId)
    .map(f => ({ id: `file://${f.id}`, label: f.name, sub: getFileTypeMeta(f.type).label, icon: getFileTypeMeta(f.type).icon })),
  ...projectItems(files.filter(f => f.id !== excludeFileId)).map(({ file, item }) => ({
    id: itemHref(file.id, item.id),
    label: item.label,
    sub: `${file.name} · ${item.group || itemNounFor(file.type)}`,
    icon: getFileTypeMeta(file.type).icon,
  })),
];
