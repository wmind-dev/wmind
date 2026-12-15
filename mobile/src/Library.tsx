import { type ComponentRef, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import Storage from 'expo-sqlite/kv-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { homeLayout, homePreviewSize, type LibraryView, mapHeading, mapRows, savedView, saveView, visibleMaps } from './libraryView';
import { Canvas, Picture, Group } from '@shopify/react-native-skia';
import { TEMPLATE_CATEGORIES, type BuiltinTemplate } from '@/features/templates/builtin';
import type { WmindDocument } from '@/editor/model/types';
import { categoryName, newMap, templateName, templates } from './documents';
import type { Entry, Library } from './library';
import type { SearchScope } from './librarySearch';
import { LibrarySearch, SearchScopeMenu, type LibrarySearchAnchor } from './LibrarySearch';
import { fitThumbnail, sceneFor } from './geometry';
import { record } from './render';
import { LibraryActions } from './LibraryActions';
import { LibraryGlassProvider } from './LibraryGlass';
import { LibraryHeader } from './LibraryHeader';
import { HOME_HEADER_SIZE } from './libraryMotion';
import Animated, { useAnimatedReaction, useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { restoreInlineSearch, showLibraryActions } from './libraryScroll';
import { MapMenu } from './MapMenu';
import { HomeViewPicker } from './HomeViewPicker';
import { BrandingLoader, BrandingMark } from './BrandingLoader';
import { Boundary } from './Boundary';
import { BrandButton, BrandGradient, Button, GlassAlert, Panel, Prompt, useResponsive, useUI, type Icon, type Request } from './ui';
import { MySharesButton } from './Cloud';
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

function MapPreview({ entry, visible, width, height, cache, preview, icon, full = false }: {
  entry: Entry; visible: boolean; width: number; height: number; cache: ThumbnailCache;
  preview: Props['preview']; icon?: ReactNode; full?: boolean;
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
  return <View nativeID="wmind-glass-card-preview" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.preview, !icon && !full && { width, flexShrink: 0 }, { height, backgroundColor: image ? image.background : colors.field,
      justifyContent: 'center', alignItems: 'center' }]}>
    {image ? <PreviewImage image={image} width={width} height={height} padding={full ? 12 : icon ? 8 : 4} /> : placeholder}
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
  active?: boolean;
  update: ReactNode;
  account?: ReactNode;
  sync?: (entry: Entry) => ReactNode;
  list: Entry[];
  preview: (entry: Entry) => WmindDocument | null;
  searchContent: Library['searchContent'];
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

export function LibraryScreen({ active = true, list, update, create, open, load, remove, rename, shareCopy, account, sync, preview, searchContent }: Props) {
  const { lang, s, colors } = useUI();
  const { width, fontScale, compact, widthLimit } = useResponsive();
  const safe = useSafeAreaInsets();
  const [view, setView] = useState(() => savedView(Storage));
  const grid = view === 'grid';
  const large = view === 'large';
  const cards = grid || large;
  const contentWidth = Math.min(widthLimit, width - safe.left - safe.right);
  const { inset, columns, stack, narrow } = homeLayout(view, contentWidth, fontScale);
  const { width: previewWidth, height: previewHeight } = homePreviewSize(view, contentWidth, inset, columns);
  const cache = useMemo(() => new Map<string, Thumbnail | null>(), []);
  const [inView, setInView] = useState(() => new Set<string>());
  const viewability = useRef({ itemVisiblePercentThreshold: 10, minimumViewTime: 100 }).current;
  const onViewable = useRef(({ viewableItems }: { viewableItems: { item: Entry[] }[] }) =>
    setInView(new Set(viewableItems.map(({ item }) => item[0].key)))).current;
  const t = strings[lang];
  const [query, search] = useState('');
  const [scope, setScope] = useState<SearchScope>('name');
  const [inlineSearchFocused, setInlineSearchFocused] = useState(false);
  const [quickSearchTicket, setQuickSearchTicket] = useState<number>();
  const quickSearchSequence = useRef(0);
  const quickSearch = quickSearchTicket !== undefined;
  const [scopeMenu, setScopeMenu] = useState<LibrarySearchAnchor>();
  const searchRoot = useRef<ComponentRef<typeof View>>(null);
  const scopeInline = useRef<ComponentRef<typeof View>>(null);
  const scopeQuick = useRef<ComponentRef<typeof View>>(null);
  const quickInput = useRef<ComponentRef<typeof TextInput>>(null);
  const quickSearchState = useSharedValue(false);
  const searchDrag = useSharedValue(false);
  const closeScopes = useCallback(() => setScopeMenu(undefined), []);
  const closeQuickSearch = useCallback(() => {
    quickSearchState.value = false;
    searchDrag.value = false;
    quickInput.current?.blur();
    setInlineSearchFocused(false);
    Keyboard.dismiss();
    closeScopes();
    setQuickSearchTicket(undefined);
  }, [closeScopes, quickSearchState, searchDrag]);
  function openQuickSearch() {
    closeScopes();
    quickSearchState.value = true;
    setQuickSearchTicket(++quickSearchSequence.current);
  }
  function openScopes(compact: boolean) {
    const host = searchRoot.current;
    const anchor = (compact ? scopeQuick : scopeInline).current;
    if (!host || !anchor) return;
    anchor.measureLayout(host, (x, y, _w, h) => {
      if (active) setScopeMenu({ x: Math.max(8, Math.min(x, width - 162)), y: y + h });
    });
  }
  useEffect(() => {
    if (!active) {
      setInlineSearchFocused(false);
      if (quickSearch) closeQuickSearch(); else closeScopes();
    }
  }, [active, closeQuickSearch, closeScopes, quickSearch]);
  useEffect(closeScopes, [width, closeScopes]);
  useEffect(() => {
    if (!active || (!quickSearch && !scopeMenu)) return;
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (scopeMenu) closeScopes(); else closeQuickSearch();
      return true;
    });
    return () => handler.remove();
  }, [active, quickSearch, scopeMenu, closeScopes, closeQuickSearch]);
  const [floating, setFloating] = useState(false);
  const offset = useSharedValue(0);
  const toolbar = useSharedValue(0);
  const actionsVisible = useSharedValue(false);
  const [headerHeight, setHeaderHeight] = useState(0);
  const onScroll = useAnimatedScrollHandler({
    onScroll: event => { offset.value = event.contentOffset.y; },
    onBeginDrag: () => { searchDrag.value = quickSearchState.value; },
    onEndDrag: event => {
      if (restoreInlineSearch(searchDrag.value, event.contentOffset.y, toolbar.value)) {
        searchDrag.value = false;
        scheduleOnRN(closeQuickSearch);
      }
    },
    onMomentumEnd: event => {
      if (restoreInlineSearch(searchDrag.value, event.contentOffset.y, toolbar.value)) scheduleOnRN(closeQuickSearch);
      searchDrag.value = false;
    },
  });
  useAnimatedReaction(() => ({ y: offset.value, height: toolbar.value }), ({ y, height }) => {
    const next = showLibraryActions(actionsVisible.value, y, height);
    if (next !== actionsVisible.value) {
      actionsVisible.value = next;
      scheduleOnRN(setFloating, next);
    }
  });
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
  const names = useMemo(() => visibleMaps(list, query), [list, query]);
  const contentQuery = scope === 'content' ? query.trim() : '';
  const [matches, setMatches] = useState<{ list: Entry[]; query: string; rows: Entry[] }>();
  useEffect(() => {
    if (!active || !contentQuery) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchContent(list, contentQuery, controller.signal).then(rows => {
        if (rows && !controller.signal.aborted) setMatches({ list, query: contentQuery, rows });
      });
    }, 130);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, contentQuery, list, searchContent]);
  const matchingContent = matches?.list === list && matches.query === contentQuery ? matches.rows : undefined;
  const pending = Boolean(contentQuery && !matchingContent);
  const visible = contentQuery ? matchingContent ?? [] : names;
  const searchProps = {
    query, scope, onChange: search, scopesOpen: Boolean(scopeMenu),
  };
  const rows = useMemo(() => mapRows(visible, columns), [visible, columns]);
  function switchView(next: LibraryView) {
    if (next === view) return;
    setInlineSearchFocused(false);
    Keyboard.dismiss();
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
    return <View key={item.key} nativeID="wmind-glass-card" style={[cards ? styles.card : [s.row, styles.file], { backgroundColor: colors.card }]}>
      <Pressable testID={'home-open-' + index} accessibilityRole="button" accessibilityHint={t.hold}
        onPress={() => { if (!holding.current) open(item.key); }}
        onLongPress={() => showMenu(item)} delayLongPress={450}
        onPointerDown={({ nativeEvent: e }) => {
          if (e.pointerType === 'mouse' && e.button === 2) showMenu(item);
        }}
        accessibilityLabel={item.title + ' · ' + detail + ' · ' + date}
        style={({ pressed }) => [cards ? { flexGrow: 1 } : [s.row, { flex: 1 }], { gap: 10, minHeight: 44, opacity: pressed ? 0.65 : 1 }]}>
        {cards ? <MapPreview entry={item} visible={inVisibleRow} width={previewWidth} height={previewHeight}
          cache={cache} preview={preview} icon={grid ? tile : undefined} full={large} /> : <MapPreview entry={item} visible={inVisibleRow}
          width={narrow ? 46 : 58} height={38} cache={cache} preview={preview} />}
        <View nativeID="wmind-glass-card-copy" style={[!cards && { flex: 1 }, { gap: 3 }]}>
          <Text numberOfLines={cards ? 2 : 1} style={s.body}>{item.title}</Text>
          <Text style={s.small}>{detail}{!cards && ' · ' + date}</Text>
          {cards && <Text style={s.small}>{date}</Text>}
        </View>
      </Pressable>
      <View style={[s.row, cards && { justifyContent: 'space-between' }]}>
        {sync?.(item)}
        <Button testID={'home-more-' + index} label={t.more + ' · ' + item.title}
          icon="more-horizontal" color={colors.dim} action={() => showMenu(item)} />
      </View>
    </View>;
  }
  return <LibraryGlassProvider><View ref={searchRoot} collapsable={false} style={s.page}>
    <View style={{ flex: 1, alignSelf: 'center', maxWidth: widthLimit, width: '100%' }}>
      <View nativeID="wmind-library-native-scene" collapsable={false} style={{ flex: 1 }}>
      <Animated.FlatList data={rows} keyExtractor={row => row[0].key}
        contentContainerStyle={{ paddingTop: headerHeight || (safe.top + 57), paddingHorizontal: inset, paddingBottom: 90, gap: 10 }}
        contentInsetAdjustmentBehavior="never" keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag" scrollEventThrottle={16} onScroll={onScroll}
        onViewableItemsChanged={onViewable} viewabilityConfig={viewability}
        ListHeaderComponent={<>
          <View onLayout={({ nativeEvent }) => { toolbar.value = nativeEvent.layout.height; }}
            style={[!stack && s.row, { gap: 8, paddingVertical: 4 }]}>
            <View style={[{ height: HOME_HEADER_SIZE }, !stack && { flex: 1, minWidth: 0 },
              quickSearch && { opacity: 0 }]}>
              <LibrarySearch {...searchProps} enabled={!quickSearch && (!floating || inlineSearchFocused)}
                onFocus={() => setInlineSearchFocused(true)} onBlur={() => setInlineSearchFocused(false)}
                scopeRef={scopeInline} showScopes={() => openScopes(false)} />
            </View>
            <View style={[s.row, { gap: 8 }]}>
              <Action testID="home-import" label={t.importFile} icon="upload" action={load} grow={stack} narrow={narrow} />
              <Action testID="home-new" label={t.newMap} icon="plus" primary action={beginNew} grow={stack} narrow={narrow} />
              <HomeViewPicker view={view} choose={switchView} />
            </View>
          </View>
          <Text testID="home-count" accessibilityRole="header"
            accessibilityLiveRegion="polite" accessibilityState={{ busy: pending }} style={[s.h2, { paddingTop: 10 }]}>{pending ? t.searchingMaps : mapHeading(lang, query, visible.length)}</Text>
        </>}
        ListEmptyComponent={pending ? undefined : <View style={[s.card, { gap: 6 }]}>
          <Text style={s.body}>{query.trim() ? t.noMatch : t.empty}</Text>
          <Text style={s.small}>{query.trim() ? t.otherSearch : t.emptyDetail}</Text>
        </View>}
        renderItem={({ item: row, index }) => <View style={{ flexDirection: 'row', gap: 10 }}>
          {row.map((item, offset) => renderMap(item, index * columns + offset, inView.has(row[0].key)))}
          {Array.from({ length: columns - row.length }, (_, i) => <View key={i} style={styles.card} />)}
        </View>} />
      </View>
      {active && floating && !inlineSearchFocused && !quickSearch && !scopeMenu && !picker && !menu && !request &&
        <LibraryActions scroll={offset} inset={inset + 4} top={headerHeight + 14} bottom={14} load={load} create={beginNew} />}
    </View>
    <LibraryHeader active={active} offset={offset} safeTop={safe.top} inset={inset} compact={compact} widthLimit={widthLimit}
      contentWidth={contentWidth} onSize={setHeaderHeight} searchButton={floating && !inlineSearchFocused}
      searchTicket={active ? quickSearchTicket : undefined} openSearch={openQuickSearch}
      expandedSearch={ready => <LibrarySearch {...searchProps} compact autoFocus={ready}
        enabled={ready} inputRef={quickInput} scopeRef={scopeQuick} showScopes={() => openScopes(true)} close={closeQuickSearch} />}>
      {update}
      <MySharesButton openMap={open} />
      {account}
    </LibraryHeader>
    {scopeMenu && <SearchScopeMenu anchor={scopeMenu} scope={scope} close={closeScopes}
      choose={value => { setScope(value); closeScopes(); }} />}
    {picker === 'new' && <NewMapPicker close={() => showPicker(null)} select={start} generate={() => showPicker('ai')} />}
    {picker === 'ai' && <AIGeneratePanel close={() => showPicker(null)} create={create} />}
    {menu && <MapMenu item={menu} close={dismissMenu} open={open} remove={remove} shareCopy={shareCopy}
      rename={entry => ask({ label: t.rename, initial: entry.title, submit: title => rename(entry, title) })} />}
    {request && <Prompt request={request} close={() => ask(null)} />}
  </View></LibraryGlassProvider>;
}
