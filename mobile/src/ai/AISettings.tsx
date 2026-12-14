import { CloudAI } from '../Cloud';

export function AISettings({ close }: { close: () => void }) {
  return <CloudAI aiEntry="aiSettings" close={close} />;
}
