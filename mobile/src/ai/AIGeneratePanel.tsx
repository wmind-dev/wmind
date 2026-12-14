import type { WmindDocument } from '@/editor/model/types';
import { AIModePanel } from './ModePanel';

export function AIGeneratePanel({ close, create }: { close: () => void; create: (doc: WmindDocument) => void }) {
  return <AIModePanel close={close} create={create} />;
}
