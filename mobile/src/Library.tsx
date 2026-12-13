import { type ReactNode, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { Canvas, Picture, Group } from '@shopify/react-native-skia';
import { TEMPLATE_CATEGORIES, type BuiltinTemplate } from '@/features/templates/builtin';
import type { WmindDocument } from '@/editor/model/types';
import { categoryName, newMap, templateName, templates } from './documents';
import type { Entry } from './library';
import { fit, sceneFor } from './geometry';
import { record } from './render';
import { Boundary } from './Boundary';
import { Button, confirmRemoval, dim, ink, Prompt, s, teal, type Icon, type Request } from './ui';

function Preview({ template }: { template: BuiltinTemplate }) {
  const { picture, view, background } = useMemo(() => {
    const doc = newMap('', template);
    const scene = sceneFor(doc.sheets[0], doc.theme);
    return { picture: record(scene), background: scene.background, view: fit(scene.bounds, { width: 162, height: 112 }) };
  }, [template]);
  return <Canvas style={{ width: 126, height: 76, backgroundColor: background }} pointerEvents="none">
    <Group transform={[{ translateX: view.x - 18 }, { translateY: view.y - 18 }, { scale: view.zoom }]}>
      <Picture picture={picture} />
    </Group>
  </Canvas>;
}

const styles = StyleSheet.create({
  action: { flex: 1, gap: 14, padding: 18, borderRadius: 22, minHeight: 126 },
  template: { padding: 9, borderRadius: 15, alignItems: 'center', gap: 7, width: 144, backgroundColor: 'white' },
  file: { borderRadius: 15, backgroundColor: 'white', paddingVertical: 14, paddingLeft: 14, gap: 12 },
  tile: { width: 48, height: 48, borderRadius: 15, backgroundColor: '#e3f5f0', alignItems: 'center', justifyContent: 'center' },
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

function Action({ label, detail, icon, action, primary }: { label: string; detail: string; icon: Icon; action: () => void; primary?: boolean }) {
  const color = primary ? '#ffffff' : ink;
  return <Pressable accessibilityRole="button" onPress={action}
    style={({ pressed }) => [styles.action, { backgroundColor: primary ? teal : '#e2ebff', opacity: pressed ? 0.8 : 1 }]}>
    <Feather name={icon} size={25} color={color} />
    <View>
      <Text style={[s.h2, { color }]}>{label}</Text>
      <Text style={[s.small, { color: primary ? '#d6f3eb' : '#42577b' }]}>{detail}</Text>
    </View>
  </Pressable>;
}

export function LibraryScreen({ list, update, create, open, load, remove, account, sync }: Props) {
  const [query, search] = useState('');
  const [category, choose] = useState<string>('basic');
  const [request, ask] = useState<Request | null>(null);
  const start = (def?: BuiltinTemplate) => ask({ label: '导图名称', initial: def ? templateName(def) : '未命名导图',
    submit: title => create(newMap(title, def)) });
  const visible = list.filter(entry => entry.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <View style={s.page}>
    <View style={[s.section, { alignSelf: 'center', maxWidth: 900, width: '100%' }]}>
      <View style={[s.row, { gap: 10 }]}>
        <View style={[s.round, { width: 34, height: 34, borderRadius: 12, backgroundColor: teal }]}>
          <Feather name="git-branch" color="white" size={21} />
        </View>
        <Text style={[s.h1, { flex: 1 }]}>Wmind</Text>
        <Text style={s.small}>本机 · {list.length} 份</Text>
        {update}
        {account}
      </View>
      <View style={[s.row, { gap: 9, paddingHorizontal: 14, borderRadius: 15, backgroundColor: '#e9eef3' }]}>
        <Feather name="search" size={18} color={dim} />
        <TextInput accessibilityLabel="搜索导图" style={[s.body, { flex: 1, height: 45 }]} value={query}
          placeholder="搜索本地导图" placeholderTextColor={dim} onChangeText={search} clearButtonMode="while-editing" />
        {!!query && <Button label="清空搜索" icon="x" action={() => search('')} />}
      </View>
    </View>
    <FlatList style={{ alignSelf: 'center', maxWidth: 900, width: '100%' }} data={visible}
      contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 30, gap: 10 }} keyboardShouldPersistTaps="handled"
      ListHeaderComponent={<View style={{ gap: 14 }}>
        {!query && <>
          <View style={[s.row, { gap: 12, alignItems: 'stretch' }]}>
            <Action label="新建导图" detail="从空白画布开始" icon="plus-circle" primary action={() => start()} />
            <Action label="导入文件" detail="Wmind、XMind 等" icon="folder-plus" action={load} />
          </View>
          <Text style={[s.h2, { marginTop: 8 }]}>从模板开始</Text>
          <ScrollView showsHorizontalScrollIndicator={false} horizontal contentContainerStyle={{ gap: 8 }}>
            {TEMPLATE_CATEGORIES.map(item => <Pressable key={item} accessibilityRole="button" onPress={() => choose(item)}
              style={{ backgroundColor: item === category ? ink : '#e8eef3', paddingHorizontal: 15, paddingVertical: 9, borderRadius: 24 }}>
              <Text style={[s.small, { fontWeight: '600', color: item === category ? 'white' : dim }]}>{categoryName(item)}</Text>
            </Pressable>)}
          </ScrollView>
          <FlatList key={category} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}
            initialNumToRender={4} data={templates.filter(t => t.category === category)} keyExtractor={t => t.uid}
            renderItem={({ item }) => <Pressable accessibilityRole="button" style={styles.template} onPress={() => start(item)}>
              <Boundary area="preview"><Preview template={item} /></Boundary>
              <Text numberOfLines={1} style={[s.small, { color: ink, fontWeight: '600' }]}>{templateName(item)}</Text>
            </Pressable>} />
        </>}
        <Text style={[s.h2, { marginTop: 10 }]}>{query ? '搜索结果' : '最近修改'}</Text>
      </View>}
      ListEmptyComponent={<View style={[s.card, { gap: 6 }]}>
        <Text style={s.body}>{query ? '没有匹配的导图' : '你的第一张导图会出现在这里'}</Text>
        <Text style={s.small}>{query ? '试试其他关键词。' : '更改自动保存在本机。换设备或卸载前，别忘了导出文件。'}</Text>
      </View>}
      renderItem={({ item }) => <View style={[s.row, styles.file]}>
        <Pressable accessibilityRole="button" onPress={() => open(item.key)} style={[s.row, { flex: 1, gap: 12 }]}>
          <View style={styles.tile}><Feather name={item.sheets > 1 ? 'layers' : 'file-text'} size={23} color={teal} /></View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text numberOfLines={1} style={s.body}>{item.title}</Text>
            <Text style={s.small}>{item.nodes} 主题 · {item.sheets} 画布 · {new Date(item.updated).toLocaleDateString()}</Text>
          </View>
        </Pressable>
        {sync?.(item)}
        <Button label="删除本地副本" icon="trash-2" color={dim}
          action={() => confirmRemoval('删除「' + item.title + '」？', '本地副本将永久删除，原文件不受影响。', () => remove(item))} />
      </View>} />
    {request && <Prompt request={request} close={() => ask(null)} />}
  </View>;
}
