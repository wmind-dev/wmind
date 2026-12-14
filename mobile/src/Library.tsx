import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Image, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import Storage from 'expo-sqlite/kv-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { homeLayout, mapHeading, mapRows, savedView, saveView, visibleMaps } from './libraryView';
import { Canvas, Picture, Group } from '@shopify/react-native-skia';
import { TEMPLATE_CATEGORIES, type BuiltinTemplate } from '@/features/templates/builtin';
import type { WmindDocument } from '@/editor/model/types';
import { categoryName, newMap, templateName, templates } from './documents';
import type { Entry } from './library';
import { fitThumbnail, sceneFor } from './geometry';
import { record } from './render';
import { LibraryActions } from './LibraryActions';
import { showLibraryActions } from './libraryScroll';
import { MapMenu } from './MapMenu';
import { BrandingLoader, BrandingMark } from './BrandingLoader';
import { Boundary } from './Boundary';
import { BrandButton, BrandGradient, Button, GlassAlert, Panel, Prompt, useResponsive, useUI, type Icon, type Request } from './ui';
import { languageOptions } from './appearance';
import { strings } from './strings';
import { AIGeneratePanel } from './ai/AIGeneratePanel';

function thumbnail(doc: WmindDocument, skipImages = false) {
  const scene = sceneFor(doc.sheets[0], doc.theme);
  return { bounds: scene.bounds, picture: record(scene, skipImages ? { pixels: 0, missing: 0 } : undefined),
    background: scene.background };
}
type Thumbnail = ReturnType<typeof thumbnail>;
type ThumbnailCache = Map<string, Thumbnail | null>;

function PreviewImage({ image, width, height, padding }: { image: Thumbnail; width: number; height: number; padding: number }) {
  const view = fitThumbnail(image.bounds, { width, height }, padding);
  return <Canvas style={{ width, height, backgroundColor: image.background }} pointerEvents="none">
    <Group transform={[{ translateX: view.x }, { translateY: view.y }, { scale: view.zoom }]}>
      <Picture picture={image.picture} />
    </Group>
  </Canvas>;
}
function TemplatePreview({ template }: { template: BuiltinTemplate }) {
  const { lang } = useUI();
  const image = useMemo(() => thumbnail(newMap('', template, lang)), [template, lang]);
  return <View style={styles.preview}><PreviewImage image={image} width={126} height={76} padding={0} /></View>;
}

function MapPreview({ entry, visible, width, height, cache, preview, icon }: {
  entry: Entry; visible: boolean; width: number; height: number; cache: ThumbnailCache;
  preview: Props['preview']; icon?: ReactNode;
}) {
  const { colors } = useUI();
  const key = entry.key + ':' + entry.rev;
  const [loaded, setLoaded] = useState<{ key: string; image: Thumbnail | null }>();
  useEffect(() => {
    if (!visible || loaded?.key === key) return;
    if (cache.has(key)) {
      const image = cache.get(key)!;
      cache.delete(key);
      cache.set(key, image);
      setLoaded({ key, image });
      return;
    }
    const idle = requestIdleCallback(() => {
      let image: Thumbnail | null = null;
      try {
        const doc = preview(entry);
        if (doc) image = thumbnail(doc, true);
      } catch { /* Keep the placeholder for an invalid or unsupported document. */ }
      cache.set(key, image);
      if (cache.size > 24) cache.delete(cache.keys().next().value!);
      setLoaded({ key, image });
    });
    return () => cancelIdleCallback(idle);
  }, [visible, key, loaded, cache, preview, entry]);
  const settled = loaded?.key === key;
  const image = settled && loaded.image;
  const placeholder = icon ?? (visible && !settled
    ? <BrandingLoader size="inline" decorative />
    : <BrandingMark size="inline" />);
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.preview, !icon && { width, flexShrink: 0 }, { height, backgroundColor: colors.field, justifyContent: 'center', alignItems: 'center' }]}>
    {image ? <PreviewImage image={image} width={width} height={height} padding={icon ? 8 : 4} /> : placeholder}
  </View>;
}

function NewMapPicker({ close, select, generate }: {
  close: () => void; select: (template?: BuiltinTemplate) => void; generate: () => void;
}) {
  const { lang, s, colors } = useUI();
  const t = strings[lang];
  const [category, choose] = useState<(typeof TEMPLATE_CATEGORIES)[number]>('basic');
  const [visible, show] = useState(true);
  const queued = useRef<(() => void) | null>(null);
  function finish() {
    const action = queued.current;
    if (!action) return;
    queued.current = null;
    close();
    action();
  }
  function next(action: () => void) {
    if (queued.current) return;
    queued.current = action;
    show(false);
  }
  return <Panel title={t.newMap} close={close} canClose={() => !queued.current} visible={visible} onDismiss={finish}>
    <BrandButton testID="new-blank" label={t.blankMap} icon="plus" action={() => next(() => select())} />
    <Action testID="new-ai" label={t.generateMap} icon="zap" action={() => next(generate)} grow={false} narrow={false} />
    <Text accessibilityRole="header" style={s.h2}>{t.templates}</Text>
    <ScrollView showsHorizontalScrollIndicator={false} horizontal contentContainerStyle={{ gap: 8 }}>
      {TEMPLATE_CATEGORIES.map(item => <Pressable key={item} testID={'new-category-' + item}
        accessibilityRole="button" accessibilityState={{ selected: item === category }} onPress={() => choose(item)}
        style={{ backgroundColor: item === category ? colors.brand : colors.field, minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 24 }}>
        <Text style={[s.small, { fontWeight: '600', color: item === category ? colors.onAccent : colors.dim }]}>{categoryName(item, lang)}</Text>
      </Pressable>)}
    </ScrollView>
    <FlatList key={category} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}
      initialNumToRender={5} data={templates.filter(item => item.category === category)} keyExtractor={item => item.uid}
      renderItem={({ item }) => <Pressable testID={'new-template-' + item.uid} accessibilityRole="button"
        accessibilityLabel={templateName(item, lang)}
        style={({ pressed }) => [styles.template, { backgroundColor: pressed ? colors.pressed : colors.card }]} onPress={() => next(() => select(item))}>
        <Boundary area="preview"><TemplatePreview template={item} /></Boundary>
        <Text numberOfLines={2} style={[s.small, { color: colors.ink, fontWeight: '600', textAlign: 'center' }]}>{templateName(item, lang)}</Text>
      </Pressable>} />
  </Panel>;
}

const styles = StyleSheet.create({
  action: { gap: 6, paddingHorizontal: 14, borderRadius: 22, minHeight: 44, overflow: 'hidden', justifyContent: 'center' },
  preview: { borderRadius: 11, overflow: 'hidden' },
  template: { padding: 10, borderRadius: 19, alignItems: 'center', gap: 8, width: 146 },
  file: { flex: 1, borderRadius: 18, paddingVertical: 8, paddingLeft: 14, paddingRight: 4 },
  card: { flex: 1, borderRadius: 18, padding: 10, paddingBottom: 3, justifyContent: 'space-between' },
  tile: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
});

type Props = {
  update: ReactNode;
  account?: ReactNode;
  sync?: (entry: Entry) => ReactNode;
  list: Entry[];
  preview: (entry: Entry) => WmindDocument | null;
  create: (doc: WmindDocument) => boolean;
  open: (key: string) => void;
  load: () => void;
  remove: (entry: Entry) => void;
  rename: (entry: Entry, title: string) => void;
  shareCopy: (entry: Entry) => void;
};

function Action({ label, icon, action, primary, testID, grow, narrow }: {
  label: string; icon: Icon; action: () => void; primary?: boolean; testID: string; grow: boolean; narrow: boolean;
}) {
  const { s, colors } = useUI();
  const color = primary ? colors.onAccent : colors.ink;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={action}
    style={({ pressed }) => [s.row, styles.action, grow && { flex: 1 }, narrow && { paddingHorizontal: 5 },
      { backgroundColor: primary ? colors.brand : colors.card, opacity: pressed ? 0.78 : 1 }]}>
    {primary && <BrandGradient />}
    {!narrow && <Feather name={icon} size={18} color={primary ? color : colors.accent} />}
    <Text style={[s.body, { color, fontWeight: '600', flexShrink: 1, textAlign: 'center' }]}>{label}</Text>
  </Pressable>;
}

function LanguagePicker() {
  const { lang, mode, setMode, colors, s } = useUI();
  const [open, show] = useState(false);
  const t = strings[lang];
  return <>
    <Button testID="language-settings" label={t.language} icon="globe" action={() => show(true)} />
    {open && <Panel title={t.language} close={() => show(false)}>
      {languageOptions.map(option => <Pressable key={option} testID={'language-' + option} accessibilityRole="radio"
        accessibilityState={{ checked: mode === option }} accessibilityLabel={t[option]}
        style={({ pressed }) => [s.row, { minHeight: 52, paddingHorizontal: 16, borderRadius: 18,
          backgroundColor: pressed ? colors.pressed : mode === option ? colors.tint : colors.field }]}
        onPress={() => { show(false); setMode(option); }}>
        <Text style={[s.body, { flex: 1, color: mode === option ? colors.accent : colors.ink }]}>{t[option]}</Text>
        {mode === option && <Feather name="check" color={colors.accent} size={20} />}
      </Pressable>)}
    </Panel>}
  </>;
}

export function LibraryScreen({ list, update, create, open, load, remove, rename, shareCopy, account, sync, preview }: Props) {
  const { lang, s, colors } = useUI();
  const { width, fontScale, compact, widthLimit } = useResponsive();
  const safe = useSafeAreaInsets();
  const [view, setView] = useState(() => savedView(Storage));
  const grid = view === 'grid';
  const contentWidth = Math.min(widthLimit, width - safe.left - safe.right);
  const { inset, columns, stack, narrow } = homeLayout(view, contentWidth, fontScale);
  const previewWidth = Math.max(1, (contentWidth - 2 * inset - (columns - 1) * 10) / columns - 20);
  const previewHeight = Math.round(Math.max(84, Math.min(154, previewWidth * 0.61)));
  const cache = useMemo(() => new Map<string, Thumbnail | null>(), []);
  const [inView, setInView] = useState(() => new Set<string>());
  const viewability = useRef({ itemVisiblePercentThreshold: 10, minimumViewTime: 100 }).current;
  const onViewable = useRef(({ viewableItems }: { viewableItems: { item: Entry[] }[] }) =>
    setInView(new Set(viewableItems.map(({ item }) => item[0].key)))).current;
  const t = strings[lang];
  const [query, search] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [floating, setFloating] = useState(false);
  const actionVisibility = useRef({ offset: 0, height: 0, visible: false });
  function updateActions(offset: number, height = actionVisibility.current.height) {
    const visible = showLibraryActions(actionVisibility.current.visible, offset, height);
    if (visible !== actionVisibility.current.visible) setFloating(visible);
    Object.assign(actionVisibility.current, { offset, height, visible });
  }
  const [menu, setMenu] = useState<Entry>();
  const holding = useRef(false);
  function showMenu(item: Entry) {
    if (holding.current) return;
    holding.current = true;
    Keyboard.dismiss();
    setMenu(item);
  }
  function dismissMenu() {
    holding.current = false;
    setMenu(undefined);
  }
  const [picker, showPicker] = useState<'new' | 'ai' | null>(null);
  const [request, ask] = useState<Request | null>(null);
  const beginNew = () => { Keyboard.dismiss(); showPicker('new'); };
  const start = (def?: BuiltinTemplate) => ask({ label: t.mapName, initial: def ? templateName(def, lang) : t.untitled,
    submit: title => create(newMap(title, def, lang)) });
  const visible = useMemo(() => visibleMaps(list, query), [list, query]);
  const rows = useMemo(() => mapRows(visible, columns), [visible, columns]);
  function switchView() {
    const next = grid ? 'list' : 'grid';
    setView(next);
    if (!saveView(Storage, next)) GlassAlert.toast(t.temporaryView);
  }
  function renderMap(item: Entry, index: number, inVisibleRow: boolean) {
    const detail = lang === 'zh' ? item.nodes + ' 主题 · ' + item.sheets + ' 画布'
      : item.nodes + (item.nodes === 1 ? ' topic' : ' topics') + ' · ' + item.sheets + (item.sheets === 1 ? ' canvas' : ' canvases');
    const date = new Date(item.updated).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US');
    const tile = <View style={[styles.tile, { backgroundColor: colors.tint }]}>
      <Feather name={item.sheets > 1 ? 'layers' : 'file-text'} size={22} color={colors.accent} />
    </View>;
    return <View key={item.key} style={[grid ? styles.card : [s.row, styles.file], { backgroundColor: colors.card }]}>
      <Pressable testID={'home-open-' + index} accessibilityRole="button" accessibilityHint={t.hold}
        onPress={() => { if (!holding.current) open(item.key); }}
        onLongPress={() => showMenu(item)} delayLongPress={450}
        onPointerDown={({ nativeEvent: e }) => {
          if (e.pointerType === 'mouse' && e.button === 2) showMenu(item);
        }}
        accessibilityLabel={item.title + ' · ' + detail + ' · ' + date}
        style={({ pressed }) => [grid ? { flexGrow: 1 } : [s.row, { flex: 1 }], { gap: 10, minHeight: 44, opacity: pressed ? 0.65 : 1 }]}>
        {grid ? <MapPreview entry={item} visible={inVisibleRow} width={previewWidth} height={previewHeight}
          cache={cache} preview={preview} icon={tile} /> : <MapPreview entry={item} visible={inVisibleRow}
          width={narrow ? 46 : 58} height={38} cache={cache} preview={preview} />}
        <View style={[!grid && { flex: 1 }, { gap: 3 }]}>
          <Text numberOfLines={grid ? 2 : 1} style={s.body}>{item.title}</Text>
          <Text style={s.small}>{detail}{!grid && ' · ' + date}</Text>
          {grid && <Text style={s.small}>{date}</Text>}
        </View>
      </Pressable>
      <View style={[s.row, grid && { justifyContent: 'space-between' }]}>
        {sync?.(item)}
        <Button testID={'home-more-' + index} label={t.more + ' · ' + item.title}
          icon="more-horizontal" color={colors.dim} action={() => showMenu(item)} />
      </View>
    </View>;
  }
  return <View style={s.page}>
    <View style={[s.section, { alignSelf: 'center', maxWidth: widthLimit, width: '100%',
      paddingHorizontal: inset, paddingVertical: 6, gap: 8 }]}>
      <View style={[s.row, { flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 }]}>
        <View style={[s.row, { gap: 8 }]}>
          <Image accessible={false} source={require('../assets/icon.png')} style={{ width: 32, height: 32, borderRadius: 10 }} />
          <Text accessibilityRole="header" style={[s.h1, { fontSize: compact ? 22 : 25, lineHeight: 32 }]}>Wmind</Text>
        </View>
        <View style={[s.row, s.glass, { marginLeft: 'auto' }]}>
          {update}
          <LanguagePicker />
          {account}
        </View>
      </View>
    </View>
    <View style={{ flex: 1, alignSelf: 'center', maxWidth: widthLimit, width: '100%' }}>
      <FlatList data={rows} keyExtractor={row => row[0].key}
        contentContainerStyle={{ paddingHorizontal: inset, paddingBottom: 90, gap: 10 }} keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag" scrollEventThrottle={16}
        onScroll={({ nativeEvent }) => updateActions(nativeEvent.contentOffset.y)}
        onViewableItemsChanged={onViewable} viewabilityConfig={viewability}
        ListHeaderComponent={<>
          <View onLayout={({ nativeEvent }) => updateActions(actionVisibility.current.offset, nativeEvent.layout.height)}
            style={[!stack && s.row, { gap: 8, paddingVertical: 4 }]}>
            <View style={[s.row, !stack && { flex: 1 }, { gap: 8, paddingLeft: 14, paddingRight: 4, borderRadius: 22, backgroundColor: colors.field }]}>
              <Feather name="search" size={18} color={colors.dim} />
              <TextInput testID="home-search" accessibilityLabel={t.search} style={[s.body, { flex: 1, minHeight: 44 }]} value={query}
                placeholder={t.search} selectionColor={colors.accent} placeholderTextColor={colors.dim} onChangeText={search}
                onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)}
                autoCapitalize="none" returnKeyType="search" />
              {!!query && <Button label={t.clearSearch} icon="x" action={() => search('')} />}
            </View>
            <View style={[s.row, { gap: 8 }]}>
              <Action testID="home-import" label={t.importFile} icon="upload" action={load} grow={stack} narrow={narrow} />
              <Action testID="home-new" label={t.newMap} icon="plus" primary action={beginNew} grow={stack} narrow={narrow} />
              <Button testID="home-view" label={grid ? t.toList : t.toGrid} icon={grid ? 'list' : 'grid'} action={switchView} />
            </View>
          </View>
          <Text testID="home-count" accessibilityRole="header"
            style={[s.h2, { paddingTop: 10 }]}>{mapHeading(lang, query, visible.length)}</Text>
        </>}
        ListEmptyComponent={<View style={[s.card, { gap: 6 }]}>
          <Text style={s.body}>{query.trim() ? t.noMatch : t.empty}</Text>
          <Text style={s.small}>{query.trim() ? t.otherSearch : t.emptyDetail}</Text>
        </View>}
        renderItem={({ item: row, index }) => <View style={{ flexDirection: 'row', gap: 10 }}>
          {row.map((item, offset) => renderMap(item, index * columns + offset, inView.has(row[0].key)))}
          {Array.from({ length: columns - row.length }, (_, i) => <View key={i} style={styles.card} />)}
        </View>} />
      {floating && !searchFocused && !picker && !menu && !request &&
        <LibraryActions inset={inset + 4} bottom={14} load={load} create={beginNew} />}
    </View>
    {picker === 'new' && <NewMapPicker close={() => showPicker(null)} select={start} generate={() => showPicker('ai')} />}
    {picker === 'ai' && <AIGeneratePanel close={() => showPicker(null)} create={create} />}
    {menu && <MapMenu item={menu} close={dismissMenu} open={open} remove={remove} shareCopy={shareCopy}
      rename={entry => ask({ label: t.rename, initial: entry.title, submit: title => rename(entry, title) })} />}
    {request && <Prompt request={request} close={() => ask(null)} />}
  </View>;
}
