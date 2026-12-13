import { type ReactNode, useMemo, useRef, useState } from 'react';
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
import { fit, sceneFor } from './geometry';
import { record } from './render';
import { MapMenu } from './MapMenu';
import { Boundary } from './Boundary';
import { BrandGradient, Button, GlassAlert, Panel, Prompt, useResponsive, useUI, type Icon, type Request } from './ui';
import { languageOptions } from './appearance';
import { strings } from './strings';

function Preview({ template }: { template: BuiltinTemplate }) {
  const { lang } = useUI();
  const { picture, view, background } = useMemo(() => {
    const doc = newMap('', template, lang);
    const scene = sceneFor(doc.sheets[0], doc.theme);
    return { picture: record(scene), background: scene.background, view: fit(scene.bounds, { width: 162, height: 112 }) };
  }, [template, lang]);
  return <View style={{ borderRadius: 11, overflow: 'hidden' }}>
    <Canvas style={{ width: 126, height: 76, backgroundColor: background }} pointerEvents="none">
      <Group transform={[{ translateX: view.x - 18 }, { translateY: view.y - 18 }, { scale: view.zoom }]}>
        <Picture picture={picture} />
      </Group>
    </Canvas>
  </View>;
}

const styles = StyleSheet.create({
  action: { gap: 6, paddingHorizontal: 14, borderRadius: 22, minHeight: 44, overflow: 'hidden', justifyContent: 'center' },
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
  create: (doc: WmindDocument) => void;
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

export function LibraryScreen({ list, update, create, open, load, remove, rename, shareCopy, account, sync }: Props) {
  const { lang, s, colors } = useUI();
  const { width, fontScale, compact, widthLimit } = useResponsive();
  const safe = useSafeAreaInsets();
  const [view, setView] = useState(() => savedView(Storage));
  const grid = view === 'grid';
  const { inset, columns, stack, narrow } = homeLayout(view, Math.min(widthLimit, width - safe.left - safe.right), fontScale);
  const t = strings[lang];
  const [query, search] = useState('');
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
  const [category, choose] = useState<string>('basic');
  const [request, ask] = useState<Request | null>(null);
  const start = (def?: BuiltinTemplate) => ask({ label: t.mapName, initial: def ? templateName(def, lang) : t.untitled,
    submit: title => create(newMap(title, def, lang)) });
  const visible = useMemo(() => visibleMaps(list, query), [list, query]);
  const rows = useMemo(() => mapRows(visible, columns), [visible, columns]);
  function switchView() {
    const next = grid ? 'list' : 'grid';
    setView(next);
    if (!saveView(Storage, next)) GlassAlert.toast(t.temporaryView);
  }
  const templatesForCategory = templates.filter(item => item.category === category);
  const card = (item: BuiltinTemplate) =>
    <Pressable key={item.uid} accessibilityRole="button" accessibilityLabel={templateName(item, lang)}
      style={({ pressed }) => [styles.template, { backgroundColor: pressed ? colors.pressed : colors.card }]} onPress={() => start(item)}>
      <Boundary area="preview"><Preview template={item} /></Boundary>
      <Text numberOfLines={2} style={[s.small, { color: colors.ink, fontWeight: '600', textAlign: 'center' }]}>{templateName(item, lang)}</Text>
    </Pressable>;
  function renderMap(item: Entry, index: number) {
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
        {(grid || !compact) && tile}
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
      <View style={[!stack && s.row, { gap: 8 }]}>
        <View style={[s.row, !stack && { flex: 1 }, { gap: 8, paddingLeft: 14, paddingRight: 4, borderRadius: 22, backgroundColor: colors.field }]}>
          <Feather name="search" size={18} color={colors.dim} />
          <TextInput testID="home-search" accessibilityLabel={t.search} style={[s.body, { flex: 1, minHeight: 44 }]} value={query}
            placeholder={t.search} selectionColor={colors.accent} placeholderTextColor={colors.dim} onChangeText={search}
            autoCapitalize="none" returnKeyType="search" />
          {!!query && <Button label={t.clearSearch} icon="x" action={() => search('')} />}
        </View>
        <View style={[s.row, { gap: 8 }]}>
          <Action testID="home-import" label={t.importFile} icon="upload" action={load} grow={stack} narrow={narrow} />
          <Action testID="home-new" label={t.newMap} icon="plus" primary action={() => start()} grow={stack} narrow={narrow} />
          <Button testID="home-view" label={grid ? t.toList : t.toGrid} icon={grid ? 'list' : 'grid'} action={switchView} />
        </View>
      </View>
    </View>
    <FlatList style={{ alignSelf: 'center', maxWidth: widthLimit, width: '100%' }} data={rows} keyExtractor={row => row[0].key}
      contentContainerStyle={{ paddingHorizontal: inset, paddingBottom: 30, gap: 10 }} keyboardShouldPersistTaps="handled"
      ListHeaderComponent={<View style={{ gap: 10, paddingTop: 6 }}>
        {!query.trim() && <>
          <Text accessibilityRole="header" style={s.h2}>{t.templates}</Text>
          <ScrollView showsHorizontalScrollIndicator={false} horizontal contentContainerStyle={{ gap: 8 }}>
            {TEMPLATE_CATEGORIES.map(item => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: item === category }} onPress={() => choose(item)}
              style={{ backgroundColor: item === category ? colors.brand : colors.field, minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 24 }}>
              <Text style={[s.small, { fontWeight: '600', color: item === category ? colors.onAccent : colors.dim }]}>{categoryName(item, lang)}</Text>
            </Pressable>)}
          </ScrollView>
          <FlatList key={category} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}
            initialNumToRender={8} data={templatesForCategory} keyExtractor={item => item.uid} renderItem={({ item }) => card(item)} />
        </>}
        <Text testID="home-count" accessibilityRole="header" style={[s.h2, { marginTop: 4 }]}>{mapHeading(lang, query, visible.length)}</Text>
      </View>}
      ListEmptyComponent={<View style={[s.card, { gap: 6 }]}>
        <Text style={s.body}>{query.trim() ? t.noMatch : t.empty}</Text>
        <Text style={s.small}>{query.trim() ? t.otherSearch : t.emptyDetail}</Text>
      </View>}
      renderItem={({ item: row, index }) => <View style={{ flexDirection: 'row', gap: 10 }}>
        {row.map((item, offset) => renderMap(item, index * columns + offset))}
        {Array.from({ length: columns - row.length }, (_, i) => <View key={i} style={styles.card} />)}
      </View>} />
    {menu && <MapMenu item={menu} close={dismissMenu} open={open} remove={remove} shareCopy={shareCopy}
      rename={entry => ask({ label: t.rename, initial: entry.title, submit: title => rename(entry, title) })} />}
    {request && <Prompt request={request} close={() => ask(null)} />}
  </View>;
}
