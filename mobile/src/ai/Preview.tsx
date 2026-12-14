import { Text, View } from 'react-native';
import type { WmindDocument } from '@/editor/model/types';
import { cloudStrings } from '../cloudStrings';
import { useUI } from '../ui';

export function AIPreview({ doc }: { doc: WmindDocument }) {
  const { s, lang } = useUI();
  return <View style={[s.card, { gap: 6 }]}>
    <Text style={s.label}>{cloudStrings[lang].aiPreview}</Text>
    <Text style={s.h2}>{doc.title}</Text>
    {doc.sheets[0].rootTopic.children.attached.slice(0, 12).map(child =>
      <Text key={child.id} style={s.body}>• {child.title}</Text>)}
  </View>;
}
