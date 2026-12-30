import React, { forwardRef } from 'react';
import { StyleProp, StyleSheet, TextInput, TextInputProps, View, ViewStyle } from 'react-native';
import { Colors, Layout, MAX_FONT_SCALE, Radius, Space, Stroke, Type } from '../../theme';
import { useStrings } from '../../i18n';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { Pin } from './Pin';
import { PressableScale } from './PressableScale';

export interface SearchFieldProps
  extends Omit<TextInputProps, 'style' | 'value' | 'onChangeText' | 'placeholder'> {
  value?: string;
  onChangeText?: (text: string) => void;
  placeholder: string;
  /** Called when the clear (×) button is tapped. Defaults to `onChangeText('')`. */
  onClear?: () => void;
  clearLabel?: string;
  /** Show the red mic button. */
  onVoicePress?: () => void;
  voiceLabel?: string;
  /** The mic is listening: it shows "stop". */
  listening?: boolean;
  stopVoiceLabel?: string;
  /**
   * Show the field as a big button that opens search (Home). Typing happens
   * on the search screen; this keeps Home calm and the keyboard closed.
   */
  onPressFake?: () => void;
  /** Pinpointer is looking: the magnifier becomes the pin, reading along. */
  active?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * The search field: white, 66dp, in a thick ink outline, with a big red mic.
 * Nothing on the page is easier to see. While Pinpointer looks, the pin
 * takes the magnifier's place.
 */
export const SearchField = forwardRef<TextInput, SearchFieldProps>(
  (
    {
      value = '',
      onChangeText,
      placeholder,
      onClear,
      clearLabel,
      onVoicePress,
      voiceLabel,
      listening = false,
      stopVoiceLabel,
      onPressFake,
      active = false,
      containerStyle,
      testID = 'search-field',
      ...inputProps
    },
    ref,
  ) => {
    const { t } = useStrings();

    const lead = active ? (
      <Pin size={34} mood={listening ? 'listening' : 'thinking'} testID={`${testID}-looking`} />
    ) : (
      <Icon name="search" size={26} strokeWidth={2.5} />
    );
    const mic = onVoicePress ? (
      <IconButton
        icon={listening ? 'stop' : 'mic'}
        filled={listening}
        label={listening ? stopVoiceLabel ?? t('search.stopVoice') : voiceLabel ?? t('search.voice')}
        variant="find"
        size={50}
        iconSize={27}
        onPress={onVoicePress}
        testID={`${testID}-voice`}
      />
    ) : null;

    if (onPressFake) {
      return (
        <View style={[styles.field, containerStyle]} testID={testID}>
          <PressableScale
            onPress={onPressFake}
            accessibilityRole="search"
            accessibilityLabel={placeholder}
            style={styles.fakeTap}
            testID={`${testID}-open`}
          >
            {lead}
            <AppText variant="body" color="textMuted" numberOfLines={1} style={styles.flex}>
              {placeholder}
            </AppText>
          </PressableScale>
          {mic}
        </View>
      );
    }

    return (
      <View style={[styles.field, containerStyle]} testID={testID}>
        {lead}
        <TextInput
          ref={ref}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={Colors.textMuted}
          selectionColor={Colors.marker}
          cursorColor={Colors.find}
          returnKeyType="search"
          maxFontSizeMultiplier={MAX_FONT_SCALE}
          accessibilityLabel={placeholder}
          style={styles.input}
          testID={`${testID}-input`}
          {...inputProps}
        />
        {value.length > 0 ? (
          <IconButton
            icon="close"
            label={clearLabel ?? t('search.clear')}
            size={38}
            iconSize={20}
            variant="tonal"
            onPress={onClear ?? (() => onChangeText?.(''))}
            testID={`${testID}-clear`}
          />
        ) : null}
        {mic}
      </View>
    );
  },
);
SearchField.displayName = 'SearchField';

const styles = StyleSheet.create({
  field: {
    minHeight: Layout.searchFieldHeight,
    borderRadius: Radius.md + 4,
    backgroundColor: Colors.surface,
    borderWidth: Stroke.ink,
    borderColor: Colors.outline,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: Space.md + 2,
    paddingRight: Space.xs + 2,
    gap: Space.sm + 2,
  },
  fakeTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space.sm + 2,
    minHeight: Layout.searchFieldHeight - 2 * Stroke.ink,
  },
  flex: { flex: 1 },
  input: {
    ...Type.body,
    flex: 1,
    minWidth: 0,
    color: Colors.text,
    paddingVertical: Space.sm,
    includeFontPadding: false,
  },
});
