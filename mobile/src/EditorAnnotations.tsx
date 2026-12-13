import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { addBoundaryCommand, addRelationshipCommand, addSummaryCommand, annotationTitle, removeAnnotationCommand,
  renameAnnotationCommand, summaryForRange, summaryTarget, updateRelationshipRoutingCommand, updateRelationshipStyleCommand,
  type AnnotationKind } from '@/editor/commands/annotation';
import { relationshipStyle } from '@/editor/layout/annotations';
import { collectBoundaries, collectSummaries, walkSheet } from '@/editor/model/traverse';
import type { EditorState } from '@/editor/store/editor-store';
import type { Sheet } from '@/editor/model/types';
import type { AnnotationTarget } from './editorInteraction';
import { editorStrings, shared } from './editorStrings';
import { Chip, LineStyle, Wrap } from './EditorStyle';
import { BrandButton, Button, confirmRemoval, Panel, useUI } from './ui';

export function Annotations({ state, sheet, initial, close, start, topicsOnly }: {
  state: EditorState; sheet: Sheet; initial?: AnnotationTarget; close: () => void; start: (id: string) => void; topicsOnly: boolean;
}) {
  const { s, lang, colors } = useUI();
  const t = editorStrings[lang];
  const name = (kind: AnnotationKind) => shared(lang,'annotation.' + kind);
  const { dispatch, selection } = state;
  const summaries = collectSummaries(sheet);
  const boundaries = collectBoundaries(sheet);
  const [active, edit] = useState<AnnotationTarget | undefined>(initial);
  const [text, write] = useState(() => initial ? annotationTitle(sheet,initial.kind,initial.id) : '');
  const [limit, more] = useState(60);
  const relation = active?.kind === 'relationship' ? sheet.relationships.find(item => item.id === active.id) : undefined;
  function remove(item: AnnotationTarget) {
    confirmRemoval(t.deleteAnnotation, annotationTitle(sheet,item.kind,item.id) || name(item.kind), () => {
      dispatch(removeAnnotationCommand(item.kind,item.id));
      if (selection.includes(item.id)) state.select(selection.filter(id => id !== item.id));
      if (active) close();
    }, lang);
  }
  if (active) return <Panel title={name(active.kind)} close={close}>
    <TextInput testID="annotation-title" accessibilityLabel={t.title} placeholder={t.addTitle} value={text} onChangeText={write}
      style={s.input} maxLength={2000} placeholderTextColor={colors.dim} />
    <BrandButton label={t.apply} disabled={active.kind === 'boundary' && !text.trim()} action={() => {
      dispatch(renameAnnotationCommand(active.kind, active.id, text)); close();
    }} />
    {relation && <>
      <LineStyle relationship style={relationshipStyle(sheet.themeOverride ?? state.doc.theme,relation.style)}
        patch={patch => dispatch(updateRelationshipStyleCommand(relation.id,patch))} />
      {relation.routing && <Chip label={shared(lang,'annotation.resetRouting')} icon="rotate-ccw"
        onPress={() => dispatch(updateRelationshipRoutingCommand(relation.id,null))} />}
    </>}
    <Chip label={t.remove} icon="trash-2" onPress={() => remove(active)} />
  </Panel>;
  const labels = new Map(summaries.map(item => [item.id,item.title || name('summary')]));
  walkSheet(sheet, topic => { labels.set(topic.id,topic.title || t.untitled); });
  const valid = selection.length > 0 && selection.every(id => labels.has(id));
  const rows = [
    ...summaries.map(item => ({ kind:'summary' as const, id:item.id, title:item.title, hint:item.range.map(id => labels.get(id)).join(' · ') })),
    ...boundaries.map(item => ({ kind:'boundary' as const, id:item.id, title:item.title, hint:item.range.map(id => labels.get(id)).join(' · ') })),
    ...sheet.relationships.map(item => ({ kind:'relationship' as const, id:item.id, title:item.title,
      hint: [labels.get(item.end1Id),labels.get(item.end2Id)].join(' → ') })),
  ];
  function group(kind: 'summary'|'boundary') {
    if (!valid || !topicsOnly) return;
    const existing = kind === 'summary' ? summaryForRange(sheet,selection) : undefined;
    if (existing) { edit({kind,id:existing.id}); write(existing.title); return; }
    if (kind === 'summary') {
      const range = summaryTarget(sheet,selection);
      if (range) dispatch(addSummaryCommand({ ...range, title:name(kind) }));
    } else dispatch(addBoundaryCommand({ range:selection, title:name(kind) }));
    close();
  }
  return <Panel title={t.links} close={close}>
    <Wrap>
      <Chip icon="corner-down-right" label={selection.length === 2 ? t.connectPair : t.connect}
        disabled={!valid || selection.length > 2} onPress={() => {
          if (selection.length === 2) dispatch(addRelationshipCommand({fromId:selection[0],toId:selection[1]}));
          else start(selection[0]);
          close();
        }} />
      <Chip icon="align-right" label={name('summary')} disabled={!topicsOnly} onPress={() => group('summary')} />
      <Chip icon="square" label={name('boundary')} disabled={!topicsOnly} onPress={() => group('boundary')} />
    </Wrap>
    {!valid && <Text style={s.small}>{t.selectTopic}</Text>}
    {rows.slice(0,limit).map(item => <View key={item.kind+item.id} style={s.row}>
      <Pressable accessibilityRole="button" style={{flex:1,minHeight:48}} onPress={() => { write(item.title); edit(item); }}>
        <Text style={s.body} numberOfLines={1}>{item.title || name(item.kind)}</Text>
        <Text style={s.small} numberOfLines={2}>{item.hint}</Text>
      </Pressable>
      <Button icon="trash-2" color={colors.red} label={t.remove} action={() => remove(item)} />
    </View>)}
    {rows.length > limit && <Chip label={t.more} onPress={() => more(n => n+60)} />}
  </Panel>;
}
