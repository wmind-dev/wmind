import { useState } from 'react';
import { GlassAlert as Alert } from './ui';
import { Linking, Pressable, Text, TextInput, View } from 'react-native';
import { updateContentCommand, type ContentPatch } from '@/editor/commands/content';
import { clearMarkersCommand, toggleMarkerCommand } from '@/editor/commands/marker';
import { MARKER_GROUPS } from '@/editor/import/markers';
import { STICKERS, ILLUSTRATIONS } from '@/editor/model/insert-artwork';
import { findTopic, walkSheet } from '@/editor/model/traverse';
import type { Topic, WmindDocument } from '@/editor/model/types';
import type { Session } from './library';
import { externalHref, noteText, parseLabels, problem, validTask } from './editorContent';
import { editorStrings, shared } from './editorStrings';
import { BrandButton, type Icon, Panel, useUI } from './ui';
import { Choices, Chip, Wrap } from './EditorStyle';
import { MediaEditor } from './EditorMedia';

const tools = {
  note:'file-text', link:'link', label:'tag', todo:'check-square', task:'calendar', marker:'flag',
  image:'image', attachment:'paperclip', sticker:'smile', illustration:'sun',
} satisfies Record<string, Icon>;
export type InsertMode = keyof typeof tools | 'menu';
type Save = (patch: ContentPatch) => boolean;

function Task({ topic, save }: { topic: Topic; save: Save }) {
  const { s, colors, lang } = useUI();
  const t = editorStrings[lang];
  const task = topic.content?.task;
  const [priority, setPriority] = useState(task?.priority ?? 0);
  const [progress, setProgress] = useState(String(task?.progress ?? 0));
  const [assignee, setAssignee] = useState(task?.assignee ?? '');
  const [start, setStart] = useState(task?.start ?? '');
  const [due, setDue] = useState(task?.due ?? '');
  const field = (key: string, value: string, onChangeText: (v: string) => void, date = false) => {
    const label = shared(lang,'content.' + key);
    return <>
      <Text style={s.small}>{label}</Text>
      <TextInput accessibilityLabel={label} style={s.input} value={value} onChangeText={onChangeText}
        keyboardType={key === 'progress' ? 'number-pad' : 'default'} placeholderTextColor={colors.dim}
        placeholder={date ? t.date : label} maxLength={date ? 10 : key === 'progress' ? 3 : 100} />
    </>;
  };
  return <>
    {field('assignee',assignee,setAssignee)}
    {field('progress',progress,setProgress)}
    <Choices title={shared(lang,'content.priority')} value={priority} items={[0,1,2,3,4,5]} choose={setPriority}
      label={v => v ? 'P' + v : shared(lang,'content.none')} />
    {field('start',start,setStart,true)}
    {field('due',due,setDue,true)}
    <BrandButton label={t.apply} action={() => {
      try { save({content:{task:validTask(progress,priority,assignee,start,due)}}); }
      catch (err) { Alert.alert(t.failed,problem(err,lang)); }
    }} />
    {task && <Wrap><Chip label={t.remove} icon="trash-2" onPress={() => save({content:{task:undefined}})} /></Wrap>}
  </>;
}

function TopicLink({ doc, id, save }: { doc: WmindDocument; id: string; save: Save }) {
  const { s, colors, lang } = useUI();
  const [filter, setFilter] = useState('');
  const [limit, more] = useState(60);
  const rows: { id: string; title: string; sheet: string }[] = [];
  for (const sheet of doc.sheets) walkSheet(sheet, topic => {
    if (topic.id !== id && topic.title.toLowerCase().includes(filter.toLowerCase())) rows.push({ id:topic.id, title:topic.title, sheet:sheet.title });
  });
  const t = editorStrings[lang];
  return <>
    <TextInput value={filter} onChangeText={setFilter} placeholder={t.selectTopic} placeholderTextColor={colors.dim} style={s.input} />
    {rows.slice(0,limit).map(row => <Pressable key={row.id} accessibilityRole="button" style={{ minHeight:46 }}
      onPress={() => save({ href:'xmind:#' + row.id, content:{localLink:undefined} })}>
      <Text numberOfLines={1} style={s.body}>{row.title || t.untitled}</Text><Text style={s.small}>{row.sheet}</Text>
    </Pressable>)}
    {!rows.length && <Text style={s.small}>{t.empty}</Text>}
    {rows.length > limit && <Chip label={t.more} onPress={() => more(n => n + 60)} />}
  </>;
}

function TextEditor({ mode, topic, doc, save, jump, readOnly }: {
  mode: 'note'|'link'|'label'; topic: Topic; doc: WmindDocument; save: Save; jump: (id: string) => void; readOnly: boolean;
}) {
  const { lang, s, colors } = useUI();
  const t = editorStrings[lang];
  const internal = mode === 'link' && topic.href.startsWith('xmind:#');
  const [pickTopic, pick] = useState(false);
  const [text, setText] = useState(() => mode === 'note' ? noteText(topic.notes) : mode === 'label' ? topic.labels.join('\n') : internal ? '' : topic.href);
  const label = shared(lang, 'content.' + (mode === 'link' ? 'url' : mode));
  const link = mode === 'link';
  const href = internal && !text ? topic.href : text.trim();
  const open = async () => {
    try {
      if (href.startsWith('xmind:#')) {
        const target = findTopic(doc,href.slice(7));
        if (!target) throw Error('target');
        jump(target.topic.id);
      } else await Linking.openURL(externalHref(href));
    } catch { Alert.alert(t.failed,t.linkError); }
  };
  return <>
    {mode === 'label' && <Text style={s.small}>{shared(lang,'content.labelsHint')}</Text>}
    {link && topic.content?.localLink && !readOnly && <Text style={s.small}>{t.switchLink}</Text>}
    {link && internal && <Text style={s.body}>{findTopic(doc,topic.href.slice(7))?.topic.title ?? t.untitled}</Text>}
    {link && !readOnly && <Choices items={['web','topic'] as const} value={pickTopic ? 'topic' : 'web'}
      label={key => shared(lang,'content.' + key)} choose={v => pick(v === 'topic')} />}
    {link && pickTopic ? <TopicLink doc={doc} id={topic.id} save={save} /> : <>
      {readOnly ? <Text selectable style={s.body}>{text}</Text> :
        <TextInput accessibilityLabel={label} testID="editor-content-input" value={text} onChangeText={setText}
          autoCapitalize={link ? 'none' : 'sentences'} placeholder={label} placeholderTextColor={colors.dim}
          keyboardType={link ? 'url' : 'default'} autoCorrect={!link} multiline={!link} maxLength={link ? 2048 : 50_000}
          style={[s.input, !link && {minHeight:140, maxHeight:280, textAlignVertical:'top'}]} />}
      {link && !!href && <Wrap><Chip label={t.open} icon="external-link" onPress={() => void open()} /></Wrap>}
      {!readOnly && <BrandButton label={t.apply} testID="editor-content-save" disabled={internal && !text.trim()} action={() => {
        try {
          if (mode === 'note') save(text === noteText(topic.notes) ? {} : {notes:{plain:text, html:''}});
          else if (mode === 'label') save({labels:parseLabels(text)});
          else save({href:text.trim() ? externalHref(text.trim()) : '', content:{localLink:undefined}});
        } catch (err) { Alert.alert(t.failed, problem(err,lang)); }
      }} />}
      {link && topic.href && !readOnly && <Wrap><Chip label={t.remove} icon="trash-2" onPress={() => save({href:''})} /></Wrap>}
    </>}
  </>;
}

export function InsertPanel({ session, topics, initial, jump, close, readOnly, actions }: {
  session: Session; topics: Topic[]; initial: InsertMode; jump: (id:string) => void; close: () => void;
  readOnly: boolean; actions?: React.ReactNode;
}) {
  const { s, lang } = useUI();
  const [mode, setMode] = useState(initial);
  const t = editorStrings[lang];
  const state = session.store.getState();
  const ids = topics.map(topic => topic.id);
  const single = ids.length === 1;
  const topic = topics[0];
  const label = (key: InsertMode) => key === 'menu' ? t.insert : key === 'marker' ? t.marker : shared(lang,'content.' + key);
  function apply(patch: ContentPatch) {
    if (!topics.length || readOnly) return false;
    try {
      const current = session.store.getState();
      if (current.doc !== state.doc || current.sheetId !== state.sheetId || current.selection !== state.selection) throw Error('sheet-changed');
      current.dispatch(updateContentCommand(ids,patch));
      return true;
    } catch (err) { Alert.alert(t.failed, problem(err,lang)); return false; }
  }
  const save: Save = patch => { if (apply(patch)) { close(); return true; } return false; };
  return <Panel title={label(mode) + (topics.length > 1 ? ' · ' + topics.length : '')} close={close}>
    {mode === 'menu' && <>
      {!readOnly && !topics.length && <Text style={s.small}>{shared(lang, state.selection.length ? 'content.reason.topics' : 'content.reason.selection')}</Text>}
      <Wrap>{(Object.keys(tools) as (keyof typeof tools)[]).filter(key => !readOnly || key === 'note' || key === 'link' && !!topic.href || key === 'attachment' && !!topic.content?.localLink).map(key => <Chip key={key}
        testID={'editor-insert-' + key} icon={tools[key]} label={label(key)}
        disabled={!topics.length || (!single && !['label','marker','todo','sticker','illustration'].includes(key))}
        onPress={() => setMode(key)} />)}</Wrap>
      {!readOnly && actions}
    </>}
    {single && (mode === 'image' || mode === 'attachment') &&
      <MediaEditor topic={topic} image={mode === 'image'} apply={apply} readOnly={readOnly} />}
    {topic && (mode === 'note' || mode === 'label' || mode === 'link') && <TextEditor mode={mode} topic={topic}
      doc={state.doc} save={save} jump={jump} readOnly={readOnly} />}
    {single && mode === 'task' && <Task topic={topic} save={save} />}
    {topic && mode === 'todo' && <Wrap>
      <Chip label={t.unchecked} icon="square" active={topics.every(item => item.content?.todo === false)}
        onPress={() => save({content:{todo:false}})} />
      <Chip label={t.checked} icon="check-square" active={topics.every(item => item.content?.todo === true)}
        onPress={() => save({content:{todo:true}})} />
      <Chip label={t.noTodo} icon="trash-2" onPress={() => save({content:{todo:undefined}})} />
    </Wrap>}
    {topic && mode === 'marker' && <>
      {Object.entries(MARKER_GROUPS).map(([group,markers]) => <View key={group} style={{ gap:6 }}>
        <Text style={s.small}>{shared(lang,'marker.group.' + group)}</Text>
        <Wrap>{markers.map(m => <Chip key={m} label={shared(lang,'marker.' + m)}
          active={topics.every(item => item.markers.some(mark => mark.markerId === m))}
          onPress={() => state.dispatch(toggleMarkerCommand(ids,m))} />)}</Wrap>
      </View>)}
      <Chip label={t.clear} icon="trash-2" onPress={() => state.dispatch(clearMarkersCommand(ids))} />
    </>}
    {topic && (mode === 'sticker' || mode === 'illustration') && <Wrap>
      {(mode === 'sticker' ? STICKERS : ILLUSTRATIONS).map(id => <Chip key={id} label={shared(lang,'content.art.' + id)}
        active={topics.every(item => item.content?.[mode] === id)} onPress={() => save({content:{[mode]:id}})} />)}
      <Chip label={t.clear} icon="trash-2" onPress={() => save({content:{[mode]:undefined}})} />
    </Wrap>}
  </Panel>;
}
