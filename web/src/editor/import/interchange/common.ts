import { createSheet, createTopic, defaultTheme } from '../../model/create';
import { FORMAT_TAG, FORMAT_VERSION, type Style, type Topic, type WmindDocument } from '../../model/types';
import { ImportError } from '../errors';
import type { ImportContext, ImportFormatId } from '../types';

export type RecordValue = Record<string, unknown>;
export function object(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export type Side = 'left' | 'right' | undefined;

interface NodeData {
  id?: string;
  title: string;
  notes?: string;
  href?: string;
  collapsed?: boolean;
  style?: Partial<Style>;
  side?: Side;
}

export function color(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;
}

function externalLink(value: string): string {
  const href = value.trim();
  if (!/^(https?:\/\/|mailto:)/i.test(href) || /[\x00-\x1f\x7f]/.test(href)) return '';
  try {
    new URL(href);
    return href;
  } catch {
    return '';
  }
}

/**
 * 第三方格式只共享目标模型，不复用源文件的对象、ID、样式或 HTML。
 * 先建树再解引用，以便向前引用也能找到目标。重复 ID 有歧义，不猜测端点。
 */
export class InterchangeMap {
  private hasContent = false;
  private readonly ids = new Map<string, string>();
  private readonly sides = new Map<string, Side>();
  private readonly links: { from: string; to: string; title: string }[] = [];

  constructor(private readonly ctx: ImportContext) {}

  topic(data: NodeData): Topic {
    this.ctx.topic();
    if (data.title.trim() || data.notes?.trim()) this.hasContent = true;
    const topic = createTopic({
      id: this.ctx.ids.topic(),
      title: this.ctx.title(data.title.trim()) || '(未命名)',
      collapsed: data.collapsed,
      style: data.style,
    });
    topic.notes.plain = data.notes?.trim() ?? '';
    if (data.href) topic.href = externalLink(data.href);
    if (data.id) this.ids.set(data.id, this.ids.has(data.id) ? '' : topic.id);
    if (data.side) this.sides.set(topic.id, data.side);
    return topic;
  }

  link(from: string, to: string, title = '') {
    if (from && to) this.links.push({ from, to, title });
  }

  document(app: ImportFormatId, roots: Topic[]): WmindDocument {
    const [root, ...others] = roots;
    if (!root || !this.hasContent) throw new ImportError('EMPTY_DOCUMENT');
    const sheet = createSheet({ id: this.ctx.ids.sheet() });
    sheet.rootTopic = root;
    sheet.floatingTopics = others;

    // Wmind 的双侧布局按右、左交替分配；只在源文件明确标了方向时调整次序。
    const children = root.children.attached;
    if (children.length && children.every((node) => this.sides.has(node.id))) {
      const left = children.filter((node) => this.sides.get(node.id) === 'left');
      const right = children.filter((node) => this.sides.get(node.id) === 'right');
      if (!left.length || !right.length) {
        sheet.structure = left.length ? 'logic-left' : 'logic-right';
      } else {
        root.children.attached = [];
        for (let i = 0; i < Math.max(left.length, right.length); i++) {
          if (right[i]) root.children.attached.push(right[i]);
          if (left[i]) root.children.attached.push(left[i]);
        }
      }
    }
    for (const link of this.links) {
      const end1Id = this.ids.get(link.from);
      const end2Id = this.ids.get(link.to);
      if (!end1Id || !end2Id || end1Id === end2Id) continue;
      sheet.relationships.push({
        id: this.ctx.ids.relationship(), end1Id, end2Id,
        title: this.ctx.title(link.title), style: { lineEnd: 'arrow' },
      });
    }
    this.ctx.warn('interchange-compatibility');
    const now = new Date().toISOString();
    const base = this.ctx.fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
    return {
      format: FORMAT_TAG, formatVersion: FORMAT_VERSION, id: this.ctx.ids.document(),
      title: this.ctx.title(base) || root.title, sheets: [sheet], theme: defaultTheme(),
      meta: { app, createdAt: now, updatedAt: now }, extensions: [],
    };
  }
}
