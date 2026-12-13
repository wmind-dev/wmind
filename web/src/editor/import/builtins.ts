/**
 * 内置适配器清单。
 *
 * 单独一个文件而不是写进 `index.ts`，是为了让「注册了什么」一眼可见，也避免
 * `import` 顶层产生副作用（`index.ts` 被任何模块引入都会跑一遍注册）。
 *
 * 新增格式时在这里加一行，`importRegistry` 与文件选择框的 `accept` 会自动跟上。
 */

import { kityMinderAdapter } from './interchange/kityminder';
import { mindMupAdapter } from './interchange/mindmup';
import { freeMindAdapter, mindManagerAdapter } from './interchange/xml-maps';
import { createImportRegistry, type ImportRegistry } from './registry';
import { markdownAdapter, opmlAdapter } from './text-adapters';
import type { ImportAdapter } from './types';
import { xmindAdapter } from './xmind';

// 分数相同时优先结构化格式，避免损坏的第三方文件被当作 Markdown 导入。
export const BUILTIN_ADAPTERS: readonly ImportAdapter[] = [
  xmindAdapter, freeMindAdapter, mindManagerAdapter, mindMupAdapter, kityMinderAdapter, opmlAdapter, markdownAdapter,
];

/** 界面用的注册表。测试一律自己 `createImportRegistry([...])`，避免相互污染。 */
export const importRegistry: ImportRegistry = createImportRegistry(BUILTIN_ADAPTERS);

/** 文件选择框的 `accept`，与注册表共用同一份扩展名清单。 */
export function importAcceptAttribute(adapters: readonly ImportAdapter[] = BUILTIN_ADAPTERS): string {
  return adapters.flatMap((adapter) => adapter.extensions.map((ext) => `.${ext}`)).join(',');
}
