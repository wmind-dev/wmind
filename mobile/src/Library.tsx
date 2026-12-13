import { type ReactNode, useMemo, useState } from 'react';
import { FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { Canvas, Picture, Group } from '@shopify/react-native-skia';
import { TEMPLATE_CATEGORIES, type BuiltinTemplate } from '@/features/templates/builtin';
import type { WmindDocument } from '@/editor/model/types';
import { categoryName, newMap, templateName, templates } from './documents';
import type { Entry } from './library';
import { fit, sceneFor } from './geometry';
import { record } from './render';
import { Boundary } from './Boundary';
import { BrandGradient, Button, confirmRemoval, Panel, Prompt, useResponsive, useUI, type Icon, type Request } from './ui';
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
  action: { flex: 1, gap: 15, padding: 17, borderRadius: 24, minHeight: 126, overflow: 'hidden', justifyContent: 'space-between' },
  template: { padding: 10, borderRadius: 19, alignItems: 'center', gap: 8, width: 146 },
  file: { flex: 1, borderRadius: 20, paddingVertical: 14, paddingLeft: 14, paddingRight: 4 },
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
};

function Action({ label, detail, icon, action, primary, testID }: {
  label: string; detail: string; icon: Icon; action: () => void; primary?: boolean; testID: string;
}) {
  const { s, colors } = useUI();
  const color = primary ? colors.onAccent : colors.ink;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={detail} onPress={action}
    style={({ pressed }) => [s.glass, styles.action, { transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
    {primary && <BrandGradient />}
    <Feather name={icon} size={26} color={primary ? color : colors.accent} />
    <View style={{ gap: 2 }}>
      <Text style={[s.h2, { color }]}>{label}</Text>
      <Text style={[s.small, { color: primary ? color : colors.dim }]}>{detail}</Text>
    </View>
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

export function LibraryScreen({ list, update, create, open, load, remove, account, sync }: Props) {
  const { lang, s, colors } = useUI();
  const { wide, width, fontScale, compact, widthLimit } = useResponsive();
  const t = strings[lang];
  const [query, search] = useState('');
  const [category, choose] = useState<string>('basic');
  const [request, ask] = useState<Request | null>(null);
  const start = (def?: BuiltinTemplate) => ask({ label: t.mapName, initial: def ? templateName(def, lang) : t.untitled,
    submit: title => create(newMap(title, def, lang)) });
  const visible = list.filter(entry => entry.title.toLowerCase().includes(query.trim().toLowerCase()));
  const inset = wide ? 28 : compact ? 14 : 18;
  const stack = width / Math.max(fontScale, 1) < 310;
  const templatesForCategory = templates.filter(item => item.category === category);
  const card = (item: BuiltinTemplate) =>
    <Pressable key={item.uid} accessibilityRole="button" accessibilityLabel={templateName(item, lang)}
      style={({ pressed }) => [styles.template, { backgroundColor: pressed ? colors.pressed : colors.card }]} onPress={() => start(item)}>
      <Boundary area="preview"><Preview template={item} /></Boundary>
      <Text numberOfLines={2} style={[s.small, { color: colors.ink, fontWeight: '600', textAlign: 'center' }]}>{templateName(item, lang)}</Text>
    </Pressable>;
  return <View style={s.page}>
    <View style={[s.section, { alignSelf: 'center', maxWidth: widthLimit, width: '100%', paddingHorizontal: inset }]}>
      <View style={[s.row, { flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 }]}>
        <View style={[s.row, { gap: 10 }]}>
          <Image accessible={false} source={require('../assets/icon.png')} style={{ width: 36, height: 36, borderRadius: 11 }} />
          <Text accessibilityRole="header" style={[s.h1, compact && { fontSize: 24 }]}>Wmind</Text>
        </View>
        <View style={[s.row, s.glass, { marginLeft: 'auto' }]}>
          {update}
          <LanguagePicker />
          {account}
        </View>
      </View>
      <View style={[s.row, { gap: 10, paddingLeft: 16, paddingRight: 4, borderRadius: 24, backgroundColor: colors.field }]}>
        <Feather name="search" size={18} color={colors.dim} />
        <TextInput accessibilityLabel={t.search} style={[s.body, { flex: 1, minHeight: 46 }]} value={query}
          placeholder={t.search} selectionColor={colors.accent} placeholderTextColor={colors.dim} onChangeText={search}
          autoCapitalize="none" returnKeyType="search" />
        {!!query && <Button label={t.clearSearch} icon="x" action={() => search('')} />}
      </View>
    </View>
    <FlatList key={wide ? 'columns' : 'rows'} numColumns={wide ? 2 : 1} columnWrapperStyle={wide ? { gap: 12 } : undefined}
      style={{ alignSelf: 'center', maxWidth: widthLimit, width: '100%' }} data={visible}
      contentContainerStyle={{ paddingHorizontal: inset, paddingBottom: 30, gap: 10 }} keyboardShouldPersistTaps="handled"
      ListHeaderComponent={<View style={{ gap: 14 }}>
        {!query && <>
          <View style={[s.row, { gap: 12, alignItems: 'stretch', flexDirection: stack ? 'column' : 'row' }]}>
            <Action testID="home-new" label={t.newMap} detail={t.blank} icon="plus-circle" primary action={() => start()} />
            <Action testID="home-import" label={t.importFile} detail={t.formats} icon="folder-plus" action={load} />
          </View>
          <Text accessibilityRole="header" style={[s.h2, { marginTop: 8 }]}>{t.templates}</Text>
          <ScrollView showsHorizontalScrollIndicator={false} horizontal contentContainerStyle={{ gap: 8 }}>
            {TEMPLATE_CATEGORIES.map(item => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: item === category }} onPress={() => choose(item)}
              style={{ backgroundColor: item === category ? colors.brand : colors.field, minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 24 }}>
              <Text style={[s.small, { fontWeight: '600', color: item === category ? colors.onAccent : colors.dim }]}>{categoryName(item, lang)}</Text>
            </Pressable>)}
          </ScrollView>
          {wide
            ? <View style={[s.row, { gap: 12, flexWrap: 'wrap', alignItems: 'stretch' }]}>{templatesForCategory.map(card)}</View>
            : <FlatList key={category} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}
                initialNumToRender={4} data={templatesForCategory} keyExtractor={item => item.uid} renderItem={({ item }) => card(item)} />}
        </>}
        <View style={[s.row, { marginTop: 10, gap: 10, flexWrap: 'wrap' }]}>
          <Text accessibilityRole="header" style={s.h2}>{query ? t.results : t.recent}</Text>
          <Text style={s.small}>{lang === 'zh' ? '本机 · ' + visible.length + ' 份' : visible.length + ' on device'}</Text>
        </View>
      </View>}
      ListEmptyComponent={<View style={[s.card, { gap: 6 }]}>
        <Text style={s.body}>{query ? t.noMatch : t.empty}</Text>
        <Text style={s.small}>{query ? t.otherSearch : t.emptyDetail}</Text>
      </View>}
      renderItem={({ item, index }) => <View style={[s.row, styles.file, { backgroundColor: colors.card }]}>
        <Pressable testID={'home-open-' + index} accessibilityRole="button" onPress={() => open(item.key)}
          style={[s.row, { flex: 1, gap: 10, minHeight: 44 }]}>
          {!compact && <View style={[styles.tile, { backgroundColor: colors.tint }]}>
            <Feather name={item.sheets > 1 ? 'layers' : 'file-text'} size={22} color={colors.accent} />
          </View>}
          <View style={{ flex: 1, gap: 3 }}>
            <Text numberOfLines={1} style={s.body}>{item.title}</Text>
            <Text style={s.small}>
              {lang === 'zh' ? item.nodes + ' 主题 · ' + item.sheets + ' 画布'
                : item.nodes + (item.nodes === 1 ? ' topic' : ' topics') + ' · ' + item.sheets + (item.sheets === 1 ? ' canvas' : ' canvases')}
              {' · ' + new Date(item.updated).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US')}
            </Text>
          </View>
        </Pressable>
        {sync?.(item)}
        <Button label={t.removeCopy} icon="trash-2" color={colors.dim}
          action={() => confirmRemoval(lang === 'zh' ? '删除「' + item.title + '」？' : 'Delete “' + item.title + '”?',
            t.removeText, () => remove(item), lang)} />
      </View>} />
    {request && <Prompt request={request} close={() => ask(null)} />}
  </View>;
}
