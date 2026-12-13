import { useEffect, useMemo, useRef, useState } from 'react';
import { GlassAlert as Alert } from './ui';
import { Image, Text, View } from 'react-native';
import { Skia } from '@shopify/react-native-skia';
import { getDocumentAsync } from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { ulid } from '@/editor/model/ids';
import type { Topic, EmbeddedFile } from '@/editor/model/types';
import type { ContentPatch } from '@/editor/commands/content';
import { editorStrings, shared } from './editorStrings';
import { attachment, attachmentBytes, embeddedImage, fileLimit, imageLimit, localRaster, problem, rasterType, safeName } from './editorContent';
import { Button, BrandButton, confirmRemoval, useUI } from './ui';
import { Chip, Choices, Wrap } from './EditorStyle';

function decode(bytes: Uint8Array) {
  rasterType(bytes);
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes));
  if (!image) throw Error('image');
  const width = image.width(), height = image.height();
  if (width * height > 8_000_000 || width > 8192 || height > 8192) throw Error('image');
  return { width, height };
}

async function shareCopy(name: string, data: Uint8Array, title: string) {
  if (!(await isAvailableAsync())) throw Error('share');
  const dir = new Directory(Paths.cache, 'wmind-' + ulid());
  dir.create();
  const file = new File(dir, safeName(name));
  file.create();
  file.write(data);
  await shareAsync(file.uri, { mimeType: 'application/octet-stream', dialogTitle: title });
}

export function MediaEditor({ topic, image, apply, readOnly = false }: {
  topic: Topic; image: boolean; apply: (patch: ContentPatch) => void; readOnly?: boolean;
}) {
  const { lang, s, colors } = useUI();
  const t = editorStrings[lang];
  const [busy, setBusy] = useState(false);
  const [expanded, expand] = useState(false);
  const [broken, fail] = useState(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const files = topic.content?.attachments ?? [];
  const photo = topic.image;
  const preview = useMemo(() => {
    if (!image || !photo) return;
    try {
      const raster = localRaster(photo.src);
      return raster && { ...raster, ...decode(raster.bytes) };
    } catch { return; }
  }, [image, photo?.src]);
  const showError = (error: unknown) => { if (live.current) Alert.alert(t.failed, problem(error, lang)); };
  async function pick() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await getDocumentAsync({ type: image ? 'image/*' : '*/*', multiple: false, copyToCacheDirectory: true });
      if (result.canceled || !live.current) return;
      const picked = result.assets[0];
      const file = new File(picked.uri);
      if (Math.max(picked.size ?? 0, file.size) > (image ? imageLimit : fileLimit)) throw Error(image ? 'image' : 'file-too-large');
      const bytes = await file.bytes();
      if (!live.current) return;
      if (image) {
        const { width, height } = decode(bytes);
        apply({ image: { ...embeddedImage(bytes, width, height), position: photo?.position } });
        fail(false);
      } else {
        apply({ content: { attachments: [...files, attachment(picked.name, bytes)] } });
      }
    } catch (err) { showError(err); }
    finally { if (live.current) setBusy(false); }
  }
  if (image) return <>
    {photo && <>
      {preview && !broken
        ? <Image source={{ uri:photo.src }} accessibilityLabel={t.preview} resizeMode="contain"
            style={{ width:'100%', height:expanded ? 380 : 180 }} onError={() => fail(true)} />
        : <Text style={s.small}>{t.unavailable}</Text>}
      {preview && <Wrap>
        <Chip icon={expanded ? 'minimize' : 'maximize'} label={expanded ? t.collapse : t.preview} onPress={() => expand(!expanded)} />
        <Chip label={t.share} icon="share" onPress={() => void shareCopy('Wmind.' + preview.format, preview.bytes, t.original).catch(showError)} />
      </Wrap>}
      {!readOnly && <>
        <Choices title={t.position} items={['top','bottom','left','right'] as const} value={photo.position ?? 'bottom'}
          label={v => t[v]} choose={position => apply({ image:{ ...photo, position } })} />
        <Choices title={shared(lang, 'panel.style.width')} items={[64,96,144,192,240,320]} value={photo.width}
          choose={width => apply({ image:{ ...photo, width, height: Math.min(4000, Math.max(1,Math.round(photo.height * width / photo.width))) } })} />
        <Wrap><Chip label={t.remove} icon="trash-2" onPress={() => confirmRemoval(t.removeImage, topic.title, () => apply({image:null}), lang)} /></Wrap>
      </>}
    </>}
    {!readOnly && <><Text style={s.small}>{t.imageLimit}</Text>
      <BrandButton testID="editor-pick-image" icon="image" label={photo ? t.replace : t.pick} disabled={busy} action={() => void pick()} /></>}
  </>;
  const row = (file: EmbeddedFile, index: number) => <View key={file.id + index} style={s.row}>
    <View style={{ flex:1 }}>
      <Text style={s.body} numberOfLines={2}>{file.name}</Text>
      <Text style={s.small}>{Math.ceil(file.bytes / 1024)} KiB</Text>
    </View>
    <Button label={t.share} icon="share" action={() => {
      try { void shareCopy(file.name, attachmentBytes(file),t.share).catch(showError); } catch (err) { showError(err); }
    }} />
    {!readOnly && <Button icon="trash-2" color={colors.red} label={t.remove} disabled={busy}
      action={() => confirmRemoval(t.removeFile, file.name, () => apply({content:index === -1
        ? { localLink:undefined } : { attachments:files.filter((_,i) => i !== index) }}), lang)} />}
  </View>;
  return <>
    {topic.content?.localLink && row(topic.content.localLink,-1)}
    {files.map(row)}
    {!readOnly && <><Text style={s.small}>{t.filesLimit}</Text>
      <BrandButton icon="paperclip" label={t.addFile} disabled={busy || files.length >= 100} action={() => void pick()} /></>}
  </>;
}
