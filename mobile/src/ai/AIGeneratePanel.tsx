import type { WmindDocument } from '@/editor/model/types';
import { CloudAI } from '../Cloud';
import { useUI } from '../ui';
import { LocalPanel } from './LocalPanel';

export function AIGeneratePanel({ close, create }: { close: () => void; create: (doc: WmindDocument) => boolean }) {
  const { aiMode } = useUI();
  if (aiMode === 'server') return <CloudAI aiEntry="ai" close={close} create={create} />;
  return <LocalPanel isNew close={close} save={doc => {
    const saved = create(doc);
    if (saved) close();
    return saved;
  }} />;
}
