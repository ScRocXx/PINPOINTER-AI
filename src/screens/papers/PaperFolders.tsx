import React from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText, Icon, PressableScale, Reveal } from '../../components/ui';
import { BoxArt } from '../../components/art';
import { useStrings } from '../../i18n';
import { Colors, GUTTER, Paints, Radius, Space } from '../../theme';
import { PAPER_GROUPS, PAPER_GROUP_LOOK, PaperGroup, tintOf } from '../../utils/PaperGroups';

export interface PaperFoldersProps {
  counts: Record<PaperGroup, number>;
  /** The open folder. The others are put away while one is open. */
  selected: PaperGroup | null;
  onSelect: (group: PaperGroup | null) => void;
}

/** How much of each folder shows above the next one. */
const PITCH = 60;
const OVERLAP = 16;
const TAB = { width: 92, height: 13 };

/**
 * The kinds of papers as a stack of painted folders, like the ones at home:
 * one kind each, with how many are inside. Opening one puts the others away,
 * so its papers are right there under it; tapping it again closes it.
 */
export const PaperFolders: React.FC<PaperFoldersProps> = ({ counts, selected, onSelect }) => {
  const { t } = useStrings();
  const shown = PAPER_GROUPS.filter(g => selected === null || g === selected);
  return (
    <View style={styles.stack} accessibilityRole="radiogroup" accessibilityLabel={t('papers.categories')} testID="papers-groups">
      {shown.map((g, i) => {
        const look = PAPER_GROUP_LOOK[g];
        const n = counts[g];
        const empty = n === 0;
        const open = selected === g;
        // An empty folder has no colour: nothing to look for there.
        const bg = empty ? Paints.kagaz.bg : tintOf(g).bg;
        const at = PAPER_GROUPS.indexOf(g) % 3;
        return (
          <Reveal key={g} index={i} distance={30} style={i > 0 ? styles.next : null}>
            <PressableScale
              onPress={() => onSelect(open ? null : g)}
              disabled={empty}
              pressedScale={0.98}
              accessibilityRole="radio"
              accessibilityLabel={t('papers.categoryLabel', { name: t(look.label), n })}
              accessibilityState={{ selected: open, checked: open, disabled: empty }}
              testID={`papers-group-${g}`}
            >
              <View style={[styles.tab, { backgroundColor: bg, marginLeft: Space.lg + at * (TAB.width + Space.sm) }]} />
              <View style={[styles.folder, i < shown.length - 1 ? styles.covered : null, { backgroundColor: bg }]}>
                {empty ? <View style={styles.artGap} /> : <BoxArt kind={look.tint} width={58} />}
                <AppText variant="sign" color={empty ? 'textMuted' : 'text'} numberOfLines={1} style={styles.flex}>
                  {t(look.label)}
                </AppText>
                <View style={[styles.count, empty ? styles.countEmpty : null]}>
                  <AppText variant="labelStrong" color={empty ? 'textMuted' : 'text'}>
                    {String(n)}
                  </AppText>
                </View>
                {empty ? null : <Icon name={open ? 'close' : 'chevronRight'} size={24} strokeWidth={2.6} />}
              </View>
            </PressableScale>
          </Reveal>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stack: { paddingHorizontal: GUTTER },
  // Each folder stands in front of the one before it.
  next: { marginTop: -OVERLAP - TAB.height },
  tab: { width: TAB.width, height: TAB.height, borderTopLeftRadius: Radius.xs, borderTopRightRadius: Radius.xs },
  folder: {
    height: PITCH + 4,
    borderRadius: Radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space.md,
    paddingLeft: Space.md,
    paddingRight: Space.md,
  },
  covered: { height: PITCH + OVERLAP, paddingBottom: OVERLAP - 2 },
  artGap: { width: 58 },
  count: {
    minWidth: 36,
    height: 32,
    borderRadius: Radius.pill,
    paddingHorizontal: Space.sm + 2,
    backgroundColor: Colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countEmpty: { backgroundColor: 'transparent' },
});
