import type { WmindDocument } from '@/editor/model/types';
import { CloudAI } from '../Cloud';

export function AIGeneratePanel({ close, create }: { close: () => void; create: (doc: WmindDocument) => void }) {
  return <CloudAI aiEntry="ai" close={close} create={create} />;
}
