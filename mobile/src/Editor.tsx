import { MapHistory } from './cloud/MapHistory';
import { LocalHistory, localHistoryLabel } from './LocalHistory';
import { EditorMaterial, useEditorMaterial } from './EditorMaterial';
import { useMemo, useState } from 'react';
import { GlassAlert as Alert, useResponsive } from './ui';
import { ScrollView, Pressable, TextInput, StyleSheet, Text, View } from 'react-native';
import { useStore } from 'zustand';
import Feather from '@expo/vector-icons/Feather';
import { canRedo, canUndo } from '@/editor/store/editor-store';
import { addChildCommand, addSiblingCommand, addFloatingTopicCommand, moveTopicsCommand,
  removeTopicsCommand, renameTopicCommand, toggleCollapseCommand } from '@/editor/commands/topic';
import { changeStructureCommand, changeTitleCommand } from '@/editor/commands/document';
import { addSheetCommand, removeSheetCommand, renameSheetCommand } from '@/editor/commands/sheet';
import { addFlowNodeCommand } from '@/editor/commands/flowchart';
import { addRelationshipCommand } from '@/editor/commands/annotation';
import { applyThemeCommand } from '@/editor/commands/style';
import { isFlowchart, type FlowShape } from '@/editor/model/flowchart';
import { isBubbleSheet } from '@/editor/model/bubble';
import { countNodes, findTopic, findTopicInSheet, sheetById, walkSheet } from '@/editor/model/traverse';
import { newSheetId } from '@/editor/model/ids';
import type { StructureClass } from '@/editor/model/types';
import { BUILTIN_PALETTES, themeFromPalette } from '@/editor/theme/palettes';
import { copyBranches, pasteBranches } from './editorClipboard';
import { Annotations } from './EditorAnnotations';
import { dropCommand, type AnnotationTarget, type Tap } from './editorInteraction';
import { problem } from './editorContent';
import { updateContentCommand } from '@/editor/commands/content';
import { InsertPanel, type InsertMode } from './EditorInsert';
import { MapCanvas } from './MapCanvas';
import type { Session } from './library';
import { maxDepth, maxSheets, maxTopics } from './documents';
import { sceneFor } from './geometry';
import { message } from './files';
import { ExportButton } from './ExportButton';
import { ExportPreview, type PreviewSession } from './ExportPreview';
import { editorStrings, shared } from './editorStrings';
import { CanvasShape, Choices, FormatPanel, Chip, Wrap } from './EditorStyle';
import { Button, confirmRemoval, Panel, Prompt, useUI, Tool, type Request } from './ui';

const structures: StructureClass[] = ['mindmap','logic-right','logic-left','org-chart','tree-right','timeline','fishbone','brace','tree-table'];
const shapes: FlowShape[] = ['rect','diamond','capsule','parallelogram'];
import { Assistant } from './ai/Assistant';
import { chatCopy } from './ai/chatCopy';

const styles = StyleSheet.create({
  top: { paddingHorizontal: 4, paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth },
  overlay: { position: 'absolute', right: 14, bottom: 14, borderRadius: 20 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 8 },
  chip: { borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16 },
});

export function Editor({ session, back }: { session: Session; back: () => void }) {
  const material = useEditorMaterial();
  const { lang, colors, s } = useUI();
  const { wide, compact, widthLimit, width } = useResponsive();
  const { ink, dim, red, accent } = colors;
  const t = editorStrings[lang];
  const state = useStore(session.store);
  const { doc, sheetId, selection, save, dispatch, setSheet } = state;
  const sheet = sheetById(doc, sheetId);
  const root = sheet.rootTopic.id;
  const found = findTopicInSheet(sheet, selection[0] || root) ?? findTopicInSheet(sheet, root)!;
  const topic = found.topic;
  const flow = isFlowchart(sheet);
  const bubble = isBubbleSheet(sheet);
  const scene = useMemo(() => sceneFor(sheet, doc.theme), [sheet, doc.theme]);
  const [assistant, showAssistant] = useState(false);
  const [history, showHistory] = useState<'local' | 'cloud' | null>(null);
  const [request, prompt] = useState<Request | null>(null);
  const [exportPreview, showExportPreview] = useState<PreviewSession | null>(null);
  const [panel, show] = useState<'sheets' | 'flow' | 'theme' | 'links' | 'outline' | 'format' | null>(null);
  const [fitKey, fit] = useState(0);
  const [focusKey, focus] = useState(0);
  const [link, linking] = useState<string | null>(null);
  const [insert, openInsert] = useState<InsertMode | null>(null);
  const [clipboard, setClipboard] = useState<string>();
  const [multi, setMulti] = useState(false);
  const [annotation, setAnnotation] = useState<AnnotationTarget>();
  function annotate(item?: AnnotationTarget) {
    setAnnotation(item); linking(null); show('links');
  }
  const [reading, read] = useState(false);
  const [filter, setFilter] = useState('');
  const [shown, setShown] = useState(100);
  const outline = useMemo(() => {
    if (panel !== 'outline') return [];
    const rows: { id: string; title: string; level: number; path: string[] }[] = [];
    walkSheet(sheet, (t, ctx) => {
      if ([t.title,...t.labels,t.notes.plain].some(value => value.toLowerCase().includes(filter.toLowerCase()))) rows.push({ id: t.id, title: t.title, level: ctx.depth, path: ctx.path });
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
  function choose(target: Tap | null, edit = false) {
    if (session.store.getState().doc !== doc) return;
    if (!target) { linking(null); state.clearSelection(); return; }
    const { id, kind } = target;
    if (kind === 'relationship' || kind === 'boundary') {
      if (!reading && !multi && !link) annotate({kind,id});
      return;
    }
    if (link && !reading) {
      if (id !== link) dispatch(addRelationshipCommand({ fromId:link, toId:id }));
      linking(null); return;
    }
    if (multi && !reading) { state.toggleSelect(id); return; }
    state.select([id]);
    if (kind === 'summary') { if (edit && !reading) annotate({kind,id}); return; }
    const selected = findTopicInSheet(sheet,id)?.topic;
    if (!selected) return;
    if (kind === 'image' && !edit) openInsert('image');
    else if (kind === 'entry' && !edit) {
      const hasNote = !!(selected.notes.plain || selected.notes.html);
      const hasLink = !!(selected.href || selected.content?.localLink);
      openInsert(hasNote && hasLink ? 'menu' : hasNote ? 'note' : selected.content?.localLink ? 'attachment' : 'link');
    } else if (!reading) {
      if (kind === 'todo' && !edit) {
        try { dispatch(updateContentCommand([id],{content:{todo:!selected.content?.todo}})); }
        catch(err) { Alert.alert(t.failed,problem(err,lang)); }
      } else if (kind === 'expand') dispatch(toggleCollapseCommand(id));
      else if (edit) rename(id);
    }
  }
  function stopModes() { linking(null); setMulti(false); }
  const visibility = () => { stopModes(); read(!reading); };
  const topicIndex = useMemo(() => {
    const index = new Map<string, typeof topic>();
    walkSheet(sheet, item => {index.set(item.id,item);});
    return index;
  }, [sheet]);
  const selectedTopics = selection.map(id => topicIndex.get(id)).filter(item => item !== undefined);
  const editable = !!selection.length && selectedTopics.length === selection.length;
  function jump(id: string) {
    const target = findTopic(doc, id);
    if (!target) return;
    openInsert(null); close(); stopModes();
    if (target.sheet.id !== sheetId) setSheet(target.sheet.id);
    if (!reading) for (const parent of target.path.slice(0,-1)) {
      if (findTopicInSheet(target.sheet,parent)?.topic.collapsed) dispatch(toggleCollapseCommand(parent));
    }
    state.select([id]); focus(n => n + 1);
  }
  const active = selection[0] ?? '';
  const summary = selection.length === 1 && scene.annotations.summaries.some(a => a.id === active);
  const single = !selection.length || (selection.length === 1 && editable);
  const movable = editable && !selection.includes(root) && !reading && !link;
  const removable = !!selection.length && !selection.includes(root);
  const reorder = editable && single && !!found.parent && !found.isFloating;
  function shift(by: number) {
    if (reorder) dispatch(moveTopicsCommand([topic.id],found.parent!.id,found.index+by));
    openInsert(null);
  }
  const hideEditor = !!exportPreview || assistant;
  const sheetName = flow ? t.flow : bubble ? t.bubble : t[sheet.structure];

  return <View style={{ flex: 1 }}>
    {/* Keep editor state mounted, but not its native descendants in the visible hierarchy. */}
    <View collapsable={false} style={{ flex: 1, display: hideEditor ? 'none' : 'flex' }}
      accessibilityElementsHidden={hideEditor}
      importantForAccessibility={hideEditor ? 'no-hide-descendants' : 'auto'} pointerEvents={hideEditor ? 'none' : 'auto'}>
    {!reading && <View style={[s.glass, material, s.row, styles.top, { borderRadius: 20, marginHorizontal: 8, marginBottom: 5 }]}>
      <EditorMaterial radius={20} />
      <Button testID="editor-back" label={t.back} icon="chevron-left" action={back} />
      <Pressable accessibilityRole="button" style={{ flex: 1 }} onPress={() =>
        ask({ label: t.rename, initial: doc.title, submit: title => dispatch(changeTitleCommand(title)) })}>
        <Text style={[s.body, { fontWeight: '700' }]} numberOfLines={1}>{doc.title}</Text>
        <Text style={[s.small, { color: save.status === 'error' ? red : dim }]} numberOfLines={1}>
          {save.status === 'error' ? t.unsaved : t.saved} · {sheetName}
        </Text>
      </Pressable>
      <Button label={t.undo} icon="rotate-ccw" disabled={!canUndo(state)} action={() => {stopModes(); state.undo();}} />
      <Button label={t.redo} icon="rotate-cw" disabled={!canRedo(state)} action={() => {stopModes(); state.redo();}} />
      <Button testID="editor-ai" label={chatCopy[lang].title} icon="zap" action={() => { stopModes(); showAssistant(true); }} />
      <Button testID="editor-history" label={localHistoryLabel(lang)} icon="clock" action={() => { stopModes(); showHistory('local'); }} />
      <ExportButton doc={doc} sheetId={sheetId} onPreview={showExportPreview} />
    </View>}
    {save.status === 'error' && <Pressable style={{ backgroundColor: colors.tint, padding: 12 }} onPress={session.save}>
      <Text style={{ color: red }}>{message(save.error, lang)} · {t.retry}</Text>
    </Pressable>}
    <View style={{ flex: 1 }}>
      <MapCanvas key={sheet.id} sheet={sheet} scene={scene} selected={selection} reading={reading}
        fitKey={fitKey} focusKey={focusKey} onSelect={choose} movable={movable} onMove={drag => {
          if (!movable || session.store.getState().doc !== doc || session.store.getState().selection !== selection) return;
          const cmd = dropCommand(scene,sheet,selection,drag);
          if (cmd) {
            try { dispatch(cmd); } catch(err) { Alert.alert(t.failed,problem(err,lang)); }
          }
        }} />
      <View style={[s.glass, material, styles.overlay]}>
        <EditorMaterial radius={20} />
        {!reading && <Button testID="editor-select" icon="check-square" color={multi ? accent : ink}
          label={multi ? t.finish : t.select} action={() => { linking(null); setMulti(!multi); }} />}
        <Button testID="editor-fit" icon="maximize" label={t.fit} action={() => fit(n => n + 1)} />
        <Button icon={reading ? 'edit-2' : 'eye'} label={reading ? t.editMap : t.read} action={visibility} />
      </View>
      {multi && !link && !reading && <Pressable style={[styles.chip, s.glass, {position:'absolute', left:10, top:10, maxWidth:'80%'}]}
        onPress={() => setMulti(false)}><Text style={[s.small,{color:accent}]}>{t.selectHint} · {selection.length} · {t.apply}</Text></Pressable>}
      {link && <Pressable style={[styles.chip, { position: 'absolute', left: 10, top: 10, backgroundColor: colors.brand }]}
        onPress={() => linking(null)}><Text style={{ color: 'white' }}>{t.connectTo}</Text></Pressable>}
    </View>
    {!reading && <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow:0, flexShrink:0 }}
      contentContainerStyle={{flexGrow:1, justifyContent:'center'}}>
      <View style={[s.glass, material, {width:Math.max(280,Math.min(widthLimit,width)-12), maxWidth:width >= 280 ? '100%' : undefined,
        flexDirection:wide ? 'row' : 'column', alignItems:wide ? 'center' : 'stretch', marginVertical: 6 }]}>
      <EditorMaterial radius={24} />
      <View style={[s.row, styles.footer, { borderTopWidth:0 }, wide && { width:'40%' }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t.sheet} onPress={() => { stopModes(); show('sheets'); }} style={[s.row, { flex: 1, gap: 7, height: 44 }]}>
          <Feather name="layers" size={18} color={accent} />
          <Text style={[s.small, { color: accent, flexShrink: 1 }]} numberOfLines={1}>{sheet.title} · {doc.sheets.length}</Text>
          {!compact && <Feather name="chevron-down" size={14} color={accent} />}
        </Pressable>
        <Button testID="editor-format" label={t.format} icon="type" disabled={!editable} action={() => show('format')} />
        <Button testID="editor-outline" label={t.outline} icon="search" action={() => { setFilter(''); setShown(100); show('outline'); }} />
        <Button label={t.links} icon="link-2" action={() => annotate()} />
        <Button label={t.theme} icon="sliders" action={() => show('theme')} />
      </View>
      <View style={[s.row, styles.footer, wide && {flex:1,borderTopWidth:0}]}>
        {flow ? <>
          <Tool label={t.next} icon="git-pull-request" color={accent} disabled={limit || !single} action={() => show('flow')} />
          <Tool label={t.connect} icon="corner-down-right" disabled={!single && !summary} action={() => linking(active || root)} />
        </> : <>
          <Tool testID="editor-add-child" label={t.child} icon="git-branch" color={accent} disabled={!single || limit || found.depth >= maxDepth} action={() => add()} />
          <Tool label={t.sibling} icon="list" disabled={!single || limit || topic.id === root} action={() => add(true)} />
        </>}
        <Tool label={t.insert} icon="plus" testID="editor-insert" color={accent} action={() => openInsert('menu')} />
        <Tool label={t.edit} icon="edit-3" disabled={!single && !summary} action={() => summary ? annotate({kind:'summary',id:active}) : rename(topic.id)} />
        {!flow && <Tool label={topic.collapsed ? t.expand : t.collapse} icon={topic.collapsed ? 'plus-circle' : 'minus-circle'}
          disabled={!single || !topic.children.attached.length} action={() => dispatch(toggleCollapseCommand(topic.id))} />}
        <Tool label={t.remove} icon="trash-2" color={red} disabled={!removable}
          action={() => confirmRemoval(t.removeTopics, t.removeHint,
            () => {stopModes(); dispatch(removeTopicsCommand(selection));}, lang)} />
      </View>
      </View>
    </ScrollView>}
    {history === 'local' && <LocalHistory session={session} close={() => showHistory(null)} cloud={() => showHistory('cloud')} />}
    {history === 'cloud' && <MapHistory session={session} close={() => showHistory(null)} />}
    {insert && <InsertPanel session={session} topics={editable ? selectedTopics : []} initial={insert}
      readOnly={reading} jump={jump} close={() => openInsert(null)} actions={<Wrap>
        <Chip label={t.select} icon="check-square" onPress={() => {openInsert(null); setMulti(true);}} />
        <Chip label={t.links} icon="link-2" onPress={() => {openInsert(null); annotate();}} />
        <Chip label={t.copy} icon="copy" disabled={!editable} onPress={() => {
          setClipboard(copyBranches(sheet,selection)); stopModes(); openInsert(null);
        }} />
        <Chip label={t.paste} icon="clipboard" disabled={!clipboard || !editable || selection.length !== 1 || limit} onPress={() => {
          if (!clipboard) return;
          try {
            dispatch(pasteBranches(active,clipboard)); stopModes(); openInsert(null); focus(n => n+1);
          } catch (err) { Alert.alert(t.failed,problem(err,lang)); }
        }} />
        <Chip label={t.addFloat} icon="move" disabled={limit} onPress={() => {
          openInsert(null); stopModes();
          ask({label:t.addFloat,multiline:true,submit:title => {
            dispatch(addFloatingTopicCommand(title)); state.setEditing(null); focus(n => n+1);
          }});
        }} />
        {reorder && <>
          <Chip label={t.moveUp} icon="arrow-up" disabled={found.index === 0} onPress={() => shift(-1)} />
          <Chip label={t.moveDown} icon="arrow-down" disabled={found.index === found.parent!.children.attached.length-1} onPress={() => shift(1)} />
        </>}
      </Wrap>} />}
    {panel === 'format' && editable && scene.layout.styles.has(active) && <FormatPanel ids={selection}
      computed={scene.layout.styles.get(active)!} flow={flow} lockedShape={!!sheet.topicShape || bubble}
      canBranch={!flow && !selection.includes(root) && selectedTopics.every(item => scene.layout.edges.some(e => e.childId === item.id))} dispatch={dispatch} close={close} />}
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
    {panel === 'links' && <Annotations state={state} sheet={sheet} initial={annotation} topicsOnly={editable}
      close={close} start={id => { setMulti(false); linking(id); }} />}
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
        onPress={() => jump(row.id)}>
        <Text numberOfLines={2} style={[s.body, { color: row.id === active ? accent : ink }]}>{row.title || t.untitled}</Text>
      </Pressable>)}
      {outline.length > shown && <Pressable onPress={() => setShown(v => v + 100)} style={styles.chip}><Text style={s.body}>{t.more}</Text></Pressable>}
    </Panel>}
    </View>
    {assistant && <Assistant session={session} close={() => showAssistant(false)} />}
    {exportPreview && <ExportPreview {...exportPreview} />}
  </View>;
}
