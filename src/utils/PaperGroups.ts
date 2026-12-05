/**
 * PaperGroups: the nine kinds of papers the Papers tab shows, built on the
 * classifier's kinds. People look for "my ID", "a bill", "the train ticket",
 * not for "Driving License" vs "Voter ID", so the tiles stay few.
 */
import type { DocumentRecord } from '../database';
import type { StringKey } from '../i18n';
import type { IconName } from '../components/ui/iconPaths';
import { Tints, TintName } from '../theme';
import {
  classifyDocument,
  groupOfCategory,
  storedPaperWords,
  type ClassificationResult,
  type PaperGroup,
} from './DocumentClassifier';

export type { PaperGroup };
export { groupOfCategory };

/** Tile order on the Papers tab (three rows of three). */
export const PAPER_GROUPS: ReadonlyArray<PaperGroup> = ['id', 'bills', 'bank', 'medical', 'insurance', 'tax', 'tickets', 'study', 'other'];

export interface PaperGroupLook {
  /** Tile name ("ID cards"). */
  label: StringKey;
  /** Short tag on a row ("ID"). */
  kind: StringKey;
  icon: IconName;
  tint: TintName;
}

export const PAPER_GROUP_LOOK: Record<PaperGroup, PaperGroupLook> = {
  id: { label: 'papers.cat.id', kind: 'papers.kind.id', icon: 'idCard', tint: 'id' },
  bills: { label: 'papers.cat.bills', kind: 'papers.kind.bill', icon: 'bill', tint: 'bill' },
  bank: { label: 'papers.cat.bank', kind: 'papers.kind.bank', icon: 'bank', tint: 'bank' },
  medical: { label: 'papers.cat.medical', kind: 'papers.kind.medical', icon: 'medicine', tint: 'medicine' },
  insurance: { label: 'papers.cat.insurance', kind: 'papers.kind.insurance', icon: 'umbrella', tint: 'insurance' },
  tax: { label: 'papers.cat.tax', kind: 'papers.kind.tax', icon: 'papers', tint: 'other' },
  tickets: { label: 'papers.cat.tickets', kind: 'papers.kind.ticket', icon: 'ticket', tint: 'ticket' },
  study: { label: 'papers.cat.study', kind: 'papers.kind.study', icon: 'book', tint: 'study' },
  other: { label: 'papers.cat.other', kind: 'papers.kind.other', icon: 'folder', tint: 'other' },
};

export const tintOf = (group: PaperGroup) => Tints[PAPER_GROUP_LOOK[group].tint];

/** The file name at the end of a path or uri. */
export const fileNameOf = (filePath: string): string => {
  const name = filePath.split('/').pop() ?? '';
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

/** Sorted papers, by path: the Papers tab sorts every PDF on each visit. */
const sorted = new Map<string, { content: string; title: string; result: ClassificationResult }>();
const MAX_REMEMBERED = 5000;

/**
 * What kind of paper a stored PDF is: its words (without the title, old label
 * and file name the pipeline put in front of them) and its path. Remembered
 * until the row's words or title change.
 */
export const classifyPaper = (doc: DocumentRecord): ClassificationResult => {
  const content = doc.content ?? '';
  const title = doc.title ?? '';
  const hit = sorted.get(doc.filePath);
  if (hit && hit.content === content && hit.title === title) {
    return hit.result;
  }
  const result = classifyDocument(storedPaperWords(content, title, fileNameOf(doc.filePath)), doc.filePath);
  if (sorted.size >= MAX_REMEMBERED) {
    sorted.clear();
  }
  sorted.set(doc.filePath, { content, title, result });
  return result;
};

/** A paper with its group, as the Papers tab lists it. */
export interface Paper {
  doc: DocumentRecord;
  group: PaperGroup;
  /** The stored (masked) title, else the file name without ".pdf". */
  title: string;
}

/** Names a paper and puts it in a group. Titles were masked at index time. */
export const toPaper = (doc: DocumentRecord): Paper => {
  const group = groupOfCategory(classifyPaper(doc).category);
  const title = doc.title?.trim() || fileNameOf(doc.filePath).replace(/\.pdf$/i, '').trim();
  return { doc, group, title };
};

/** How many papers are in each group. */
export const countByGroup = (papers: ReadonlyArray<Paper>): Record<PaperGroup, number> => {
  const counts = Object.fromEntries(PAPER_GROUPS.map(g => [g, 0])) as Record<PaperGroup, number>;
  for (const p of papers) {
    counts[p.group] += 1;
  }
  return counts;
};

/** Plain substring match on the title, file name and text, any case. */
export const matchesQuery = (paper: Paper, query: string): boolean => {
  const q = query.trim().toLowerCase();
  if (!q) {
    return true;
  }
  return [paper.title, fileNameOf(paper.doc.filePath), paper.doc.content ?? ''].some(s => s.toLowerCase().includes(q));
};
