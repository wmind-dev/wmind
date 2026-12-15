import { useEffect, useState, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { LibraryBackdrop } from './LibraryBackdrop';
import { HOME_HEADER_GAP, HOME_HEADER_SIZE, headerLogoRadius, headerMorph, quickSearchWidth } from './libraryMotion';
import { LibrarySurface } from './LibraryGlass';
import { strings } from './strings';
import { useUI } from './ui';

const AnimatedImage = Animated.createAnimatedComponent(Image);
export function LibraryHeader({ active, offset, safeTop, inset, widthLimit, contentWidth, compact, onSize, children,
  searchButton, searchTicket, openSearch, expandedSearch }: {
  active: boolean; offset: SharedValue<number>; safeTop: number; inset: number; widthLimit: number; contentWidth: number; compact: boolean;
  searchButton: boolean; searchTicket?: number; openSearch: () => void; expandedSearch: (ready: boolean) => ReactNode;
  onSize: (height: number) => void; children: ReactNode;
}) {
  const { s, colors, reducedMotion, lang } = useUI();
  const surfaceWidth = quickSearchWidth(contentWidth, inset);
  const progress = useSharedValue(0);
  const [focusTicket, setFocusTicket] = useState<number>();
  const searching = searchTicket !== undefined;
  // Focus when the editable native input is actually visible. Identifying the
  // opening prevents a stopped/late animation from focusing a different input.
  useEffect(() => {
    if (reducedMotion) {
      progress.value = Number(searching);
      if (searchTicket !== undefined) setFocusTicket(searchTicket);
      return;
    }
    progress.value = withTiming(Number(searching), {
      duration: searching ? 230 : 190, easing: Easing.out(Easing.cubic),
    }, finished => {
      if (finished && searchTicket !== undefined) scheduleOnRN(setFocusTicket, searchTicket);
    });
    return () => { cancelAnimation(progress); };
  }, [progress, reducedMotion, searching, searchTicket]);
  const expanding = useAnimatedStyle(() => ({
    width: HOME_HEADER_SIZE + (surfaceWidth - HOME_HEADER_SIZE) * progress.value,
    opacity: Math.min(1, progress.value * 5.5),
  }));
  const fadeTools = useAnimatedStyle(() => ({ opacity: 1 - progress.value }));
  const logo = useAnimatedStyle(() => ({ borderRadius: headerLogoRadius(Math.max(headerMorph(offset.value, reducedMotion), progress.value)) }));
  const word = useAnimatedStyle(() => {
    const p = Math.max(headerMorph(offset.value, reducedMotion), progress.value);
    return { transform: [{ translateX: -105 * p }], opacity: 1 - p };
  });
  const veil = useAnimatedStyle(() => ({ opacity: colors.glass === colors.card ? 1 : Math.min(1, Math.max(0, offset.value / 24)) }));
  const tint = colors.page;
  const radius = HOME_HEADER_SIZE / 2;
  const origin = { position: 'absolute' as const, top: safeTop + 6, left: inset + HOME_HEADER_SIZE + HOME_HEADER_GAP };
  return <View testID="home-header" pointerEvents="box-none" onLayout={event => onSize(event.nativeEvent.layout.height)}
    style={{ position: 'absolute', top: 0, left: 0, right: 0 }}>
    {active && <LibraryBackdrop mode="header" signal={offset} extra={26} />}
    <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill,
      colors.glass === colors.card ? { backgroundColor: tint } : { bottom: -26,
        experimental_backgroundImage: 'linear-gradient(180deg, ' + tint +
          'ec 0%, ' + tint + 'c9 43%, ' + tint + '87 62%, ' + tint + '42 78%, ' + tint + '00 100%)' }, veil]} />
    <View pointerEvents="box-none" style={[s.row, { width: '100%', maxWidth: widthLimit, alignSelf: 'center',
      paddingTop: safeTop + 6, paddingBottom: 6, paddingHorizontal: inset, gap: HOME_HEADER_GAP }]}>
      <View pointerEvents="none" style={[s.row, { flex: 1, minWidth: HOME_HEADER_SIZE, gap: HOME_HEADER_GAP }]}>
        <AnimatedImage testID="home-logo" accessible accessibilityLabel="Wmind" accessibilityRole="image"
          source={require('../assets/icon.png')} style={[{ width: HOME_HEADER_SIZE, height: HOME_HEADER_SIZE }, logo]} />
        <View importantForAccessibility="no-hide-descendants" style={{ flex: 1, overflow: 'hidden' }}>
          <Animated.View style={word}>
            <Text numberOfLines={1} style={[s.h1, { fontSize: compact ? 22 : 25, lineHeight: 32 }]}>Wmind</Text>
          </Animated.View>
        </View>
      </View>
      <Animated.View testID="home-header-tools" pointerEvents={searching ? 'none' : 'box-none'}
        accessibilityElementsHidden={searching} importantForAccessibility={searching ? 'no-hide-descendants' : 'auto'} style={fadeTools}>
        <LibrarySurface signal={active && !searching ? offset : undefined} style={[s.row, { height: HOME_HEADER_SIZE }]} radius={radius}>
          {children}
        </LibrarySurface>
      </Animated.View>
      {(searchButton || searching) && <Animated.View pointerEvents={searching ? 'none' : 'auto'} accessibilityElementsHidden={searching}
        importantForAccessibility={searching ? 'no-hide-descendants' : 'auto'} style={[origin, fadeTools]}>
        <LibrarySurface signal={active && !searching ? offset : undefined} style={{ height: HOME_HEADER_SIZE, width: HOME_HEADER_SIZE }}
          radius={radius}>
          <Pressable testID="home-search-quick" accessibilityRole="button" accessibilityLabel={strings[lang].search}
            accessibilityState={{ expanded: searching }} onPress={openSearch} style={({ pressed }) => [
              s.round, { width: '100%', height: '100%', backgroundColor: pressed ? colors.pressed : undefined },
            ]}>
            <Feather name="search" size={20} color={colors.ink} />
          </Pressable>
        </LibrarySurface>
      </Animated.View>}
      <Animated.View pointerEvents={searching ? 'auto' : 'none'} accessibilityElementsHidden={!searching}
        importantForAccessibility={searching ? 'auto' : 'no-hide-descendants'}
        style={[origin, { height: HOME_HEADER_SIZE, borderRadius: radius, overflow: 'hidden' }, expanding]}>
        <LibrarySurface signal={active && searching ? offset : undefined}
          style={{ width: surfaceWidth, height: HOME_HEADER_SIZE, overflow: 'hidden' }} radius={radius}>
          {expandedSearch(searchTicket !== undefined && focusTicket === searchTicket)}
        </LibrarySurface>
      </Animated.View>
    </View>
  </View>;
}
