import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText, HighlightedText, Icon, Pin, PressableScale, Reveal, Tag, Thumbnail } from '../../components/ui';
import { PaperTile } from '../../components/art';
import { DocumentRecord } from '../../database';
import { useStrings } from '../../i18n';
import { Colors, Duration, Radius, Space, Stagger, staggerDelay } from '../../theme';
import { describeResult } from './resultInfo';
import { MatchedSnippet } from './MatchedSnippet';

/** Size of the photo or paper at the start of a row. */
export const RESULT_TILE = 104;

export interface ResultItemProps {
  item: DocumentRecord;
  /** What was searched. */
  query: string;
  /** Place in the list: rows rise in one after another. */
  index: number;
  /** Starred as Important. */
  pinned?: boolean;
  onPress: (item: DocumentRecord) => void;
  testID?: string;
}

/**
 * One search result: a big picture, what it is (Photo or Paper) and the
 * words that matched, highlighted, with the red pen round the first one. The
 * best match is shown large, and the pin lands on it: found it. A tap opens
 * the photo or the PDF.
 */
export const ResultItem: React.FC<ResultItemProps> = React.memo(
  ({ item, query, index, pinned = false, onPress, testID = 'result-item' }) => {
    const { t, ago } = useStrings();
    const info = useMemo(() => describeResult(item, query), [item, query]);

    const kindWord = t(info.isPhoto ? 'search.photo' : 'search.paper');
    const paperWord = info.kind?.label ? t(info.kind.label) : null;

    let mainText = info.snippet;
    if (info.isPhoto && info.isLabels && info.snippet) mainText = t('search.shows', { what: info.snippet });
    if (info.isPhoto && !info.wordsMatch && !info.isLabels) mainText = '';

    const spoken = [
      kindWord,
      paperWord,
      info.title,
      mainText || (info.isPhoto ? t('search.looksLikeQuery', { q: query.trim() }) : ''),
      pinned ? t('common.important') : null,
    ]
      .filter(Boolean)
      .join('. ')
      .slice(0, 220);

    // Rise in by the place the row first appeared at: a re-rank or a filter
    // that moves it later doesn't replay the entrance.
    const [enteredAt] = useState(index);
    const risen = enteredAt < Stagger.max ? staggerDelay(enteredAt) + Duration.base : 0;
    const best = enteredAt === 0;
    // The best photo is shown wide; everything else is a row.
    const wide = best && info.isPhoto;
    // The pen follows the pin's landing. It draws on the first few only: a
    // line can't use the native driver.
    const penDelay = best ? risen + 420 : risen + 120;

    return (
      <Reveal index={enteredAt}>
        <PressableScale
          onPress={() => onPress(item)}
          pressedScale={0.985}
          accessibilityRole="button"
          accessibilityLabel={spoken}
          accessibilityHint={t(info.isPhoto ? 'search.openPhoto' : 'search.openPaper')}
          style={wide ? styles.wide : styles.row}
          testID={testID}
        >
          <View>
            {wide ? (
              <Thumbnail uri={item.filePath} size={360} fill aspectRatio={1.62} radius={Radius.sm} testID={`${testID}-thumb`} />
            ) : info.isPhoto ? (
              <Thumbnail uri={item.filePath} size={RESULT_TILE} radius={Radius.sm} testID={`${testID}-thumb`} />
            ) : (
              <PaperTile kind={info.kind?.tint ?? 'other'} size={RESULT_TILE} testID={`${testID}-tile`} />
            )}
            {best ? <Pin size={wide ? 72 : 54} mood="found" delay={risen} style={wide ? styles.pinWide : styles.pinRow} /> : null}
          </View>

          <View style={[styles.body, wide ? null : styles.bodyRow]}>
            <View style={styles.meta}>
              <Icon name={info.isPhoto ? 'photos' : 'papers'} size={20} />
              <AppText variant="labelStrong">{kindWord}</AppText>
              {paperWord ? <Tag label={paperWord} tone={info.kind?.tint ?? 'neutral'} /> : null}
              {info.isPhoto && !info.wordsMatch ? <Tag label={t('search.looksLike')} tone="neutral" /> : null}
              {pinned ? (
                <View style={styles.star} testID={`${testID}-important`}>
                  <Icon name="star" size={24} filled fillColor={Colors.star} strokeWidth={2} />
                </View>
              ) : null}
            </View>

            {info.title ? (
              <HighlightedText
                text={info.title}
                terms={info.terms}
                variant="bodyStrong"
                color={Colors.text}
                numberOfLines={2}
              />
            ) : null}

            {mainText ? (
              <MatchedSnippet
                text={mainText}
                terms={info.terms}
                variant={info.isPhoto ? 'body' : 'small'}
                color={info.isPhoto ? Colors.text : Colors.textSecondary}
                numberOfLines={info.isPhoto ? 3 : 2}
                circle={!info.isLabels && enteredAt < PEN_ROWS}
                delay={penDelay}
                testID={`${testID}-snippet`}
              />
            ) : info.isPhoto ? (
              <AppText variant="body" color="textSecondary" numberOfLines={2}>
                {t('search.looksLikeQuery', { q: query.trim() })}
              </AppText>
            ) : null}

            {!info.isPhoto && item.timestamp ? (
              <AppText variant="small" color="textMuted" numberOfLines={1}>
                {t('papers.added', { when: ago(item.timestamp) })}
              </AppText>
            ) : null}
          </View>
        </PressableScale>
      </Reveal>
    );
  },
);
ResultItem.displayName = 'ResultItem';

/** How many rows get the pen. */
const PEN_ROWS = 3;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.lg },
  wide: { gap: Space.md },
  body: { gap: Space.xs },
  bodyRow: { flex: 1, minWidth: 0 },
  // The pin stands in the corner of what it found.
  pinWide: { position: 'absolute', right: Space.lg, bottom: Space.md },
  pinRow: { position: 'absolute', right: -Space.md, bottom: -Space.sm },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Space.xs + 2, minHeight: 28 },
  star: { marginLeft: 'auto' },
});
