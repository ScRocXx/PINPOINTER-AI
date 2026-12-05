import React, { memo } from 'react';
import { LayoutChangeEvent, ScrollView, StyleSheet, View } from 'react-native';
import { ComposedGesture, GestureDetector, GestureType } from 'react-native-gesture-handler';
import { AppText, BeamGradient, Button, HighlightedText, Icon, IconButton, IconName, PressableScale, Tag } from '../ui';
import { Colors, Elevation, GUTTER, Radius, Space, Touch } from '../../theme';
import { useStrings } from '../../i18n';
import { FactId } from '../../utils/KeyFacts';
import { FactLine, KindLook } from './factWords';

type ViewerGesture = ComposedGesture | GestureType;

/** Facts made of words (a long name, biller or journey) may take two lines; numbers and dates keep one. */
const WORDY = new Set<FactId>(['name', 'biller', 'route', 'medicine', 'matched']);

// ─── The bar ─────────────────────────────────────────────────────────────────

export interface ViewerBarProps {
  /** Why this photo is here: “Matched “pan card” · 61 words”. */
  summary: string;
  /** What kind of paper it is, when the facts say so. */
  kind: KindLook | null;
  /** Up to three things worth copying, each one tap. */
  facts: ReadonlyArray<FactLine>;
  /** The photo has words: Copy and All text show; else Read text (when given). */
  hasText: boolean;
  onCopyFact: (line: FactLine) => void;
  onShare: () => void;
  onCopyText: () => void;
  onReadText?: () => void;
  onGallery: () => void;
  onShowText: () => void;
  /** Swipes up and down on the bar (it follows the finger). */
  gesture: ViewerGesture;
  bottomInset: number;
  onLayout: (e: LayoutChangeEvent) => void;
  testID: string;
}

/**
 * The white bar under the photo: one line saying why the photo is here, the
 * paper's key facts with one-tap copy (a PAN card's name, number and date of
 * birth; a bill's amount, due date and company...), and four plain actions.
 * Swipe it up (or press All text) for every word in the photo.
 */
export const ViewerBar: React.FC<ViewerBarProps> = memo(
  ({
    summary,
    kind,
    facts,
    hasText,
    onCopyFact,
    onShare,
    onCopyText,
    onReadText,
    onGallery,
    onShowText,
    gesture,
    bottomInset,
    onLayout,
    testID,
  }) => {
    const { t } = useStrings();
    return (
      <GestureDetector gesture={gesture}>
        <View
          style={[styles.sheet, { paddingBottom: Space.lg + bottomInset }]}
          onLayout={onLayout}
          collapsable={false}
          testID={`${testID}-bar`}
        >
          <View style={styles.handle} />
          <View style={styles.summaryRow}>
            {kind ? <Tag label={t(kind.label)} tone={kind.tone} icon={kind.icon} style={styles.middle} testID={`${testID}-kind`} /> : null}
            <AppText variant="bodyStrong" numberOfLines={2} style={styles.summary} testID={`${testID}-summary`}>
              {summary}
            </AppText>
          </View>

          {facts.length > 0 ? (
            <View style={styles.facts} testID={`${testID}-facts`}>
              {facts.map((line, i) => (
                <FactRow key={line.id} line={line} first={i === 0} onCopy={onCopyFact} testID={`${testID}-fact-${line.id}`} />
              ))}
            </View>
          ) : null}

          <View style={styles.actions}>
            <BarAction icon="share" label={t('common.share')} tint={TINT.share} onPress={onShare} testID={`${testID}-share`} />
            {hasText ? (
              <BarAction
                icon="copy"
                label={t('viewer.action.copy')}
                hint={t('common.copyText')}
                tint={TINT.copy}
                onPress={onCopyText}
                testID={`${testID}-copy`}
              />
            ) : onReadText ? (
              <BarAction
                icon="readText"
                label={t('viewer.readText')}
                hint={t('viewer.readTextHint')}
                tint={TINT.copy}
                onPress={onReadText}
                testID={`${testID}-read`}
              />
            ) : null}
            <BarAction
              icon="open"
              label={t('common.gallery')}
              hint={t('viewer.openGallery')}
              tint={TINT.gallery}
              onPress={onGallery}
              testID={`${testID}-gallery`}
            />
            {hasText ? (
              <BarAction
                icon="chevronUp"
                label={t('viewer.action.text')}
                hint={t('viewer.showTextHint')}
                tint={TINT.text}
                onPress={onShowText}
                testID={`${testID}-show-text`}
              />
            ) : null}
          </View>
        </View>
      </GestureDetector>
    );
  },
);

/** Each action has its own soft colour, so they are told apart at a glance. */
const TINT = {
  share: { bg: Colors.primarySoft, ink: Colors.primary },
  copy: { bg: Colors.foundSoft, ink: Colors.foundInk },
  gallery: { bg: Colors.sunken, ink: Colors.text },
  text: { bg: Colors.foundSoft, ink: Colors.foundInk },
} as const;

interface BarActionProps {
  icon: IconName;
  label: string;
  hint?: string;
  tint: { bg: string; ink: string };
  onPress: () => void;
  testID?: string;
}

/** A round 48dp button with its word under it. */
const BarAction: React.FC<BarActionProps> = ({ icon, label, hint, tint, onPress, testID }) => (
  <PressableScale
    onPress={onPress}
    pressedScale={0.92}
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityHint={hint}
    style={styles.action}
    testID={testID}
  >
    <View style={[styles.actionCircle, { backgroundColor: tint.bg }]}>
      <Icon name={icon} size={22} color={tint.ink} strokeWidth={2} />
    </View>
    <AppText variant="label" numberOfLines={1}>
      {label}
    </AppText>
  </PressableScale>
);

interface FactRowProps {
  line: FactLine;
  first: boolean;
  onCopy: (line: FactLine) => void;
  testID?: string;
}

/** "Name   ASHA VERMA   ⧉": the whole row copies. A hidden number keeps its dots and a lock. */
const FactRow: React.FC<FactRowProps> = memo(({ line, first, onCopy, testID }) => {
  const { t } = useStrings();
  return (
    <PressableScale
      onPress={() => onCopy(line)}
      pressedScale={0.98}
      accessibilityRole="button"
      accessibilityLabel={`${line.label}, ${line.value}`}
      accessibilityHint={line.masked ? t('viewer.hiddenFactHint') : t('viewer.copyFact', { what: line.label })}
      style={[styles.factRow, first ? null : styles.factDivider]}
      testID={testID}
    >
      <AppText variant="small" color="textSecondary" numberOfLines={2} style={styles.factLabel}>
        {line.label}
      </AppText>
      <View style={styles.factValue}>
        <AppText variant="bodyStrong" numberOfLines={WORDY.has(line.id) ? 2 : 1} style={styles.shrink}>
          {line.value}
        </AppText>
        {line.masked ? <Icon name="lock" size={16} color={Colors.textMuted} strokeWidth={2} /> : null}
      </View>
      <Icon name="copy" size={20} color={Colors.primary} strokeWidth={2} />
    </PressableScale>
  );
});

// ─── The text ────────────────────────────────────────────────────────────────

export interface TextPanelProps {
  text: string;
  /** The searched words, marked in the text. */
  terms: ReadonlyArray<string>;
  /** Numbers in it were hidden when it was read: say so. */
  hidden: boolean;
  maxHeight: number;
  minHeight: number;
  onCopy: () => void;
  onHide: () => void;
  /** Swipes down on its head (the text itself scrolls). */
  gesture: ViewerGesture;
  bottomInset: number;
  onLayout: (e: LayoutChangeEvent) => void;
  testID: string;
}

/**
 * Every word Pinpointer read in the photo, swiped up over the bar: the
 * searched words marked, Copy right there, and the note that ID numbers are
 * hidden when they are. Its head drags it back down.
 */
export const TextPanel: React.FC<TextPanelProps> = memo(
  ({ text, terms, hidden, maxHeight, minHeight, onCopy, onHide, gesture, bottomInset, onLayout, testID }) => {
    const { t } = useStrings();
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    return (
      <View
        style={[styles.sheet, styles.panel, { maxHeight, minHeight, paddingBottom: Space.lg + bottomInset }]}
        onLayout={onLayout}
        testID={`${testID}-panel`}
      >
        <GestureDetector gesture={gesture}>
          <View style={styles.panelHead} collapsable={false}>
            <View style={styles.handle} />
            <View style={styles.panelTitleRow}>
              <AppText variant="heading" accessibilityRole="header" numberOfLines={1} style={styles.shrink}>
                {t('viewer.textInPhoto')}
              </AppText>
              {words > 0 ? (
                <Tag
                  label={words === 1 ? t('scan.oneWord') : t('scan.words', { n: words })}
                  tone="found"
                  icon="check"
                  style={styles.middle}
                  testID={`${testID}-words`}
                />
              ) : null}
              <View style={styles.flex} />
              <IconButton
                icon="chevronDown"
                label={t('viewer.hideText')}
                variant="tonal"
                onPress={onHide}
                testID={`${testID}-hide-text`}
              />
            </View>
          </View>
        </GestureDetector>

        <View style={styles.panelTools}>
          <Button label={t('common.copyText')} icon="copy" variant="secondary" size="compact" onPress={onCopy} testID={`${testID}-copy-all`} />
          {hidden ? (
            <View style={styles.note} testID={`${testID}-hidden-note`}>
              <Icon name="lock" size={18} color={Colors.textMuted} strokeWidth={2} />
              <AppText variant="small" color="textMuted" style={styles.shrink}>
                {t('viewer.hiddenNumbers')}
              </AppText>
            </View>
          ) : null}
        </View>

        <View style={styles.textFrame}>
          {/* The beam marks what was found: the words in this photo. */}
          <BeamGradient style={styles.textBeam} />
          <ScrollView style={styles.textBox} contentContainerStyle={styles.textBoxContent} nestedScrollEnabled>
            {terms.length > 0 ? (
              <HighlightedText text={text} terms={terms} variant="body" color={Colors.text} selectable testID={`${testID}-text`} />
            ) : (
              <AppText variant="body" selectable testID={`${testID}-text`}>
                {text}
              </AppText>
            )}
          </ScrollView>
        </View>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  sheet: {
    backgroundColor: Colors.surface,
    borderTopLeftRadius: Radius.lg,
    borderTopRightRadius: Radius.lg,
    paddingHorizontal: GUTTER,
    paddingTop: Space.sm,
    gap: Space.md,
    ...Elevation.raised,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: Colors.lineStrong,
  },
  summaryRow: { flexDirection: 'row', alignItems: 'center', gap: Space.sm, flexWrap: 'wrap' },
  summary: { flexShrink: 1 },
  middle: { alignSelf: 'center' },
  facts: {
    backgroundColor: Colors.canvas,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: Colors.line,
    paddingHorizontal: Space.md,
  },
  factRow: { flexDirection: 'row', alignItems: 'center', gap: Space.md, minHeight: Touch.min, paddingVertical: Space.xs },
  factDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.line },
  factLabel: { width: '32%' },
  factValue: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Space.xs },
  actions: { flexDirection: 'row', justifyContent: 'space-around', gap: Space.xs },
  action: { flex: 1, alignItems: 'center', gap: Space.xs, minHeight: Touch.comfortable },
  actionCircle: {
    width: Touch.min,
    height: Touch.min,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panel: { gap: Space.sm },
  panelHead: { gap: Space.xs },
  panelTitleRow: { flexDirection: 'row', alignItems: 'center', gap: Space.sm },
  panelTools: { flexDirection: 'row', alignItems: 'center', gap: Space.md, flexWrap: 'wrap' },
  note: { flexDirection: 'row', alignItems: 'center', gap: Space.xs + 2, flexShrink: 1 },
  textFrame: {
    flexShrink: 1,
    flexDirection: 'row',
    backgroundColor: Colors.canvas,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: Colors.line,
    overflow: 'hidden',
  },
  textBeam: { width: 5 },
  textBox: { flex: 1 },
  textBoxContent: { paddingHorizontal: Space.lg, paddingVertical: Space.md },
});
