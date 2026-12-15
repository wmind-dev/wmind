import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import type { WmindDocument } from '@/editor/model/types';
import { MapCanvas } from './MapCanvas';
import { sceneFor } from './geometry';
import type { Session } from './library';
import type { LocalVersion } from './localVersions';
import { BrandButton, Button, Panel, useResponsive, useUI, type Icon } from './ui';

const copy = {
  zh: { title: '本机版本', history: '版本历史', cloud: '查看云端版本', empty: '保存更改后，旧版本会留在这里。',
    detail: '这些版本仅保存在本机，不上传到服务器。', next: '下一页', prev: '上一页', view: '只读预览', failure: '无法读取本机版本。',
    choose: '恢复本机版本', confirm: '恢复后会把当前导图保留为新历史；可在编辑器撤销。已绑定的导图仍按原有同步设置同步当前版本。',
    cancel: '取消', conflict: '导图已变化或写入失败。原图未覆盖，请重新打开版本历史。', list: '返回版本列表',
    done: '本机版本已恢复。', numbered: '修订', retention: '版本保留上限' },
  en: { title: 'Local versions', history: 'Version history', cloud: 'View cloud versions', empty: 'Older versions appear here after you save changes.',
    detail: 'These versions stay on this device. They are not uploaded.', next: 'Next page', prev: 'Previous page', view: 'Read-only preview',
    failure: 'Could not read local versions.', choose: 'Restore local version',
    confirm: 'The current map becomes a historical version and you can undo the restore in the editor. Existing sync settings still apply to the current map.',
    cancel: 'Cancel', conflict: 'The map changed or could not be saved. The original was not overwritten. Reopen version history.',
    list: 'Back to version list', done: 'Local version restored.', numbered: 'Revision', retention: 'Version retention limit' },
} as const;

function Action({ label, icon, run, testID }: { label: string; icon: Icon; run: () => void; testID?: string }) {
  const { colors, s } = useUI();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} testID={testID} onPress={run}
    style={({ pressed }) => [s.row, { padding: 9, minHeight: 44, gap: 7, borderRadius: 14,
      backgroundColor: pressed ? colors.pressed : colors.field }]}>
    <Feather name={icon} size={17} color={colors.accent} /><Text style={[s.small, { flexShrink: 1 }]}>{label}</Text>
  </Pressable>;
}

export function LocalHistory({ session, close, cloud }: { session: Session; close: () => void; cloud: () => void }) {
  const { s, lang } = useUI();
  const { height } = useResponsive();
  const t = copy[lang];
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<ReturnType<Session['localVersions']> | undefined>(() => {
    try { return session.localVersions(); } catch { return undefined; }
  });
  const [preview, setPreview] = useState<{ doc: WmindDocument; sheet: number }>();
  const [ask, askRestore] = useState<{ revision: LocalVersion; editorRev: number; dbRev: number }>();
  const [message, notify] = useState('');
  const [switching, switchToCloud] = useState(false);
  function list(next: number) {
    try { setRows(session.localVersions(next)); setPage(next); }
    catch { notify(t.failure); }
  }
  function show(row: LocalVersion) {
    try { setPreview({ doc: session.readLocalVersion(row.rev), sheet: 0 }); notify(''); }
    catch { notify(t.failure); }
  }
  function restore() {
    if (!ask) return;
    try {
      session.restoreLocalVersion(ask.revision.rev, ask.editorRev, ask.dbRev);
      askRestore(undefined); setPreview(undefined); list(1); notify(t.done);
    } catch { askRestore(undefined); notify(t.conflict); }
  }
  const sheet = preview?.doc.sheets[preview.sheet];
  const theme = preview?.doc.theme;
  const scene = useMemo(() => sheet && theme ? sceneFor(sheet, theme) : null, [sheet, theme]);
  return <Panel title={t.title} close={close} visible={!switching} canClose={() => !switching} onDismiss={() => { if (switching) cloud(); }}>
    <Text style={s.small}>{t.detail}</Text>
    {!!message && <Text accessibilityLiveRegion="polite" style={s.body}>{message}</Text>}
    {preview && sheet && scene ? <>
      <Action label={t.list} icon="arrow-left" run={() => setPreview(undefined)} />
      <Text style={s.body}>{t.view} · {sheet.title}</Text>
      <View style={[s.row, { gap: 8 }]}>
        <Button icon="chevron-left" label={t.prev} disabled={preview.sheet === 0} action={() => setPreview({ ...preview, sheet: preview.sheet - 1 })} />
        <Text style={s.small}>{preview.sheet + 1}/{preview.doc.sheets.length}</Text>
        <Button icon="chevron-right" label={t.next} disabled={preview.sheet + 1 === preview.doc.sheets.length}
          action={() => setPreview({ ...preview, sheet: preview.sheet + 1 })} />
      </View>
      <View style={{ height: Math.min(420, height * 0.45), overflow: 'hidden' }} pointerEvents="none">
        <MapCanvas key={sheet.id} scene={scene} sheet={sheet} selected={[]} reading fitKey={0} focusKey={0}
          movable={false} onMove={() => {}} onSelect={() => {}} />
      </View>
    </> : ask ? <>
      <Text style={s.body}>{ask.revision.title} · {t.numbered} {ask.revision.rev}</Text>
      <Text style={s.body}>{t.confirm}</Text>
      <BrandButton testID="local-history-confirm" label={t.choose} action={restore} icon="rotate-ccw" />
      <Action label={t.cancel} run={() => askRestore(undefined)} icon="x" />
    </> : <>
      <Action label={t.cloud} icon="cloud" testID="history-cloud" run={() => switchToCloud(true)} />
      {!rows ? <Text accessibilityRole="alert" style={s.body}>{t.failure}</Text> : <>
        <Text style={s.small}>{t.retention}: {rows.retention}</Text>
        {!rows.items.length && <Text style={s.small}>{t.empty}</Text>}
        {rows.items.map((item, index) => <View key={item.rev} style={[s.card, { gap: 6 }]}>
          <Text style={s.body}>{item.title}</Text>
          <Text style={s.small}>{new Date(item.updated).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US')}
            {' · '}{t.numbered} {item.rev}</Text>
          <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
            <Action testID={'local-history-preview-' + index} label={t.view} icon="eye" run={() => show(item)} />
            <Action testID={'local-history-restore-' + index} label={t.choose} icon="rotate-ccw" run={() => {
              notify('');
              if (rows.currentRev == null) { notify(t.conflict); return; }
              askRestore({ revision: item, dbRev: rows.currentRev, editorRev: session.store.getState().revision });
            }} />
          </View>
        </View>)}
        <View style={s.row}>
          <Button label={t.prev} icon="chevron-left" disabled={page <= 1} action={() => list(page - 1)} />
          <Text style={s.body}>{page}</Text>
          <Button label={t.next} icon="chevron-right" disabled={!rows.more} action={() => list(page + 1)} />
        </View>
      </>}
    </>}
  </Panel>;
}
export const localHistoryLabel = (lang: 'zh' | 'en') => copy[lang].history;
