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
import { countNodes, findTopic, findTopicInSheet, sheetById, walkSheet } from '@/editor/model/traverse';
import { newSheetId } from '@/editor/model/ids';
import type { StructureClass } from '@/editor/model/types';
import { BUILTIN_PALETTES, themeFromPalette } from '@/editor/theme/palettes';
import { InsertPanel, type InsertMode } from './EditorInsert';
import { MapCanvas } from './MapCanvas';
import type { Session } from './library';
import { maxDepth, maxSheets, maxTopics } from './documents';
import { sceneFor } from './geometry';
import { message, share } from './files';
import { editorStrings, shared } from './editorStrings';
import { CanvasShape, Choices, FormatPanel } from './EditorStyle';
import { Button, confirmRemoval, Panel, Prompt, useUI, Tool, type Request } from './ui';

const structures: StructureClass[] = ['mindmap','logic-right','logic-left','org-chart','tree-right','timeline','fishbone','brace','tree-table'];
const shapes: FlowShape[] = ['rect','diamond','capsule','parallelogram'];
const styles = StyleSheet.create({
  top: { paddingHorizontal: 4, paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth },
  overlay: { position: 'absolute', right: 14, bottom: 14, borderRadius: 20 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 8 },
  chip: { borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16 },
});

export function Editor({ session, back }: { session: Session; back: () => void }) {
  const { lang, colors, s } = useUI();
  const { ink, dim, red, accent } = colors;
  const t = editorStrings[lang];
  const bar = { backgroundColor: colors.glass, borderColor: colors.hairline };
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
  const [panel, show] = useState<'sheets' | 'flow' | 'theme' | 'links' | 'outline' | 'format' | null>(null);
  const [fitKey, fit] = useState(0);
  const [focusKey, focus] = useState(0);
  const [link, linking] = useState<string | null>(null);
  const [insert, openInsert] = useState<InsertMode | null>(null);
  const [reading, read] = useState(false);
  const [filter, setFilter] = useState('');
  const [shown, setShown] = useState(100);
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
    if (target) ask({ label: t.editTitle, initial: target.title, multiline: true,
      submit: text => dispatch(renameTopicCommand(id, text)) });
  }
  function add(sibling = false, shape?: FlowShape) {
    ask({ label: shape ? shared(lang,'flow.' + shape) : sibling ? t.addSibling : t.addChild, multiline: true, submit: title => {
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
  const visibility = () => { linking(null); read(!reading); };
  const selectedTopics = selection.map(id => findTopicInSheet(sheet,id)?.topic).filter(item => item !== undefined);
  const editable = !!selection.length && selectedTopics.length === selection.length;
  function jump(id: string) {
    const target = findTopic(doc, id);
    if (!target) return;
    openInsert(null); close(); linking(null);
    if (target.sheet.id !== sheetId) setSheet(target.sheet.id);
    if (!reading) for (const parent of target.path.slice(0,-1)) {
      if (findTopicInSheet(target.sheet,parent)?.topic.collapsed) dispatch(toggleCollapseCommand(parent));
    }
    state.select([id]); focus(n => n + 1);
  }
  const active = selection.length ? topic.id : '';
  const movable = !!active && found.isFloating && !!topic.position && !reading && !link;
  const sheetName = flow ? t.flow : bubble ? t.bubble : t[sheet.structure];

  return <View style={{ flex: 1 }}>
    {!reading && <View style={[s.row, styles.top, bar]}>
      <Button testID="editor-back" label={t.back} icon="chevron-left" action={back} />
      <Pressable accessibilityRole="button" style={{ flex: 1 }} onPress={() =>
        ask({ label: t.rename, initial: doc.title, submit: title => dispatch(changeTitleCommand(title)) })}>
        <Text style={[s.body, { fontWeight: '700' }]} numberOfLines={1}>{doc.title}</Text>
        <Text style={[s.small, { color: save.status === 'error' ? red : dim }]} numberOfLines={1}>
          {save.status === 'error' ? t.unsaved : t.saved} · {sheetName}
        </Text>
      </Pressable>
      <Button label={t.undo} icon="rotate-ccw" disabled={!canUndo(state)} action={state.undo} />
      <Button label={t.redo} icon="rotate-cw" disabled={!canRedo(state)} action={state.redo} />
      <Button label={t.share} icon="share" color={accent} action={() => void share(doc, lang).catch(e => Alert.alert(t.failed, message(e, lang)))} />
    </View>}
    {save.status === 'error' && <Pressable style={{ backgroundColor: colors.tint, padding: 12 }} onPress={session.save}>
      <Text style={{ color: red }}>{message(save.error, lang)} · {t.retry}</Text>
    </Pressable>}
    <View style={{ flex: 1 }}>
      <MapCanvas key={sheet.id} scene={scene} selected={reading ? '' : active} fitKey={fitKey} focusKey={focusKey}
        onSelect={choose} movable={movable} onMove={p => {
          if (movable && topic.position) dispatch(moveFloatingTopicsCommand([{ id: topic.id,
            position: { x: topic.position.x + p.x, y: topic.position.y + p.y } }]));
        }} />
      <View style={[s.glass, styles.overlay]}>
        <Button testID="editor-fit" icon="maximize" label={t.fit} action={() => fit(n => n + 1)} />
        <Button icon={reading ? 'edit-2' : 'eye'} label={reading ? t.editMap : t.read} action={visibility} />
      </View>
      {link && <Pressable style={[styles.chip, { position: 'absolute', left: 10, top: 10, backgroundColor: colors.brand }]}
        onPress={() => linking(null)}><Text style={{ color: 'white' }}>{t.connectTo}</Text></Pressable>}
    </View>
    {!reading && <>
      <View style={[s.row, styles.footer, bar]}>
        <Pressable accessibilityRole="button" onPress={() => show('sheets')} style={[s.row, { flex: 1, gap: 7, height: 44 }]}>
          <Feather name="layers" size={18} color={accent} />
          <Text style={[s.small, { color: accent, flexShrink: 1 }]} numberOfLines={1}>{sheet.title} · {doc.sheets.length}</Text>
          <Feather name="chevron-down" size={14} color={accent} />
        </Pressable>
        <Button testID="editor-format" label={t.format} icon="type" disabled={!active} action={() => show('format')} />
        <Button testID="editor-outline" label={t.outline} icon="search" action={() => { setFilter(''); setShown(100); show('outline'); }} />
        <Button label={t.links} icon="link-2" action={() => show('links')} />
        <Button label={t.theme} icon="sliders" action={() => show('theme')} />
      </View>
      <View style={[s.row, styles.footer, bar]}>
        {flow ? <>
          <Tool label={t.next} icon="git-pull-request" color={accent} disabled={limit} action={() => show('flow')} />
          <Tool label={t.connect} icon="corner-down-right" action={() => linking(topic.id)} />
        </> : <>
          <Tool testID="editor-add-child" label={t.child} icon="git-branch" color={accent} disabled={limit || found.depth >= maxDepth} action={() => add()} />
          <Tool label={t.sibling} icon="list" disabled={limit || topic.id === root} action={() => add(true)} />
        </>}
        <Tool label={t.insert} icon="plus" testID="editor-insert" color={accent} action={() => openInsert('menu')} />
        <Tool label={t.edit} icon="edit-3" action={() => rename(topic.id)} />
        {!flow && <Tool label={topic.collapsed ? t.expand : t.collapse} icon={topic.collapsed ? 'plus-circle' : 'minus-circle'}
          disabled={!topic.children.attached.length} action={() => dispatch(toggleCollapseCommand(topic.id))} />}
        <Tool label={t.remove} icon="trash-2" color={red} disabled={topic.id === root}
          action={() => confirmRemoval(t.removeTopics, t.removeHint,
            () => dispatch(removeTopicsCommand([topic.id])), lang)} />
      </View>
    </>}
    {insert && <InsertPanel session={session} topics={editable ? selectedTopics : []} initial={insert}
      readOnly={reading} jump={jump} close={() => openInsert(null)} />}
    {panel === 'format' && scene.layout.styles.has(active) && <FormatPanel ids={selection}
      computed={scene.layout.styles.get(active)!} flow={flow} lockedShape={!!sheet.topicShape || bubble}
      canBranch={!flow && found.parent !== null} dispatch={dispatch} close={close} />}
    {request && <Prompt request={request} close={() => prompt(null)} />}
    {panel === 'flow' && <Panel title={t.addStep} close={close}>
      {shapes.map(shape => <Pressable key={shape} style={[styles.chip, { backgroundColor: colors.field }]} onPress={() => add(false, shape)}>
        <Text style={s.body}>{shared(lang,'flow.' + shape)}</Text>
      </Pressable>)}
      <Text style={s.small}>{t.stepHint}</Text>
    </Panel>}
    {panel === 'sheets' && <Panel title={t.sheet} close={close}>
      {doc.sheets.map(item => <View key={item.id} style={s.row}>
        <Pressable onPress={() => { linking(null); setSheet(item.id); close(); }} style={{ flex: 1, paddingVertical: 12 }}>
          <Text numberOfLines={1} style={[s.body, item.id === sheet.id && { fontWeight: '800', color: accent }]}>{item.title}</Text>
        </Pressable>
        <Button icon="edit-2" label={t.renameSheet} action={() => ask({ label: t.renameSheet, initial: item.title,
          submit: name => dispatch(renameSheetCommand(item.id, name)) })} />
        <Button icon="trash-2" label={t.removeSheet} color={red} disabled={doc.sheets.length === 1}
          action={() => confirmRemoval(t.removeSheet, item.title, () => {
            close(); linking(null); dispatch(removeSheetCommand(item.id));
            if (sheet.id === item.id) setSheet(doc.sheets.find(s => s.id !== item.id)!.id);
          }, lang)} />
      </View>)}
      <Pressable disabled={limit || doc.sheets.length >= maxSheets} style={[styles.chip, { backgroundColor: colors.field }]}
        onPress={() => ask({ label: t.addSheet, initial: t.sheet + ' ' + (doc.sheets.length + 1), submit: title => {
          const id = newSheetId();
          linking(null);
          dispatch(addSheetCommand({ id, title, structure: sheet.structure }));
          setSheet(id);
        } })}><Text style={[s.body, { color: accent }]}>{t.addSheet}</Text></Pressable>
    </Panel>}
    {panel === 'links' && <Panel title={t.links} close={close}>
      <Pressable style={[styles.chip, { backgroundColor: colors.field }]} onPress={() => { close(); linking(topic.id); }}>
        <Text numberOfLines={1} style={[s.body, { color: accent }]}>{t.connect} · {topic.title} → …</Text>
      </Pressable>
      {sheet.relationships.map(r => <View key={r.id} style={s.row}>
        <Pressable style={{ flex: 1 }} onPress={() => ask({ label: t.editLine, initial: r.title,
          submit: title => dispatch(renameAnnotationCommand('relationship', r.id, title)) })}>
          <Text style={s.body}>{r.title || t.addTitle}</Text>
          <Text style={s.small} numberOfLines={2}>{findTopicInSheet(sheet, r.end1Id)?.topic.title} → {findTopicInSheet(sheet, r.end2Id)?.topic.title}</Text>
        </Pressable>
        <Button icon="trash-2" color={red} label={t.remove} action={() => dispatch(removeAnnotationCommand('relationship', r.id))} />
      </View>)}
    </Panel>}
    {panel === 'theme' && <Panel title={t.theme} close={close}>
      {!flow && !bubble && <>
        <Choices title={t.canvasStructure} items={structures} value={sheet.structure} label={v => t[v]}
          choose={key => { dispatch(changeStructureCommand(key)); close(); fit(n => n + 1); }} />
        <CanvasShape current={sheet.topicShape} dispatch={dispatch} />
      </>}
      <Text style={s.small}>{t.palette}</Text>
      {BUILTIN_PALETTES.map(item => <Pressable key={item.id} style={[s.row, { gap: 6, paddingVertical: 7 }]}
        onPress={() => { dispatch(applyThemeCommand(themeFromPalette(item))); close(); }}>
        <Text style={[s.body, { flex: 1 }]}>{lang === 'zh' ? item.name : item.nameEn}</Text>
        {item.colors.slice(0, 5).map((color, i) => <View key={i} style={{ backgroundColor: color, width: 22, height: 22, borderRadius: 11 }} />)}
      </Pressable>)}
    </Panel>}
    {panel === 'outline' && <Panel title={t.outline} close={close}>
      <TextInput value={filter} style={s.input} onChangeText={v => { setFilter(v); setShown(100); }} placeholder={t.search} placeholderTextColor={dim} />
      {outline.length === 0 && <Text style={s.small}>{t.empty}</Text>}
      {outline.slice(0, shown).map(row => <Pressable key={row.id} style={{ marginLeft: Math.min(row.level, 6) * 14, paddingVertical: 8 }}
        onPress={() => {
          for (const id of row.path.slice(0, -1)) {
            if (findTopicInSheet(sheet, id)?.topic.collapsed) dispatch(toggleCollapseCommand(id));
          }
          state.select([row.id]); focus(n => n + 1); close();
        }}>
        <Text numberOfLines={2} style={[s.body, { color: row.id === active ? accent : ink }]}>{row.title || t.untitled}</Text>
      </Pressable>)}
      {outline.length > shown && <Pressable onPress={() => setShown(v => v + 100)} style={styles.chip}><Text style={s.body}>{t.more}</Text></Pressable>}
    </Panel>}
  </View>;
}
