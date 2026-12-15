import { createContext, type ComponentProps, type ComponentRef, type ReactNode, type Ref, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Animated, BackHandler, Easing, Image, Keyboard, KeyboardAvoidingView, Modal, PixelRatio, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocales } from 'expo-localization';
import Storage from 'expo-sqlite/kv-store';
import Feather from '@expo/vector-icons/Feather';
import { StatusBar } from 'expo-status-bar';
import { darkTheme, servicePreference, themePreference, type AIService, type ThemeMode } from './appearance';
import { layoutFor, languageFor, palette, savedLanguage, saveLanguage, type Language, type LanguageMode } from './appearance';
import { strings } from './strings';

import { ModalMaterial, nativeModalMaterial } from './ModalMaterial';
import { GlassAlert, panelAllowsNativeMaterial, panelScrolls } from './dialogs';
import { initialSheet, sheetFrames, sheetStep } from './sheetMotion';
export { GlassAlert };
export const useResponsive = () => layoutFor(useWindowDimensions());

export type Icon = ComponentProps<typeof Feather>['name'];
function makeStyles(c: ReturnType<typeof palette>) {
  return StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center' },
    page: { flex: 1, backgroundColor: c.page },
    h1: { color: c.ink, fontSize: 29, lineHeight: 38, fontWeight: '800', letterSpacing: -0.8 },
    h2: { color: c.ink, fontSize: 19, lineHeight: 26, fontWeight: '700' },
    body: { color: c.ink, fontSize: 16, lineHeight: 23, fontWeight: '500' },
    small: { color: c.dim, fontSize: 13, lineHeight: 19 },
    input: { minHeight: 48, padding: 14, borderRadius: 16, backgroundColor: c.field, color: c.ink, fontSize: 17 },
    card: { backgroundColor: c.card, padding: 16, borderRadius: 20 },
    round: { height: 44, width: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    section: { paddingHorizontal: 20, paddingVertical: 14, gap: 12 },
    label: { fontSize: 12, fontWeight: '600', color: c.ink },
    glass: { backgroundColor: c.glass, borderColor: c.hairline, borderWidth: StyleSheet.hairlineWidth, borderRadius: 24,
      boxShadow: [{ offsetX: 0, offsetY: 4, blurRadius: 14, color: c.dark ? '#00000030' : '#4e231112' }] },
  });
}

// Compatibility for existing screens while migrating them to useUI().
const light = palette(false);
export const { ink, dim, red, accent: teal } = light;
export const s = makeStyles(light);

type UI = {
  theme: ThemeMode; setTheme: (theme: ThemeMode) => void;
  aiMode: AIService; setAIMode: (service: AIService) => void;
  colors: ReturnType<typeof palette>; s: ReturnType<typeof makeStyles>;
  lang: Language; mode: LanguageMode; setMode: (mode: LanguageMode) => void; reducedMotion: boolean;
};
const UIContext = createContext<UI>({
  theme: 'system', setTheme: () => {}, aiMode: 'server', setAIMode: () => {},
  colors: light, s, lang: 'en', mode: 'system', setMode: () => {}, reducedMotion: true });
export const useUI = () => useContext(UIContext);

export function UIProvider({ children }: { children: ReactNode }) {
  const reducedMotion = useMotionPreference();
  const [theme, changeTheme] = useState(() => themePreference.read(Storage));
  const [aiMode, changeService] = useState(() => servicePreference.read(Storage));
  const dark = darkTheme(theme, useColorScheme());
  const locales = useLocales();
  const [mode, change] = useState(() => savedLanguage(Storage));
  const [solid, reduce] = useState(false);
  const lang = languageFor(mode, locales.map(l => l.languageCode));
  useEffect(() => {
    let pending = true;
    const android = Platform.OS === 'android';
    const subscription = AccessibilityInfo.addEventListener(android ? 'highTextContrastChanged' : 'reduceTransparencyChanged',
      enabled => { pending = false; reduce(enabled); });
    const initial = android ? AccessibilityInfo.isHighTextContrastEnabled() : AccessibilityInfo.isReduceTransparencyEnabled();
    void initial.then(value => { if (pending) reduce(value); }).catch(() => {});
    return () => { pending = false; subscription.remove(); };
  }, []);
  const setMode = useCallback((value: LanguageMode) => {
    change(value);
    if (!saveLanguage(Storage, value)) {
      const t = strings[languageFor(value, locales.map(l => l.languageCode))];
      GlassAlert.alert(t.language, t.temporary);
    }
  }, [locales]);
  const setTheme = useCallback((next: ThemeMode) => {
    changeTheme(next);
    if (!themePreference.write(Storage, next)) GlassAlert.toast(strings[lang].temporary);
  }, [lang]);
  const setAIMode = useCallback((next: AIService) => {
    changeService(next);
    if (!servicePreference.write(Storage, next)) GlassAlert.toast(strings[lang].temporary);
  }, [lang]);
  const colors = useMemo(() => palette(dark, solid), [dark, solid]);
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const value = useMemo(() => ({ colors, s: styles, lang, mode, setMode, reducedMotion, theme, setTheme, aiMode, setAIMode }),
    [colors, styles, lang, mode, setMode, reducedMotion, theme, setTheme, aiMode, setAIMode]);
  return <UIContext.Provider value={value}><StatusBar style={dark ? 'light' : 'dark'} /><DialogHost>{children}</DialogHost></UIContext.Provider>;
}

// Reuse the actual brand gradient as a native bitmap. No extra GPU canvas, blur or native module.
export function BrandGradient() {
  const { colors } = useUI();
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.brand }]}>
    <Image accessible={false} source={require('../assets/background.png')} resizeMode="stretch" style={{ width: '100%', height: '100%' }} />
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.shade }]} />
  </View>;
}

type ButtonProps = { buttonRef?: Ref<ComponentRef<typeof View>>; label: string; icon: Icon; action: () => void; disabled?: boolean; color?: string; testID?: string };
export function Button({ buttonRef, label, icon, action, disabled, color, testID }: ButtonProps) {
  const { colors, s } = useUI();
  return <Pressable ref={buttonRef} testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={action}
    style={({ pressed }) => [s.round, { backgroundColor: pressed ? colors.pressed : 'transparent', opacity: disabled ? 0.4 : 1 }]}>
    <Feather name={icon} size={21} color={color ?? colors.ink} />
  </Pressable>;
}
export function Tool({ label, icon, action, disabled, color, testID }: ButtonProps) {
  const { colors, s } = useUI();
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={action}
    style={({ pressed }) => ({ flex: 1, minWidth: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 16,
      paddingVertical: 9, gap: 5, minHeight: 58, opacity: disabled ? 0.4 : 1, backgroundColor: pressed ? colors.pressed : 'transparent' })}>
    <Feather name={icon} size={21} color={color ?? colors.ink} />
    <Text numberOfLines={2} style={[s.label, { color: color ?? colors.ink, textAlign: 'center' }]}>{label}</Text>
  </Pressable>;
}

export function BrandButton({ label, action, disabled, icon, testID }: Omit<ButtonProps, 'icon' | 'color'> & { icon?: Icon }) {
  const { s, colors } = useUI();
  const color = disabled ? colors.dim : colors.onAccent;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={action}
    style={({ pressed }) => [s.row, { backgroundColor: colors.field, justifyContent: 'center', borderRadius: 24,
      minHeight: 48, padding: 12, overflow: 'hidden', gap: 8, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
    {!disabled && <BrandGradient />}
    {icon && <Feather name={icon} size={20} color={color} />}
    <Text style={[s.body, { color, fontWeight: '700', flexShrink: 1, textAlign: 'center' }]}>{label}</Text>
  </Pressable>;
}

export function Panel({ title, close, children, visible = true, onDismiss, compact = false, canClose, headerAction, footer, scrollRef, onBodyContentSizeChange }: {
  title: string; close: () => void; children: ReactNode; visible?: boolean; onDismiss?: () => void;
  compact?: boolean; canClose?: () => boolean; headerAction?: ReactNode; footer?: ReactNode;
  scrollRef?: Ref<ComponentRef<typeof ScrollView>>; onBodyContentSizeChange?: () => void;
}) {
  const inset = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [host] = useState(() => Symbol());
  const [viewport, setViewport] = useState(0);
  const [content, setContent] = useState(0);
  const [height, setHeight] = useState(0);
  const [progress] = useState(() => new Animated.Value(0));
  const [nativeShown, shown] = useState(false);
  const closeRequested = useRef(false);
  const [closing, setClosing] = useState(false);
  const open = visible && !closing;
  const [{ phase, ticket }, transition] = useReducer(sheetStep, open, initialSheet);
  const handled = useRef(0);
  const { s, colors, lang, reducedMotion } = useUI();
  const bottom = Math.max(10, inset.bottom);
  const scroll = !compact || panelScrolls(viewport, content, PixelRatio.get());

  useLayoutEffect(() => { transition({ type: 'visibility', open }); }, [open, phase]);

  useLayoutEffect(() => {
    if (phase !== 'shown' && phase !== 'exiting') return;
    const opening = phase === 'shown';
    if (opening && !nativeShown) return;
    const value = opening ? 1 : 0;
    const complete = () => { if (!opening) transition({ type: 'exitFinished', ticket }); };
    if (reducedMotion) { progress.setValue(value); complete(); return; }
    const timer = Animated.timing(progress, {
      toValue: value, duration: opening ? 230 : 180,
      easing: opening ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic), useNativeDriver: true,
    });
    timer.start(({ finished }) => { if (finished) complete(); });
    return () => timer.stop();
  }, [phase, ticket, progress, nativeShown, reducedMotion]);

  const detached = useCallback(() => {
    if (phase !== 'detaching') return;
    shown(false);
    transition({ type: 'nativeDismissed', ticket });
  }, [phase, ticket]);

  useEffect(() => {
    if (Platform.OS === 'ios' || phase !== 'detaching') return;
    // Android dismisses the native Dialog when React removes its Modal host.
    // Let that commit reach the UI before presenting the next window.
    let next: number | undefined;
    const frame = requestAnimationFrame(() => { next = requestAnimationFrame(detached); });
    return () => { cancelAnimationFrame(frame); if (next !== undefined) cancelAnimationFrame(next); };
  }, [phase, detached]);

  useEffect(() => {
    if (phase !== 'hidden' || ticket <= handled.current) return;
    handled.current = ticket;
    if (open) return;
    if (closeRequested.current) close();
    else onDismiss?.();
  }, [phase, ticket, open, close, onDismiss]);

  const interactive = phase === 'shown' && open && nativeShown;
  const dismiss = () => {
    if (!interactive || closeRequested.current) return;
    const front = GlassAlert.current(host);
    if (front && !front.toast) { GlassAlert.choose(front); return; }
    if (canClose?.() === false) return;
    closeRequested.current = true;
    setClosing(true);
  };
  const frames = useMemo(() => {
    const ranges = sheetFrames(height || windowHeight, bottom);
    return {
      opacity: progress.interpolate({ inputRange: [0, 1], outputRange: ranges.veil.opacity }),
      translateY: progress.interpolate({ inputRange: [0, 1], outputRange: ranges.panel.translateY }),
    };
  }, [progress, height, windowHeight, bottom]);
  const obstruction = useSyncExternalStore(GlassAlert.subscribe, () => GlassAlert.current(host));
  const glass = nativeModalMaterial(panelAllowsNativeMaterial(nativeShown, obstruction), colors.glass === colors.card);
  if (phase === 'hidden') return null;
  return <Modal transparent visible={phase !== 'detaching'} animationType="none" onShow={() => shown(true)}
    onDismiss={detached} onRequestClose={dismiss}>
    <DialogHost id={host}>
      <View style={{ flex: 1 }} pointerEvents={interactive ? 'auto' : 'none'}
        accessibilityElementsHidden={!interactive} importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}>
        <Animated.View testID="panel-veil" pointerEvents="none" style={[StyleSheet.absoluteFill, {
          backgroundColor: colors.veil, opacity: frames.opacity,
        }]} />
        <KeyboardAvoidingView style={{ flex: 1, justifyContent: 'flex-end', paddingHorizontal: 9, paddingBottom: bottom }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <Pressable accessible={false} onPress={dismiss} style={StyleSheet.absoluteFill} />
          <Animated.View testID="panel-sheet" accessibilityViewIsModal onAccessibilityEscape={dismiss}
            onLayout={event => setHeight(event.nativeEvent.layout.height)}
            style={[s.glass, { alignSelf: 'center', width: '100%', maxWidth: 660, maxHeight: '90%',
              backgroundColor: glass ? 'transparent' : colors.glass,
              borderRadius: 28, paddingHorizontal: 18, paddingBottom: 10,
              transform: [{ translateY: frames.translateY }],
            }]}>
            <ModalMaterial native={glass} />
            <View style={[s.row, { marginVertical: compact ? 4 : 8 }]}>
              <Text numberOfLines={2} style={[s.h2, { flex: 1 }]}>{title}</Text>
              {headerAction}
              <Button testID="panel-close" action={dismiss} icon="x" label={strings[lang].close} />
            </View>
            <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" scrollEnabled={scroll} showsVerticalScrollIndicator={scroll}
              style={compact && { flexGrow: 0, flexShrink: 1 }} alwaysBounceVertical={compact ? false : undefined}
              onLayout={compact ? event => setViewport(event.nativeEvent.layout.height) : undefined}
              onContentSizeChange={compact || onBodyContentSizeChange ? (_, size) => {
                if (compact) setContent(size);
                onBodyContentSizeChange?.();
              } : undefined}
              contentContainerStyle={{ gap: compact ? 6 : 10, paddingBottom: compact ? 4 : 8 }}>
              {children}
            </ScrollView>
            {footer}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </DialogHost>
  </Modal>;
}

export type Request = { label: string; initial?: string; multiline?: boolean; submit: (text: string) => void };
export function Prompt({ request, close }: { request: Request; close: () => void }) {
  const { s, colors, lang } = useUI();
  const [value, set] = useState(request.initial ?? '');
  const submitted = useRef(false);
  const confirm = () => {
    if (!value.trim() || submitted.current) return;
    submitted.current = true;
    close();
    request.submit(value.trim());
  };
  return <Panel title={request.label} close={close}>
    <TextInput testID="prompt-input" accessibilityLabel={request.label} autoFocus selectTextOnFocus multiline={request.multiline} maxLength={request.multiline ? 2000 : 128}
      style={[s.input, { maxHeight: 160, minHeight: request.multiline ? 78 : 48, textAlignVertical: 'top' }]}
      selectionColor={colors.accent} placeholder={request.label} placeholderTextColor={colors.dim} value={value} onChangeText={set}
      returnKeyType={request.multiline ? 'default' : 'done'} onSubmitEditing={request.multiline ? undefined : confirm} />
    <BrandButton label={strings[lang].done} testID="prompt-done" disabled={!value.trim()} action={confirm} />
  </Panel>;
}
export function confirmRemoval(title: string, description: string, remove: () => void, lang: Language = 'zh') {
  const t = strings[lang];
  GlassAlert.alert(title, description, [{ text: t.cancel, style: 'cancel' }, { text: t.remove, style: 'destructive', onPress: remove }]);
}

function useMotionPreference() {
  const [reduced, set] = useState(true);
  useEffect(() => {
    let pending = true;
    const handler = AccessibilityInfo.addEventListener('reduceMotionChanged', v => { pending = false; set(v); });
    void AccessibilityInfo.isReduceMotionEnabled().then(v => { if (pending) set(v); }).catch(() => {});
    return () => { pending = false; handler.remove(); };
  }, []);
  return reduced;
}

function DialogHost({ id, children }: { id?: symbol; children: ReactNode }) {
  const { s, colors, lang } = useUI();
  const inset = useSafeAreaInsets();
  const title = useRef<React.ComponentRef<typeof Text>>(null);
  useEffect(() => { if (id) return GlassAlert.attach(id); }, [id]);
  const item = useSyncExternalStore(GlassAlert.subscribe, () => GlassAlert.current(id));
  const blocking = !!item && !item.toast;
  const glass = nativeModalMaterial(blocking, colors.glass === colors.card);
  useEffect(() => {
    if (!item) return;
    if (item.toast) {
      const timer = setTimeout(() => GlassAlert.choose(item), 3500);
      return () => clearTimeout(timer);
    }
    Keyboard.dismiss();
    const frame = requestAnimationFrame(() => {
      if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
    });
    const back = BackHandler.addEventListener('hardwareBackPress', () => { GlassAlert.choose(item); return true; });
    return () => { cancelAnimationFrame(frame); back.remove(); };
  }, [item]);
  const dismiss = () => { if (item) GlassAlert.choose(item); };
  return <View style={{ flex: 1 }}>
    <View style={{ flex: 1 }} accessibilityElementsHidden={blocking}
      importantForAccessibility={blocking ? 'no-hide-descendants' : 'auto'}>{children}</View>
    {item && (item.toast
      ? <View pointerEvents="none" style={[s.glass, { position: 'absolute', bottom: inset.bottom + 24,
          alignSelf: 'center', maxWidth: '90%', backgroundColor: colors.card, paddingVertical: 12, paddingHorizontal: 20 }]}>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.body}>{item.title}</Text>
        </View>
      : <View accessibilityViewIsModal onAccessibilityEscape={dismiss}
          style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.veil,
            paddingTop: inset.top + 10, paddingBottom: inset.bottom + 10, paddingLeft: inset.left + 16, paddingRight: inset.right + 16 }]}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={dismiss} />
          <View style={[s.glass, { width: '100%', maxWidth: 420, maxHeight: '100%', borderRadius: 28,
              backgroundColor: glass ? 'transparent' : colors.glass }]}>
            <ModalMaterial native={glass} />
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 10 }}>
              <Text ref={title} accessibilityRole="header" style={[s.h2, { textAlign: 'center' }]}>{item.title}</Text>
              {item.message ? <Text style={[s.body, { textAlign: 'center', marginBottom: 8 }]}>{item.message}</Text> : null}
              {(item.buttons.length ? item.buttons : [{ text: strings[lang].done }]).map((b, i) => {
                const label = b.text ?? strings[lang].done;
                const action = () => GlassAlert.choose(item, b);
                if (!b.style || b.style === 'default') return <BrandButton key={i} label={label} action={action} />;
                return <Pressable key={i} accessibilityRole="button" onPress={action}
                  style={({ pressed }) => ({ minHeight: 48, padding: 12, borderRadius: 24, alignItems: 'center',
                    justifyContent: 'center', backgroundColor: pressed ? colors.pressed : colors.field })}>
                  <Text style={[s.body, { fontWeight: '700', color: b.style === 'destructive' ? colors.red : colors.ink }]}>{label}</Text>
                </Pressable>;
              })}
            </ScrollView>
          </View>
        </View>)}
  </View>;
}
