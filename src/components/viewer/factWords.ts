import { StringKey, StringParams, formatDay } from '../../i18n';
import { IconName } from '../ui/iconPaths';
import { TintName } from '../../theme';
import type { FactId, KeyFact, PaperKind } from '../../utils/KeyFacts';
import { dayMs, formatRupees, isPast, medicineWords } from '../../screens/pinpointer/answerLine';

type T = (key: StringKey, params?: StringParams) => string;

/** One row of the viewer's bar: "Name · ASHA VERMA", tap to copy. */
export interface FactLine {
  id: FactId;
  label: string;
  /** What the row shows. A hidden number keeps its dots. */
  value: string;
  /** What Copy puts on the clipboard (a hidden number is read from the photo instead). */
  copy: string;
  /** The stored, masked number: Copy reads the real one from the photo. */
  masked?: string;
}

const LABEL: Record<Exclude<FactId, 'due' | 'validTill'>, StringKey> = {
  name: 'fact.name',
  pan: 'fact.pan',
  aadhaar: 'fact.aadhaar',
  dob: 'fact.dob',
  birthYear: 'fact.birthYear',
  amount: 'fact.amount',
  biller: 'fact.biller',
  pnr: 'fact.pnr',
  travelDate: 'fact.travelDate',
  route: 'fact.route',
  medicine: 'fact.take',
  matched: 'fact.found',
};

/** "1240" or "1240.50": what payment apps take in an amount box. */
const plainAmount = (amount: number): string => (Number.isInteger(amount) ? String(amount) : amount.toFixed(2));

/** The facts as rows, in the app's language. */
export const factLines = (t: T, facts: ReadonlyArray<KeyFact>, now: number = Date.now()): FactLine[] =>
  facts.map(fact => {
    switch (fact.id) {
      case 'amount': {
        const amount = fact.amount ?? 0;
        return { id: fact.id, label: t(LABEL.amount), value: formatRupees(amount), copy: plainAmount(amount) };
      }
      case 'due':
      case 'validTill':
      case 'travelDate': {
        const date = fact.date ? formatDay(t, dayMs(fact.date), now) : fact.value;
        const past = !!fact.date && isPast(fact.date, now);
        const label =
          fact.id === 'due'
            ? t(past ? 'fact.wasDue' : 'fact.payBy')
            : fact.id === 'validTill'
              ? t(past ? 'fact.expired' : 'fact.validTill')
              : t(LABEL.travelDate);
        return { id: fact.id, label, value: date, copy: date };
      }
      case 'medicine': {
        const when = fact.medicine ? medicineWords(t, fact.medicine) : fact.value;
        return { id: fact.id, label: t(LABEL.medicine), value: when, copy: when };
      }
      default: {
        const value = fact.value.replace(/…$/, '');
        return {
          id: fact.id,
          label: t(LABEL[fact.id]),
          value: fact.value,
          copy: value,
          ...(fact.masked ? { masked: fact.masked } : {}),
        };
      }
    }
  });

/** The paper's kind, as a tag: words, colour and icon. */
export interface KindLook {
  label: StringKey;
  tone: TintName;
  icon: IconName;
}

export const KIND_LOOK: Record<Exclude<PaperKind, 'other'>, KindLook> = {
  pan: { label: 'viewer.kind.pan', tone: 'id', icon: 'idCard' },
  aadhaar: { label: 'viewer.kind.aadhaar', tone: 'id', icon: 'idCard' },
  bill: { label: 'viewer.kind.bill', tone: 'bill', icon: 'bill' },
  ticket: { label: 'viewer.kind.ticket', tone: 'ticket', icon: 'ticket' },
};

export interface SummaryInput {
  /** What was searched ('' when the photo was opened from Photos or Home). */
  query: string;
  /** The words the search matched in this photo. */
  terms: ReadonlyArray<string>;
  /** The photo's words ('' for none). */
  text: string;
  /** Pinpointer has read this photo (false: not yet). */
  known: boolean;
  /** A kind tag shows next to it, so the word count is left out. */
  hasKind: boolean;
}

/**
 * The bar's one line: why this photo is here and what it holds.
 *   Matched “pan card” · 61 words
 *   Looks like “dog”             (found by how it looks)
 *   61 words in this photo       (opened from Photos)
 *   No words found in this photo.
 */
export const summaryLine = (t: T, { query, terms, text, known, hasKind }: SummaryInput): string => {
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const q = query.trim();
  const count = words === 1 ? t('scan.oneWord') : t('scan.words', { n: words });
  if (q) {
    const why = terms.length > 0 ? t('viewer.matched', { q }) : t('search.looksLikeQuery', { q });
    return words > 0 && !hasKind ? `${why} · ${count}` : why;
  }
  if (words > 0) return words === 1 ? t('viewer.oneWordHere') : t('viewer.wordsHere', { n: words });
  return known ? t('viewer.noText') : t('viewer.notReadShort');
};
