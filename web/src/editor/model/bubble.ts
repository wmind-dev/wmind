import { createSheet, createTopic } from './create';
import type { Sheet } from './types';

export function isBubbleSheet(sheet: Sheet): boolean {
  return sheet.extensions?.some((entry) => typeof entry === 'object' && entry !== null
    && 'type' in entry && entry.type === 'wmind.bubble' && 'version' in entry && entry.version === 1) ?? false;
}

/** 使用标准主题树。旧版忽略扩展时仍能打开全部内容。 */
export function createBubbleSheet(title: string, center: string, labels: readonly string[]): Sheet {
  const sheet = createSheet({ title, rootTitle: center });
  sheet.extensions.push({ type: 'wmind.bubble', version: 1 });
  sheet.topicShape = 'circle';
  // 默认配色的中心填充与画布同色，需要可见的圆周。
  sheet.rootTopic.style = { borderWidth: 2, borderColor: '#536788', borderStyle: 'solid' };
  sheet.rootTopic.children.attached = labels.map((title) => createTopic({ title }));
  return sheet;
}
