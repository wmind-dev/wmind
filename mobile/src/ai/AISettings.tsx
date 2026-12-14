import { AIModePanel } from './ModePanel';

export function AISettings({ close }: { close: () => void }) {
  return <AIModePanel close={close} />;
}
