import type { Style, Topic } from '../../model/types';
import { ImportError } from '../errors';
import type { ImportAdapter } from '../types';
import { childNamed, childrenNamed, localName, parseXml, type XmlElement } from '../xml';
import { color, InterchangeMap, type Side } from './common';

function xmlMap(bytes: Uint8Array): XmlElement {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const xml = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  const map = parseXml(xml, { preserveOrder: true });
  if (localName(map.name).toLowerCase() !== 'map') throw new Error('Expected map');
  return map;
}

// XHTML 只读文本，保留段落及行内顺序。既不构造活的 DOM，也不加载资源或执行脚本。
function plainText(element: XmlElement | undefined): string {
  if (!element) return '';
  if (!element.children.length) return element.text.trim();
  const parts: string[] = [];
  function visit(node: XmlElement) {
    const tag = localName(node.name).toLowerCase();
    if (['script', 'style', 'head', 'object', 'iframe', 'svg'].includes(tag)) return;
    for (const part of node.content ?? []) {
      if (typeof part === 'string') parts.push(part.replace(/\s+/g, ' '));
      else visit(part);
    }
    if (['p', 'div', 'li', 'br', 'tr'].includes(tag)) parts.push('\n');
    if (tag === 'td') parts.push('\t');
  }
  visit(element);
  return parts.join('').split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
}

function sideOf(position: string): Side {
  if (position === 'left' || position === 'top_or_left') return 'left';
  if (position === 'right' || position === 'bottom_or_right') return 'right';
  return undefined;
}

function freeMindTopic(node: XmlElement, map: InterchangeMap): Topic {
  const attrs = node.attrs;
  if ('ENCRYPTED_CONTENT' in attrs) throw new ImportError('ENCRYPTED');
  const rich = childrenNamed(node, 'richcontent');
  const text = (type: string) => plainText(rich.find((el) => el.attrs.TYPE === type));
  const style: Partial<Style> = {};
  const font = childNamed(node, 'font')?.attrs;
  const textColor = color(attrs.COLOR);
  const fill = color(attrs.BACKGROUND_COLOR);
  const lineColor = color(childNamed(node, 'edge')?.attrs.COLOR);
  if (textColor) style.textColor = textColor;
  if (fill) style.fill = fill;
  if (lineColor) style.lineColor = lineColor;
  if (font?.BOLD === 'true') style.fontWeight = 700;
  if (font?.ITALIC === 'true') style.fontStyle = 'italic';
  const size = Number(font?.SIZE);
  if (size >= 6 && size <= 96) style.fontSize = size;
  if (attrs.STYLE === 'bubble') style.shape = 'rounded-rect';
  if (attrs.STYLE === 'oval') style.shape = 'ellipse';
  const topic = map.topic({
    id: attrs.ID,
    title: attrs.TEXT || text('NODE') || attrs.LOCALIZED_TEXT || '',
    notes: [text('DETAILS'), text('NOTE')].filter(Boolean).join('\n'),
    href: attrs.LINK, collapsed: attrs.FOLDED === 'true', style, side: sideOf(attrs.POSITION),
  });
  for (const arrow of childrenNamed(node, 'arrowlink')) {
    map.link(attrs.ID, arrow.attrs.DESTINATION, arrow.attrs.MIDDLE_LABEL);
  }
  if (attrs.LINK?.startsWith('#')) map.link(attrs.ID, attrs.LINK.slice(1));
  // MapStyle 及模板定义可能内嵌 node，绝不做全文递归搜索。
  topic.children.attached = childrenNamed(node, 'node').map((child) => freeMindTopic(child, map));
  return topic;
}

export const freeMindAdapter: ImportAdapter = {
  id: 'freemind',
  extensions: ['mm'],
  detect: (input) => /\.mm$/i.test(input.fileName) ? 0.99 : 0,
  parse(input, ctx) {
    const xml = xmlMap(input.bytes);
    const map = new InterchangeMap(ctx);
    return map.document('freemind', childrenNamed(xml, 'node').map((node) => freeMindTopic(node, map)));
  },
};

function managerTopic(node: XmlElement, map: InterchangeMap): Topic {
  const text = childNamed(node, 'Text');
  if (!text) throw new Error('Missing topic text');
  const group = childNamed(node, 'NotesGroup');
  const xhtml = group && childNamed(group, 'NotesXhtmlData');
  const notes = group && childNamed(group, 'Notes');
  const links = childNamed(node, 'HyperlinkGroup');
  const hyperlink = childNamed(node, 'Hyperlink') ?? (links && childNamed(links, 'Hyperlink'));
  const style: Partial<Style> = {};
  const fontColor = childNamed(text, 'Font')?.attrs.Color;
  // MindManager 字体颜色是八位 ARGB，Wmind 只取 RGB。
  if (fontColor && /^[0-9a-f]{8}$/i.test(fontColor)) style.textColor = '#' + fontColor.slice(2);
  if (childNamed(node, 'SubTopicShape')?.attrs.SubTopicShape === 'urn:mindjet:Oval') style.shape = 'ellipse';
  const offset = Number(childNamed(node, 'Offset')?.attrs.CX);
  const topic = map.topic({
    style, side: offset < 0 ? 'left' : offset > 0 ? 'right' : undefined,
    id: node.attrs.OId, title: text.attrs.PlainText ?? plainText(text),
    notes: plainText(xhtml) || xhtml?.attrs.PreviewPlainText || notes?.attrs.PlainText || plainText(notes),
    href: hyperlink?.attrs.Url, collapsed: node.attrs.Collapsed === 'true',
  });
  const sub = childNamed(node, 'SubTopics');
  if (sub) {
    const children = childrenNamed(sub, 'Topic');
    if (!children.length && sub.children.length) throw new Error('Unsupported subtopics');
    topic.children.attached = children.map((child) => managerTopic(child, map));
  }
  return topic;
}

export const mindManagerAdapter: ImportAdapter = {
  id: 'mindmanager',
  extensions: ['mmap'],
  detect: (input) => input.zip()?.has('Document.xml') ? 1 : /\.mmap$/i.test(input.fileName) ? 0.9 : 0,
  parse(input, ctx) {
    const bytes = input.zip()?.bytes('Document.xml');
    if (!bytes) throw new ImportError('PARSE_FAILED', { fileName: input.fileName });
    const xml = xmlMap(bytes);
    const map = new InterchangeMap(ctx);
    const roots = childrenNamed(xml, 'OneTopic').flatMap((group) => childrenNamed(group, 'Topic'));
    if (!roots.length) throw new ImportError('EMPTY_DOCUMENT');
    const floating = childNamed(xml, 'FloatingTopics');
    if (floating) roots.push(...childrenNamed(floating, 'Topic'));
    return map.document('mindmanager', roots.map((node) => managerTopic(node, map)));
  },
};
