import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, NativeModules, ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { StackNavigationProp } from '@react-navigation/stack';
import {
  AppText,
  Button,
  Card,
  EmptyState,
  Icon,
  IconButton,
  ListRow,
  PressableScale,
  ProgressCard,
  Reveal,
  Screen,
  ScreenHeader,
  SearchField,
  SectionHeader,
  Sheet,
  SheetAction,
  Tag,
  useToast,
} from '../components/ui';
import { Colors, GUTTER, Layout, Places, Space, Stroke, Touch } from '../theme';
import { PaperTile } from '../components/art';
import { PaperFolders } from './papers/PaperFolders';
import { formatWhen, useStrings } from '../i18n';
import { RootStackParamList } from '../navigation/types';
import { getAllDocuments, searchDocuments } from '../database';
import { usePinpointerShared } from '../hooks/PinpointerContext';
import { usePinnedItems } from '../hooks/usePinnedItems';
import { describePlaces, usePdfPlaces } from '../hooks/usePdfPlaces';
import { useScreenFocus } from '../hooks/useScreenFocus';
import { forgetIfGone } from '../utils/MissingFiles';
import { AppLogger } from '../utils/AppLogger';
import {
  PAPER_GROUP_LOOK,
  Paper,
  PaperGroup,
  countByGroup,
  matchesQuery,
  toPaper,
} from '../utils/PaperGroups';

/** Papers shown before "Show more". */
export const PAPERS_PAGE = 30;
const SEARCH_DELAY_MS = 250;

const openPdf = (filePath: string): void => {
  const { StorageModule } = NativeModules;
  if (StorageModule?.openPDF) {
    StorageModule.openPDF(filePath.replace('file://', ''));
    return;
  }
  const uri = filePath.startsWith('file://') ? filePath : `file://${filePath}`;
  Linking.openURL(uri).catch(e => AppLogger.warn('Papers', 'Could not open the PDF', e));
};

/**
 * Papers: every PDF Pinpointer has read, newest first. Six painted folders
 * (ID cards, Bills, Bank, Medical, Tax, Other) narrow the list; the search
 * button finds a paper by any word in it, Hindi too. "Where Pinpointer
 * looks" opens the folders screen, and "Add a folder or PDF" adds more.
 */
export const DocumentVaultScreen: React.FC = () => {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
  const { t, ago } = useStrings();
  const toast = useToast();
  const focused = useScreenFocus();
  const { isPinned, toggle } = usePinnedItems();
  const places = usePdfPlaces();
  const { isSyncingDocs, docSyncCount, totalDocs, lastDocSyncTime, handleDocumentSync } = usePinpointerShared();

  const [papers, setPapers] = useState<Paper[]>([]);
  const [group, setGroup] = useState<PaperGroup | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [limit, setLimit] = useState(PAPERS_PAGE);
  const [addOpen, setAddOpen] = useState(false);

  const load = useCallback(() => {
    setPapers(getAllDocuments().map(toPaper));
  }, []);

  // Load when the tab is shown, and again when a document check starts or
  // finishes, so papers already read stay on screen during a check.
  useEffect(() => {
    if (focused) {
      load();
    }
  }, [focused, isSyncingDocs, load]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => setLimit(PAPERS_PAGE), [group, debounced]);

  const counts = useMemo(() => countByGroup(papers), [papers]);

  const shown: Paper[] = useMemo(() => {
    if (debounced) {
      // The search engine first (it understands Hindi and sound-alikes),
      // then plain matches it missed, so nothing that contains the word hides.
      const byPath = new Map(papers.map(p => [p.doc.filePath, p]));
      const found: Paper[] = [];
      const seen = new Set<string>();
      for (const r of searchDocuments(debounced)) {
        const p = r.type === 'DOCUMENT' ? byPath.get(r.filePath) : undefined;
        if (p && !seen.has(p.doc.filePath)) {
          found.push(p);
          seen.add(p.doc.filePath);
        }
      }
      for (const p of papers) {
        if (!seen.has(p.doc.filePath) && matchesQuery(p, debounced)) {
          found.push(p);
        }
      }
      return found;
    }
    return group ? papers.filter(p => p.group === group) : papers;
  }, [debounced, group, papers]);

  const open = useCallback(
    async (paper: Paper) => {
      if (await forgetIfGone(paper.doc.filePath, 'DOCUMENT')) {
        toast.show(t('error.fileGone'), { icon: 'alert' });
        load();
        return;
      }
      try {
        openPdf(paper.doc.filePath);
      } catch (e) {
        AppLogger.warn('Papers', 'Could not open the PDF', e);
        toast.show(t('papers.openFailed'), { icon: 'alert' });
      }
    },
    [load, t, toast],
  );

  const star = useCallback(
    async (paper: Paper) => {
      const now = await toggle({ uri: paper.doc.filePath, kind: 'DOCUMENT', title: paper.title });
      toast.show(t(now ? 'viewer.markedImportant' : 'viewer.removedImportant'), { icon: 'star' });
    },
    [t, toast, toggle],
  );

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
    setDebounced('');
  };

  const total = papers.length;

  // Without All files access, check the chosen folders and picked PDFs
  // quietly; with nothing to read yet, show where Pinpointer can look
  // instead of a pop-up.
  const findPapers = () => {
    if (!places.ready || places.standard) {
      handleDocumentSync();
    } else if (places.folders.length > 0 || total > 0) {
      handleDocumentSync(undefined, true);
    } else {
      navigation.navigate('PdfFolders');
    }
  };

  const startAdd = () => {
    if (places.canPick) {
      setAddOpen(true);
    } else {
      navigation.navigate('PdfFolders');
    }
  };

  const listTitle = group ? t(PAPER_GROUP_LOOK[group].label) : t('papers.recent');

  const progress = isSyncingDocs ? (
    <ProgressCard
      title={t('progress.papersTitle')}
      detail={totalDocs > 0 ? t('progress.countShort', { done: docSyncCount, total: totalDocs }) : undefined}
      value={totalDocs > 0 ? docSyncCount / totalDocs : undefined}
      state="running"
      style={styles.gutter}
      testID="papers-progress"
    />
  ) : total > 0 ? (
    <ProgressCard
      title={t('progress.allPapersReady', { total })}
      detail={t('progress.checked', { when: ago(lastDocSyncTime) })}
      state="done"
      actionLabel={t('progress.checkAgain')}
      onAction={findPapers}
      style={styles.gutter}
      testID="papers-ready"
    />
  ) : null;

  return (
    <Screen testID="papers-screen" padTop={false}>
      <ScreenHeader
        place="papers"
        title={t('papers.title')}
        subtitle={total > 0 ? t('papers.count', { n: total }) : undefined}
        actions={
          total > 0 ? (
            <IconButton
              icon={searchOpen ? 'close' : 'search'}
              label={t(searchOpen ? 'papers.closeSearch' : 'papers.search')}
              variant="paper"
              size={52}
              onPress={searchOpen ? closeSearch : () => setSearchOpen(true)}
              testID="papers-search-toggle"
            />
          ) : undefined
        }
      >
        {searchOpen ? (
          <SearchField
            value={query}
            onChangeText={setQuery}
            placeholder={t('papers.searchPlaceholder')}
            autoFocus
            returnKeyType="search"
            containerStyle={styles.search}
            testID="papers-search"
          />
        ) : null}
      </ScreenHeader>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" testID="papers-scroll">
        {progress}

        {!searchOpen && total > 0 ? <PaperFolders counts={counts} selected={group} onSelect={setGroup} /> : null}

        {!searchOpen && !group ? (
          <Card flush style={[styles.gutter, styles.where]}>
            <ListRow
              icon="folder"
              title={t('papers.whereLooks')}
              subtitle={places.ready ? describePlaces(t, places) : undefined}
              onPress={() => navigation.navigate('PdfFolders')}
              last
              testID="papers-where"
            />
          </Card>
        ) : null}

        {total === 0 && !isSyncingDocs ? (
          <EmptyState
            icon="papers"
            mood="idle"
            paint={Places.papers.bg}
            title={t('papers.emptyTitle')}
            body={t('papers.emptyBody')}
            actionLabel={t('progress.findNewPapers')}
            onAction={findPapers}
            secondaryLabel={t('papers.add')}
            onSecondary={startAdd}
            testID="papers-empty"
          />
        ) : null}

        {total > 0 && debounced && shown.length === 0 ? (
          <EmptyState
            icon="search"
            paint={Places.papers.bg}
            title={t('papers.noMatchTitle', { q: debounced })}
            body={t('papers.noMatchBody')}
            testID="papers-no-match"
          />
        ) : null}

        {shown.length > 0 ? (
          <>
            {!debounced ? (
              <SectionHeader
                title={listTitle}
                actionLabel={group ? t('papers.showAll') : undefined}
                onAction={group ? () => setGroup(null) : undefined}
              />
            ) : (
              <View style={styles.searchGap} />
            )}
            <View style={styles.list}>
              {shown.slice(0, limit).map((paper, i) => (
                <Reveal key={paper.doc.filePath} index={i} playKey={`${group ?? 'all'}|${debounced}`}>
                  <PaperRow
                    paper={paper}
                    when={formatWhen(t, ago, paper.doc.timestamp)}
                    pinned={isPinned(paper.doc.filePath)}
                    onOpen={() => open(paper)}
                    onStar={() => star(paper)}
                    testID={`paper-${i}`}
                  />
                </Reveal>
              ))}
            </View>
            {shown.length > limit ? (
              <Button
                label={t('search.showMore', { n: Math.min(PAPERS_PAGE, shown.length - limit) })}
                onPress={() => setLimit(l => l + PAPERS_PAGE)}
                variant="ghost"
                style={styles.more}
                testID="papers-more"
              />
            ) : null}
          </>
        ) : null}

        {total > 0 && !searchOpen ? (
          <Button
            label={t('papers.add')}
            icon="plus"
            variant="secondary"
            block
            onPress={startAdd}
            style={[styles.gutter, styles.add]}
            testID="papers-add"
          />
        ) : null}
      </ScrollView>

      <Sheet visible={addOpen} onClose={() => setAddOpen(false)} title={t('papers.addTitle')} testID="papers-add-sheet">
        <SheetAction
          icon="folder"
          label={t('papers.chooseFolder')}
          hint={t('papers.chooseFolderHint')}
          onPress={() => {
            setAddOpen(false);
            places.addFolder();
          }}
          testID="papers-add-folder"
        />
        <SheetAction
          icon="papers"
          label={t('papers.pickPdfs')}
          hint={t('papers.pickPdfsHint')}
          onPress={() => {
            setAddOpen(false);
            places.addFiles();
          }}
          testID="papers-add-files"
        />
        <View style={styles.tip}>
          <Icon name="share" size={22} />
          <AppText variant="small" color="textSecondary" style={styles.flex}>
            {t('papers.shareTip')}
          </AppText>
        </View>
      </Sheet>
    </Screen>
  );
};

interface PaperRowProps {
  paper: Paper;
  when: string;
  pinned: boolean;
  onOpen: () => void;
  onStar: () => void;
  testID?: string;
}

/** One paper: its kind's drawing, its name, when it was added and a star. */
const PaperRow: React.FC<PaperRowProps> = ({ paper, when, pinned, onOpen, onStar, testID }) => {
  const { t } = useStrings();
  const look = PAPER_GROUP_LOOK[paper.group];
  const title = paper.title || t('papers.untitled');
  const added = t('papers.added', { when });
  return (
    <View style={styles.rowCard} testID={testID}>
      <PressableScale
        onPress={onOpen}
        pressedScale={0.985}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${t(look.kind)}, ${added}`}
        style={styles.rowMain}
        testID={testID ? `${testID}-open` : undefined}
      >
        <PaperTile kind={look.tint} size={68} />
        <View style={styles.flex}>
          <AppText variant="bodyStrong" numberOfLines={2}>
            {title}
          </AppText>
          <View style={styles.meta}>
            <Tag label={t(look.kind)} tone={look.tint} />
            <AppText variant="small" color="textMuted" numberOfLines={1} style={styles.flexShrink}>
              {added}
            </AppText>
          </View>
        </View>
      </PressableScale>
      <IconButton
        icon="star"
        label={t('common.important')}
        accessibilityHint={t(pinned ? 'viewer.unmarkImportant' : 'viewer.markImportant')}
        selected={pinned}
        filled={pinned}
        iconSize={28}
        fillColor={Colors.star}
        onPress={onStar}
        testID={testID ? `${testID}-star` : undefined}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  content: { paddingTop: Layout.scallop + Space.lg, paddingBottom: Space.huge },
  flex: { flex: 1 },
  flexShrink: { flexShrink: 1 },
  gutter: { marginHorizontal: GUTTER, marginBottom: Space.lg },
  search: { marginHorizontal: GUTTER, marginBottom: Space.md },
  where: { marginTop: Space.xl, marginBottom: 0 },
  searchGap: { height: Space.sm },
  list: { paddingHorizontal: GUTTER },
  rowCard: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: Stroke.chip, borderBottomColor: Colors.line },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Space.md + 2, minHeight: Touch.comfortable, paddingVertical: Space.md },
  meta: { flexDirection: 'row', alignItems: 'center', gap: Space.sm, marginTop: Space.xxs },
  more: { alignSelf: 'center', marginTop: Space.sm },
  add: { marginTop: Space.xl },
  tip: { flexDirection: 'row', alignItems: 'center', gap: Space.md, paddingVertical: Space.md },
});
