import { useMemo, useState } from 'react';
import { Alert, Pressable, TextInput, StyleSheet, Text, View } from 'react-native';
import { useStore } from 'zustand';
import Feather from '@expo/vector-icons/Feather';
import { canRedo, canUndo } from '@/editor/store/editor-store';
import { addChildCommand, addSiblingCommand, moveFloatingTopicsCommand,
  removeTopicsCommand, renameTopicCommand, toggleCollapseCommand } from '@/editor/commands/topic';
import { changeStructureCommand, changeTitleCommand } from '@/editor/commands/document';
import { addSheetCommand, removeSheetCommand, renameSheetCommand } from '@/editor/commands/sheet';
import { addFlowNodeCommand } from '@/editor/commands/flowchart';
import { addRelationshipCommand, removeAnnotationCommand, renameAnnotationCommand } from '@/editor/commands/annotation';
import { applyThemeCommand } from '@/editor/commands/style';
import { isFlowchart, type FlowShape } from '@/editor/model/flowchart';
import { isBubbleSheet } from '@/editor/model/bubble';
import { countNodes, findTopicInSheet, sheetById, walkSheet } from '@/editor/model/traverse';
import { newSheetId } from '@/editor/model/ids';
import type { StructureClass } from '@/editor/model/types';
import { BUILTIN_PALETTES, themeFromPalette } from '@/editor/theme/palettes';
import { MapCanvas } from './MapCanvas';
import type { Session } from './library';
import { maxDepth, maxSheets, maxTopics } from './documents';
import { sceneFor } from './geometry';
import { share, message } from './files';
import { Button, confirmRemoval, dim, ink, Panel, Prompt, red, s, teal, Tool, type Request } from './ui';

const structures: Record<StructureClass, string> = {
  mindmap: '思维导图', 'logic-right': '向右逻辑图', 'logic-left': '向左逻辑图', 'org-chart': '组织架构图',
  'tree-right': '树状图', timeline: '时间轴', fishbone: '鱼骨图', brace: '括号图', 'tree-table': '树形表格',
};
const shapes: Record<FlowShape, string> = { rect: '处理', diamond: '判断', capsule: '开始 / 结束', parallelogram: '输入 / 输出' };
const styles = StyleSheet.create({
  top: { paddingHorizontal: 4, paddingVertical: 7, backgroundColor: 'white', borderBottomWidth: 1, borderColor: '#e3eaf0' },
  overlay: { position: 'absolute', right: 14, bottom: 14, backgroundColor: 'white', borderRadius: 17,
    borderColor: '#e5ebef', borderWidth: 1, elevation: 2 },
  footer: { backgroundColor: 'white', borderTopWidth: 1, borderColor: '#e3eaf0', paddingHorizontal: 10 },
  chip: { borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: '#edf1f7' },
});

export function Editor({ session, back }: { session: Session; back: () => void }) {
  const state = useStore(session.store);
  const { doc, sheetId, selection, save, dispatch, setSheet } = state;
  const sheet = sheetById(doc, sheetId);
  const root = sheet.rootTopic.id;
  const found = findTopicInSheet(sheet, selection[0] || root) ?? findTopicInSheet(sheet, root)!;
  const topic = found.topic;
  const flow = isFlowchart(sheet);
  const bubble = isBubbleSheet(sheet);
  const scene = useMemo(() => sceneFor(sheet, doc.theme), [sheet, doc.theme]);
  const [request, prompt] = useState<Request | null>(null);
  const [panel, show] = useState<'sheets' | 'flow' | 'theme' | 'links' | 'outline' | null>(null);
  const [fitKey, fit] = useState(0);
  const [focusKey, focus] = useState(0);
  const [link, linking] = useState<string | null>(null);
  const [reading, read] = useState(false);
  const [filter, setFilter] = useState('');
  const outline = useMemo(() => {
    if (panel !== 'outline') return [];
    const rows: { id: string; title: string; level: number; path: string[] }[] = [];
    walkSheet(sheet, (t, ctx) => {
      if (t.title.toLowerCase().includes(filter.toLowerCase())) rows.push({ id: t.id, title: t.title, level: ctx.depth, path: ctx.path });
    });
    return rows;
  }, [panel, sheet, filter]);
  const limit = countNodes(doc) >= maxTopics;
  const close = () => show(null);
  function ask(input: Request) {
    close();
    prompt(input);
  }
  function rename(id: string) {
    const target = findTopicInSheet(sheet, id)?.topic;
    if (target) ask({ label: '编辑主题', initial: target.title, multiline: true,
      submit: text => dispatch(renameTopicCommand(id, text)) });
  }
  function add(sibling = false, shape?: FlowShape) {
    ask({ label: shape ? shapes[shape] : sibling ? '添加同级主题' : '添加子主题', multiline: true, submit: title => {
      if (shape) dispatch(addFlowNodeCommand(shape, title, topic.id));
      else dispatch(sibling ? addSiblingCommand(topic.id, title) : addChildCommand(topic.id, title));
      state.setEditing(null);
      focus(n => n + 1);
    } });
  }
  function choose(id: string | null, edit = false) {
    if (link) {
      if (id && id !== link) dispatch(addRelationshipCommand({ fromId: link, toId: id }));
      linking(null);
      return;
    }
    state.select(id ? [id] : []);
    if (edit && id && !reading) rename(id);
  }
  const exportFile = () => void share(doc).catch(e => Alert.alert('导出失败', message(e)));
  const visibility = () => { linking(null); read(!reading); };
  const active = selection.length ? topic.id : '';
  const movable = !!active && found.isFloating && !!topic.position && !reading && !link;
  const sheetName = flow ? '流程图' : bubble ? '气泡图' : structures[sheet.structure];

  return <View style={{ flex: 1 }}>
    {!reading && <View style={[s.row, styles.top]}>
      <Button label="返回文件库" icon="chevron-left" action={back} />
      <Pressable accessibilityRole="button" style={{ flex: 1 }} onPress={() =>
        ask({ label: '修改导图名称', initial: doc.title, submit: title => dispatch(changeTitleCommand(title)) })}>
        <Text style={[s.body, { fontWeight: '700' }]} numberOfLines={1}>{doc.title}</Text>
        <Text style={[s.small, { color: save.status === 'error' ? red : dim }]} numberOfLines={1}>
          {save.status === 'error' ? '未保存' : '已保存到本机'} · {sheetName}
        </Text>
      </Pressable>
      <Button label="撤销" icon="rotate-ccw" disabled={!canUndo(state)} action={state.undo} />
      <Button label="重做" icon="rotate-cw" disabled={!canRedo(state)} action={state.redo} />
      <Button label="分享导出 .wmind" icon="share" color={teal} action={exportFile} />
    </View>}
    {save.status === 'error' && <Pressable style={{ backgroundColor: '#ffeded', padding: 12 }} onPress={session.save}>
      <Text style={{ color: red }}>{save.error} · 点此重试</Text>
    </Pressable>}
    <View style={{ flex: 1 }}>
      <MapCanvas key={sheet.id} scene={scene} selected={reading ? '' : active} fitKey={fitKey} focusKey={focusKey}
        onSelect={choose} movable={movable} onMove={p => {
          if (movable && topic.position) dispatch(moveFloatingTopicsCommand([{ id: topic.id,
            position: { x: topic.position.x + p.x, y: topic.position.y + p.y } }]));
        }} />
      <View style={styles.overlay}>
        <Button icon="maximize" label="适应画布" action={() => fit(n => n + 1)} />
        <Button icon={reading ? 'edit-2' : 'eye'} label={reading ? '返回编辑' : '全屏浏览'} action={visibility} />
      </View>
      {link && <Pressable style={[styles.chip, { position: 'absolute', left: 10, top: 10, backgroundColor: teal }]}
        onPress={() => linking(null)}><Text style={{ color: 'white' }}>轻点另一个主题连线 · 取消</Text></Pressable>}
    </View>
    {!reading && <>
      <View style={[s.row, styles.footer]}>
        <Pressable accessibilityRole="button" onPress={() => show('sheets')} style={[s.row, { flex: 1, gap: 7, height: 44 }]}>
          <Feather name="layers" size={18} color={teal} />
          <Text style={[s.small, { color: teal, flexShrink: 1 }]} numberOfLines={1}>{sheet.title} · {doc.sheets.length}</Text>
          <Feather name="chevron-down" size={14} color={teal} />
        </Pressable>
        <Button label="查找与大纲" icon="search" action={() => { setFilter(''); show('outline'); }} />
        <Button label="管理连线" icon="link-2" action={() => show('links')} />
        <Button label="主题与结构" icon="sliders" action={() => show('theme')} />
      </View>
      <View style={[s.row, styles.footer]}>
        {flow ? <>
          <Tool label="新增步骤" icon="plus-circle" color={teal} disabled={limit} action={() => show('flow')} />
          <Tool label="连接" icon="corner-down-right" action={() => linking(topic.id)} />
        </> : <>
          <Tool label="子主题" icon="git-branch" color={teal} disabled={limit || found.depth >= maxDepth} action={() => add()} />
          <Tool label="同级" icon="plus-square" disabled={limit || topic.id === root} action={() => add(true)} />
        </>}
        <Tool label="编辑" icon="edit-3" action={() => rename(topic.id)} />
        {!flow && <Tool label={topic.collapsed ? '展开' : '折叠'} icon={topic.collapsed ? 'plus-circle' : 'minus-circle'}
          disabled={!topic.children.attached.length} action={() => dispatch(toggleCollapseCommand(topic.id))} />}
        <Tool label="删除" icon="trash-2" color={red} disabled={topic.id === root}
          action={() => confirmRemoval('删除主题？', '子主题及相关连线也会移除，可撤销。',
            () => dispatch(removeTopicsCommand([topic.id])))} />
      </View>
    </>}
    {request && <Prompt request={request} close={() => prompt(null)} />}
    {panel === 'flow' && <Panel title="添加并连接步骤" close={close}>
      {(Object.keys(shapes) as FlowShape[]).map(shape => <Pressable key={shape} style={styles.chip} onPress={() => add(false, shape)}>
        <Text style={s.body}>{shapes[shape]}</Text>
      </Pressable>)}
      <Text style={s.small}>选中步骤后拖动可调整位置。起点固定。</Text>
    </Panel>}
    {panel === 'sheets' && <Panel title="画布" close={close}>
      {doc.sheets.map(item => <View key={item.id} style={s.row}>
        <Pressable onPress={() => { linking(null); setSheet(item.id); close(); }} style={{ flex: 1, paddingVertical: 12 }}>
          <Text numberOfLines={1} style={[s.body, item.id === sheet.id && { fontWeight: '800', color: teal }]}>{item.title}</Text>
        </Pressable>
        <Button icon="edit-2" label="修改画布名称" action={() => ask({ label: '修改画布名称', initial: item.title,
          submit: name => dispatch(renameSheetCommand(item.id, name)) })} />
        <Button icon="trash-2" label="删除画布" color={red} disabled={doc.sheets.length === 1}
          action={() => confirmRemoval('删除画布？', item.title, () => {
            close(); linking(null); dispatch(removeSheetCommand(item.id));
            if (sheet.id === item.id) setSheet(doc.sheets.find(s => s.id !== item.id)!.id);
          })} />
      </View>)}
      <Pressable disabled={limit || doc.sheets.length >= maxSheets} style={styles.chip}
        onPress={() => ask({ label: '新建画布', initial: '画布 ' + (doc.sheets.length + 1), submit: title => {
          const id = newSheetId();
          linking(null);
          dispatch(addSheetCommand({ id, title, structure: sheet.structure }));
          setSheet(id);
        } })}><Text style={[s.body, { color: teal }]}>＋ 新增画布</Text></Pressable>
    </Panel>}
    {panel === 'links' && <Panel title="关系线" close={close}>
      <Pressable style={styles.chip} onPress={() => { close(); linking(topic.id); }}>
        <Text numberOfLines={1} style={[s.body, { color: teal }]}>从「{topic.title}」连到…</Text>
      </Pressable>
      {sheet.relationships.map(r => <View key={r.id} style={s.row}>
        <Pressable style={{ flex: 1 }} onPress={() => ask({ label: '连线名称', initial: r.title,
          submit: title => dispatch(renameAnnotationCommand('relationship', r.id, title)) })}>
          <Text style={s.body}>{r.title || '添加名称'}</Text>
          <Text style={s.small} numberOfLines={2}>{findTopicInSheet(sheet, r.end1Id)?.topic.title} → {findTopicInSheet(sheet, r.end2Id)?.topic.title}</Text>
        </Pressable>
        <Button icon="trash-2" color={red} label="移除连线" action={() => dispatch(removeAnnotationCommand('relationship', r.id))} />
      </View>)}
    </Panel>}
    {panel === 'theme' && <Panel title="外观" close={close}>
      {!flow && !bubble && <>
        <Text style={s.small}>当前画布结构</Text>
        <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
          {(Object.keys(structures) as StructureClass[]).map(key => <Pressable key={key}
            style={[styles.chip, key === sheet.structure && { backgroundColor: teal }]}
            onPress={() => { dispatch(changeStructureCommand(key)); close(); fit(n => n + 1); }}>
            <Text style={{ color: key === sheet.structure ? 'white' : ink }}>{structures[key]}</Text>
          </Pressable>)}
        </View>
      </>}
      <Text style={s.small}>导图配色 · 保留画布和主题的独立样式</Text>
      {BUILTIN_PALETTES.map(item => <Pressable key={item.id} style={[s.row, { gap: 6, paddingVertical: 7 }]}
        onPress={() => { dispatch(applyThemeCommand(themeFromPalette(item))); close(); }}>
        <Text style={[s.body, { flex: 1 }]}>{item.name}</Text>
        {item.colors.slice(0, 5).map((color, i) => <View key={i} style={{ backgroundColor: color, width: 22, height: 22, borderRadius: 11 }} />)}
      </Pressable>)}
    </Panel>}
    {panel === 'outline' && <Panel title="查找与大纲" close={close}>
      <TextInput value={filter} style={s.input} onChangeText={setFilter} placeholder="搜索当前画布" placeholderTextColor={dim} />
      {outline.length === 0 && <Text style={s.small}>没有匹配的主题</Text>}
      {outline.slice(0, 150).map(row => <Pressable key={row.id} style={{ marginLeft: Math.min(row.level, 6) * 14, paddingVertical: 8 }}
        onPress={() => {
          for (const id of row.path.slice(0, -1)) {
            if (findTopicInSheet(sheet, id)?.topic.collapsed) dispatch(toggleCollapseCommand(id));
          }
          state.select([row.id]); focus(n => n + 1); close();
        }}>
        <Text numberOfLines={2} style={[s.body, { color: row.id === active ? teal : ink }]}>{row.title || '无标题主题'}</Text>
      </Pressable>)}
      {outline.length > 150 && <Text style={s.small}>仅显示前 150 项，请输入更具体的关键词。</Text>}
    </Panel>}
  </View>;
}
