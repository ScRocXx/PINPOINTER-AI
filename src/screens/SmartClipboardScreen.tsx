import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, Modal, ScrollView, Share, StyleSheet, TextInput, Vibration, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { StackNavigationProp } from '@react-navigation/stack';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import Clipboard from '@react-native-clipboard/clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppText,
  Button,
  Card,
  IconButton,
  ListRow,
  PenRing,
  Pin,
  PressableScale,
  Reveal,
  Screen,
  ScreenHeader,
  SectionHeader,
  Tag,
  useToast,
} from '../components/ui';
import { Colors, GUTTER, Layout, MAX_FONT_SCALE, Paints, Radius, Space, Stroke, Type } from '../theme';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useStrings } from '../i18n';
import { RootStackParamList } from '../navigation/types';
import { analyzeImage } from '../utils/VisionPipeline';
import { AppLogger } from '../utils/AppLogger';

/** What the screen shows: the start, reading, the words, none, or a failure. */
type Phase = 'start' | 'reading' | 'text' | 'noText' | 'error';

interface Clip {
  id: number;
  text: string;
}

/** Copies kept while the app is open, never saved (they may hold private numbers). */
const MAX_CLIPS = 5;
let sessionClips: Clip[] = [];

/** Tests only: forget the copies made so far. */
export const resetScanClipsForTests = () => {
  sessionClips = [];
};

/** Waits for the screen to slide in before heavy text reading starts. */
export const AUTO_SCAN_DELAY_MS = 400;

const PICKER = { mediaType: 'photo', quality: 0.5, maxWidth: 1024, maxHeight: 1024 } as const;

export const countWords = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

/**
 * Read text from a photo: take one or pick one, and Pinpointer reads the
 * words (Hindi and English) on the phone. The text can be fixed, copied or
 * shared. A photo with no words says so plainly (never "Success"), with a
 * way to try again. Opened with `scanUri` (from a photo), it starts reading
 * that photo at once.
 */
export const SmartClipboardScreen: React.FC = () => {
  const route = useRoute<RouteProp<RootStackParamList, 'SmartClipboard'>>();
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
  const { t } = useStrings();
  const toast = useToast();

  const [phase, setPhase] = useState<Phase>(route.params?.scanUri ? 'reading' : 'start');
  const [imageUri, setImageUri] = useState<string | null>(route.params?.scanUri ?? null);
  const [text, setText] = useState('');
  const [clips, setClips] = useState<Clip[]>(sessionClips);
  const [photoOpen, setPhotoOpen] = useState(false);

  // Only the latest reading may change the screen, and none after leaving it.
  const request = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const read = useCallback(async (uri: string) => {
    const id = ++request.current;
    setImageUri(uri);
    setText('');
    setPhase('reading');
    try {
      const result = await analyzeImage(uri);
      if (!alive.current || id !== request.current) {
        return;
      }
      // Labels ("dog, grass") are not words to copy: only real text counts.
      if (result.detection_type === 'TEXT' && result.raw_text.trim()) {
        setText(result.raw_text.trim());
        setPhase('text');
        Vibration.vibrate(30);
      } else {
        setPhase('noText');
      }
    } catch (e) {
      AppLogger.error('Scan', 'Could not read the photo', e);
      if (alive.current && id === request.current) {
        setPhase('error');
      }
    }
  }, []);

  // Opened from a photo: read it once the screen has slid in.
  const scanUri = route.params?.scanUri;
  useEffect(() => {
    if (!scanUri) {
      return;
    }
    navigation.setParams({ scanUri: undefined });
    const timer = setTimeout(() => read(scanUri), AUTO_SCAN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [navigation, read, scanUri]);

  const takePhoto = async () => {
    try {
      const result = await launchCamera({ ...PICKER, saveToPhotos: false });
      const uri = result.assets?.[0]?.uri;
      if (uri) {
        read(uri);
      }
    } catch (e) {
      AppLogger.error('Scan', 'Camera failed', e);
      toast.show(t('scan.errorTitle'), { icon: 'alert' });
    }
  };

  const pickPhoto = async () => {
    try {
      const result = await launchImageLibrary(PICKER);
      const uri = result.assets?.[0]?.uri;
      if (uri) {
        read(uri);
      }
    } catch (e) {
      AppLogger.error('Scan', 'Gallery picker failed', e);
      toast.show(t('scan.errorTitle'), { icon: 'alert' });
    }
  };

  const copy = (value: string) => {
    const clean = value.trim();
    if (!clean) {
      return;
    }
    Clipboard.setString(clean);
    Vibration.vibrate(30);
    toast.show(t('common.copied'), { icon: 'copy' });
    sessionClips = [{ id: Date.now(), text: clean }, ...sessionClips.filter(c => c.text !== clean)].slice(0, MAX_CLIPS);
    setClips(sessionClips);
  };

  const share = async () => {
    const clean = text.trim();
    if (!clean) {
      return;
    }
    try {
      await Share.share({ message: clean });
    } catch (e) {
      AppLogger.warn('Scan', 'Share failed', e);
    }
  };

  const startOver = () => {
    request.current += 1;
    setPhase('start');
    setImageUri(null);
    setText('');
  };

  const close = () => {
    if (navigation.canGoBack?.()) {
      navigation.goBack();
    } else {
      navigation.navigate('Main');
    }
  };

  const words = countWords(text);

  return (
    <Screen padTop={false} padBottom testID="scan-screen">
      <ScreenHeader
        place="scan"
        size="compact"
        title={t('scan.title')}
        actions={<IconButton icon="close" label={t('common.close')} variant="paper" size={52} onPress={close} testID="scan-close" />}
      />

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" testID="scan-scroll">
        {phase === 'start' ? (
          <>
            <Reveal>
              <View style={styles.start} testID="scan-start">
                <ScanArt />
              </View>
            </Reveal>
            <AppText variant="body" color="textSecondary">
              {t('scan.intro')}
            </AppText>
            <Tag label={t('scan.languages')} tone="neutral" icon="language" />
            <View style={styles.actions}>
              <Button label={t('scan.takePhoto')} icon="camera" variant="find" block onPress={takePhoto} testID="scan-camera" />
              <Button label={t('scan.pickPhoto')} icon="photos" variant="secondary" block onPress={pickPhoto} testID="scan-gallery" />
            </View>

            {clips.length > 0 ? (
              <>
                <SectionHeader title={t('scan.copiedBefore')} style={styles.clipsHeader} />
                <Card flush testID="scan-clips">
                  {clips.map((clip, i) => (
                    <ListRow
                      key={clip.id}
                      icon="copy"
                      title={clip.text}
                      accessibilityLabel={t('scan.copyAgain', { text: clip.text })}
                      onPress={() => copy(clip.text)}
                      chevron={false}
                      last={i === clips.length - 1}
                      testID={`scan-clip-${i}`}
                    />
                  ))}
                </Card>
              </>
            ) : null}
          </>
        ) : null}

        {phase !== 'start' && imageUri ? (
          <View>
          <PressableScale
            onPress={() => setPhotoOpen(true)}
            pressedScale={0.985}
            disabled={phase === 'reading'}
            accessibilityRole="imagebutton"
            accessibilityLabel={t('scan.viewPhoto')}
            style={styles.stage}
            testID="scan-photo"
          >
            <Image source={{ uri: imageUri }} style={StyleSheet.absoluteFill} resizeMode="cover" testID="scan-photo-image" />
            {phase === 'noText' || phase === 'error' ? <View style={styles.dim} /> : null}
            {phase === 'reading' ? <ReadingLight /> : null}
          </PressableScale>
          {phase === 'text' ? <Pin size={76} mood="found" delay={120} style={styles.landed} testID="scan-found" /> : null}
          </View>
        ) : null}

        {phase === 'reading' ? (
          <View style={styles.reading} accessibilityLiveRegion="polite" testID="scan-reading">
            <Pin size={72} mood="thinking" shadow />
            <AppText variant="heading" align="center">
              {t('scan.reading')}
            </AppText>
            <Tag label={t('scan.languages')} tone="neutral" icon="language" />
          </View>
        ) : null}

        {phase === 'text' ? (
          <>
            <Reveal index={0}>
              <View style={styles.tags}>
                <Tag label={t('scan.languages')} tone="neutral" icon="language" />
                <Tag
                  label={words === 1 ? t('scan.oneWord') : t('scan.words', { n: words })}
                  tone="found"
                  icon="check"
                  testID="scan-words"
                />
              </View>
            </Reveal>
            <Reveal index={1}>
              <View style={styles.textCard} testID="scan-text-card">
                <AppText variant="heading" accessibilityRole="header">
                  {t('scan.textFound')}
                </AppText>
                <TextInput
                  value={text}
                  onChangeText={setText}
                  multiline
                  scrollEnabled={false}
                  textAlignVertical="top"
                  accessibilityLabel={t('scan.textLabel')}
                  maxFontSizeMultiplier={MAX_FONT_SCALE}
                  selectionColor={Colors.marker}
                  cursorColor={Colors.find}
                  style={styles.textInput}
                  testID="scan-text"
                />
                <AppText variant="small" color="textMuted">
                  {t('scan.editHint')}
                </AppText>
              </View>
            </Reveal>
            <Reveal index={2}>
              <View style={styles.actions}>
                <Button
                  label={t('common.copyText')}
                  icon="copy"
                  block
                  onPress={() => copy(text)}
                  disabled={!text.trim()}
                  testID="scan-copy"
                />
                {/* One per line: two side by side wrap at large text sizes. */}
                <Button label={t('common.share')} icon="share" variant="secondary" block onPress={share} disabled={!text.trim()} testID="scan-share" />
                <Button label={t('scan.another')} icon="camera" variant="ghost" block onPress={startOver} testID="scan-another" />
              </View>
            </Reveal>
          </>
        ) : null}

        {phase === 'noText' || phase === 'error' ? (
          <Reveal>
            <View style={styles.outcome} accessibilityLiveRegion="polite" testID={phase === 'noText' ? 'scan-no-text' : 'scan-error'}>
              <Pin size={88} mood="puzzled" shadow playful style={styles.outcomePin} />
              <AppText variant="heading" align="center" accessibilityRole="header">
                {t(phase === 'noText' ? 'scan.noTextTitle' : 'scan.errorTitle')}
              </AppText>
              <AppText variant="body" color="textSecondary" align="center">
                {t(phase === 'noText' ? 'scan.noTextBody' : 'scan.errorBody')}
              </AppText>
              <View style={[styles.actions, styles.outcomeActions]}>
                <Button
                  label={t('common.tryAgain')}
                  icon={phase === 'noText' ? 'camera' : 'refresh'}
                  block
                  onPress={phase === 'noText' || !imageUri ? takePhoto : () => read(imageUri)}
                  testID="scan-retry"
                />
                <Button label={t('scan.pickAnother')} icon="photos" variant="secondary" block onPress={pickPhoto} testID="scan-pick-another" />
              </View>
            </View>
          </Reveal>
        ) : null}
      </ScrollView>

      <PhotoModal uri={photoOpen ? imageUri : null} onClose={() => setPhotoOpen(false)} />
    </Screen>
  );
};

/** The whole photo on the night stage, to check what was read. */
const PhotoModal: React.FC<{ uri: string | null; onClose: () => void }> = ({ uri, onClose }) => {
  const { t } = useStrings();
  const insets = useSafeAreaInsets();
  if (!uri) {
    return null;
  }
  return (
    <Modal visible transparent statusBarTranslucent animationType="fade" onRequestClose={onClose} testID="scan-photo-modal">
      <View style={styles.night}>
        <Image source={{ uri }} style={styles.nightImage} resizeMode="contain" accessibilityIgnoresInvertColors />
        <IconButton
          icon="close"
          label={t('common.close')}
          variant="onNight"
          onPress={onClose}
          style={[styles.nightClose, { top: insets.top + Space.sm }]}
          testID="scan-photo-close"
        />
      </View>
    </Modal>
  );
};

/** A yellow light passing down the photo while it's being read. */
const ReadingLight: React.FC = () => {
  const reduceMotion = useReducedMotion();
  const y = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) {
      y.setValue(0.5);
      return;
    }
    const sweep = (toValue: number) =>
      Animated.timing(y, { toValue, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([sweep(1), sweep(0)]));
    loop.start();
    return () => loop.stop();
  }, [reduceMotion, y]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.light,
        { transform: [{ translateY: y.interpolate({ inputRange: [0, 1], outputRange: [-LIGHT / 2, STAGE_HEIGHT - LIGHT / 2] }) }] },
      ]}
      testID="scan-light"
    />
  );
};

/** What Scan does, drawn: a letter on the desk, the amount circled, the pin reading it. */
const ScanArt: React.FC = () => (
  <View style={styles.desk} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
    <View style={styles.letter}>
      <View style={styles.letterHead} />
      {(['92%', '100%', '78%'] as const).map(w => (
        <View key={w} style={[styles.letterLine, { width: w }]} />
      ))}
      <View style={styles.amount}>
        <AppText variant="sign" maxFontSizeMultiplier={1}>
          ₹ 1,240
        </AppText>
        <PenRing inset={2} insetX={12} thickness={4} delay={700} />
      </View>
      <View style={[styles.letterLine, styles.letterLast]} />
    </View>
    <Pin size={112} mood="found" delay={250} shadow style={styles.deskPin} />
  </View>
);

const STAGE_HEIGHT = 250;
const LIGHT = 54;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: GUTTER, paddingTop: Layout.scallop + Space.xl, paddingBottom: Space.huge, gap: Space.lg },
  stage: {
    height: STAGE_HEIGHT,
    borderRadius: Radius.sm,
    overflow: 'hidden',
    backgroundColor: Colors.sunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  light: { position: 'absolute', left: 0, right: 0, top: 0, height: LIGHT, backgroundColor: Colors.marker, opacity: 0.62 },
  landed: { position: 'absolute', right: Space.lg, bottom: -Space.md },
  start: { borderRadius: Radius.sm, overflow: 'hidden' },
  desk: { height: STAGE_HEIGHT, backgroundColor: Paints.santra.bg, alignItems: 'center', overflow: 'hidden' },
  letter: {
    position: 'absolute',
    top: 26,
    width: 206,
    height: 270,
    backgroundColor: Colors.surface,
    borderRadius: 3,
    padding: Space.xl,
    gap: Space.md,
    transform: [{ rotate: '-4deg' }, { translateX: -34 }],
  },
  letterHead: { width: '58%', height: 14, borderRadius: 3, backgroundColor: Paints.neel.deep },
  letterLine: { height: 7, borderRadius: 3, backgroundColor: Colors.line },
  letterLast: { width: '60%' },
  amount: { alignSelf: 'flex-start', marginLeft: Space.lg, marginVertical: Space.sm },
  deskPin: { position: 'absolute', right: 40, bottom: 34 },
  dim: { ...StyleSheet.absoluteFillObject, backgroundColor: Colors.canvas, opacity: 0.55 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
  actions: { gap: Space.md },
  clipsHeader: { marginHorizontal: -GUTTER, marginTop: Space.sm, marginBottom: -Space.sm },
  reading: { alignItems: 'center', gap: Space.md, paddingTop: Space.lg },
  textCard: { gap: Space.sm },
  textInput: {
    ...Type.body,
    color: Colors.text,
    minHeight: 120,
    padding: Space.lg,
    borderRadius: Radius.md,
    borderWidth: Stroke.ink,
    borderColor: Colors.outline,
    backgroundColor: Colors.surface,
  },
  outcome: { alignItems: 'center', gap: Space.sm, paddingTop: Space.lg },
  outcomePin: { marginBottom: Space.md },
  outcomeActions: { alignSelf: 'stretch', marginTop: Space.lg },
  night: { flex: 1, backgroundColor: Colors.night, justifyContent: 'center' },
  nightImage: { width: '100%', height: '80%' },
  nightClose: { position: 'absolute', right: GUTTER },
});
