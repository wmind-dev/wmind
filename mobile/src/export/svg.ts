import { markerVisual } from '../editorContent';
import { artwork, ILLUSTRATIONS, STICKERS } from '@/editor/model/insert-artwork';
import { topicContentGeometry } from '@/editor/layout/topic-content';
import type { NodeBox, Point, Rect } from '@/editor/layout/types';
import type { ComputedStyle, LineEnd, WmindDocument } from '@/editor/model/types';
import { edgePath } from '@/editor/viewer/edges';
import { paintOf } from '@/editor/viewer/shapes';
import { encode, inlineImage, packageFile } from './file';
import type { GraphicPlan } from './graphics';

// The only nested SVGs are byte-for-byte matches for our built-in artwork.
const trustedArt = new Set([
  ...STICKERS.map(id => artwork('sticker', id)!.src),
  ...ILLUSTRATIONS.map(id => artwork('illustration', id)!.src),
]);

// Static, inert XML only. No browser runtime, stylesheets, remote loads, links,
// event handlers or untrusted markup. Text always goes through escaping.
function xml(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff\ud800-\udfff]/gu, '�')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
type Attributes = Record<string, number | string | undefined>;
function tag(name: string, attrs: Attributes, body?: string) {
  const properties = Object.entries(attrs).map(([key, value]) => {
    if (value === undefined) return '';
    if ((key === 'stroke' || key === 'fill') && !/^(?:none|transparent|url\(#wmind-export-watermark\)|#[0-9a-f]{3,8}|rgba?\([0-9.,% ]+\))$/i.test(String(value)))
      value = '#344055';
    return ' ' + key + '="' + xml(String(value)) + '"';
  }).join('');
  return '<' + name + properties + (body === undefined ? '/>' : '>' + body + '</' + name + '>');
}
function label(value: string, x: number, y: number, fill: string, size = 12, weight = 500,
  anchor = 'middle', italic = false, decoration = 'none') {
  if (!value) return '';
  const lines = value.split('\n');
  return lines.map((line, i) => tag('text', {
    x, y: y + size * (0.32 + (i - (lines.length - 1) / 2) * 1.25),
    'text-anchor': anchor, 'font-size': size, 'font-weight': weight, 'font-style': italic ? 'italic' : undefined,
    'text-decoration': decoration === 'underline' || decoration === 'line-through' ? decoration : undefined, fill,
  }, xml(line))).join('');
}
function rect({ x, y, width, height }: Rect) { return { x, y, width, height }; }
function shape(box: NodeBox, style: ComputedStyle) {
  const { x, y, width: w, height: h } = box;
  const { fill, stroke, strokeWidth, strokeDasharray } = paintOf(style);
  const paint = { fill, stroke, 'stroke-width': strokeWidth, 'stroke-dasharray': strokeDasharray, 'stroke-linejoin': 'round' };
  const cx = x + w / 2, cy = y + h / 2;
  switch (style.shape) {
    case 'none': return '';
    case 'underline': return tag('line', { x1: x, y1: y + h, x2: x + w, y2: y + h, ...paint });
    case 'ellipse': return tag('ellipse', { cx, cy, rx: w / 2, ry: h / 2, ...paint });
    case 'circle': return tag('circle', { cx, cy, r: Math.min(w, h) / 2, ...paint });
    case 'diamond':
    case 'hexagon':
    case 'parallelogram': {
      const inset = style.shape === 'hexagon' ? Math.min(h / 2, w / 3) : Math.min(h / 3, w / 4);
      const pts = style.shape === 'diamond' ? [[cx, y], [x + w, cy], [cx, y + h], [x, cy]]
        : style.shape === 'hexagon' ? [[x + inset, y], [x + w - inset, y], [x + w, cy], [x + w - inset, y + h], [x + inset, y + h], [x, cy]]
        : [[x + inset, y], [x + w, y], [x + w - inset, y + h], [x, y + h]];
      return tag('polygon', { points: pts.map(p => p.join(',')).join(' '), ...paint });
    }
    default: return tag('rect', { ...rect(box), rx: style.shape === 'capsule' ? h / 2 : style.shape === 'rect' ? 0 : 10, ...paint });
  }
}
function path(d: string, stroke: string, width: number, dash?: string) {
  return tag('path', { d, stroke, fill: 'none', 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-dasharray': dash });
}
function end({ x, y }: Point, angle: number, type: LineEnd, fill: string, width: number) {
  if (type === 'none') return '';
  if (type === 'dot') return tag('circle', { cx: x, cy: y, r: Math.max(2, width * 1.4), fill });
  const size = Math.max(8, width * 3.5);
  return tag('path', { d: 'M0 0 L-' + size + ' ' + size / 2 + ' V-' + size / 2 + ' Z', fill,
    transform: 'translate(' + x + ' ' + y + ') rotate(' + angle + ')' });
}

export function svgFile(doc: WmindDocument, plan: GraphicPlan) {
  const { ctx, width, height } = plan;
  const body: string[] = [];
  if (ctx.background) body.push(tag('rect', { width: ctx.width, height: ctx.height, fill: ctx.background }));
  for (const { x, y, scene: { layout, annotations } } of plan.layers) {
    const layer: string[] = [];
    for (const b of annotations.boundaries) {
      layer.push(tag('rect', { ...rect(b.rect), rx: 14, fill: b.fill, 'fill-opacity': b.fillOpacity, stroke: b.stroke,
        'stroke-width': b.strokeWidth, 'stroke-dasharray': b.strokeDasharray }),
        label(b.title, b.rect.x + b.rect.width / 2, b.rect.y - 9, b.stroke));
    }
    for (const e of layout.edges) {
      if (e.lineStyle === 'none' || !e.lineWidth) continue;
      const angle = e.orientation === 'h' ? e.from.x <= e.to.x ? 0 : 180 : e.from.y <= e.to.y ? 90 : -90;
      layer.push(path(edgePath(e), e.lineColor, e.lineWidth), end(e.to, angle, e.lineEnd, e.lineColor, e.lineWidth));
    }
    for (const r of annotations.relationships) {
      if (r.lineStyle === 'none') continue;
      layer.push(path(r.path, r.color, r.width, r.dash), end(r.from, r.startAngle, r.lineStart, r.color, r.width),
        end(r.to, r.endAngle, r.lineEnd, r.color, r.width), label(r.title, r.label.x, r.label.y - 10, r.color));
    }
    for (const { brace, connector: { from, to }, rect: b, style, lines } of annotations.summaries) {
      const stroke = style.borderColor, weight = Math.max(1, style.borderWidth);
      layer.push(path(brace, stroke, weight), path('M' + from.x + ' ' + from.y + 'L' + to.x + ' ' + to.y, stroke, weight),
        tag('rect', { ...rect(b), rx: 7, fill: style.fill, stroke, 'stroke-width': weight }),
        label(lines.join('\n'), b.x + b.width / 2, b.y + b.height / 2, style.textColor, style.fontSize, style.fontWeight));
    }
    for (const [id, box] of layout.boxes) {
      const style = layout.styles.get(id)!, sz = layout.sizes.get(id)!;
      const g = topicContentGeometry(box, style, sz.lines, sz.image, sz.markers, sz.details);
      const lineHeight = g.textRect.height / (sz.lines.length || 1);
      layer.push(shape(box, style));
      sz.lines.forEach((line, i) => layer.push(label(line, g.textX, g.textRect.y + (i + 0.5) * lineHeight,
        style.textColor, style.fontSize, style.fontWeight, g.textAnchor, style.fontStyle === 'italic', style.textDecoration)));
      if (sz.image) {
        const image = { x: g.imageX, y: g.imageY, width: sz.image.width, height: sz.image.height };
        layer.push(inlineImage(sz.image.src) ? tag('image', { ...image, 'xlink:href': sz.image.src })
          : tag('rect', { ...image, rx: 6, fill: '#e6edf5' }));
      }
      if (g.todoRect) layer.push(label(sz.details?.todo ? '☑' : '☐', g.todoRect.x + 8, g.todoRect.y + 8, style.textColor, 16));
      if (g.entryRect) layer.push(label('…', g.entryRect.x + 8, g.entryRect.y + 8, style.textColor, 16));
      for (const m of g.markerRects) {
        const r = m.size / 2, cx = m.x + r, cy = m.y + r;
        const { color, symbol } = markerVisual(m.marker.markerId);
        layer.push(tag('circle', { cx, cy, r, fill: color }), label(symbol, cx, cy, '#ffffff', 10));
      }
      sz.details?.lines.forEach((l, i) => layer.push(label(l.text, box.x + box.width / 2, g.detailsY + 18 + i * 20, style.textColor, 11)));
      let mediaY = g.detailsY + 8 + (sz.details?.lines.length ?? 0) * 20;
      for (const art of sz.details?.media ?? []) {
        if (trustedArt.has(art.src)) {
          layer.push(tag('image', { x: box.x + (box.width - art.width) / 2, y: mediaY,
            width: art.width, height: art.height, 'xlink:href': art.src }));
        } else {
          // Native editor shows equations as a symbol, never parses authored SVG.
          layer.push(label('∑', box.x + box.width / 2, mediaY + art.height / 2, style.textColor));
        }
        mediaY += art.height + 8;
      }
      for (const badge of sz.details?.badges ?? []) {
        const x = box.x + badge.x, y = box.y + box.height + badge.y;
        layer.push(tag('rect', { x, y, width: badge.width, height: badge.height, rx: 6, fill: '#e6edf5' }),
          label(badge.lines.join('\n'), x + badge.width / 2, y + badge.height / 2, '#394b68', 11));
      }
    }
    body.push(tag('g', { transform: 'translate(' + x + ' ' + y + ')' }, layer.join('')));
  }
  if (ctx.watermark) {
    const mark = ctx.watermark;
    const text = tag('text', { x: mark.x / 2, y: mark.y / 2 + 6, 'text-anchor': 'middle', 'font-size': 18,
      'font-weight': 600, fill: '#696969', ...(mark.text.length * 18 > mark.x - 12
        ? { textLength: mark.x - 12, lengthAdjust: 'spacingAndGlyphs' } : {}) }, xml(mark.text));
    body.push(tag('defs', {}, tag('pattern', { id: 'wmind-export-watermark', width: mark.x, height: mark.y,
      x: -mark.x / 2, y: -mark.y / 2, patternUnits: 'userSpaceOnUse',
      patternTransform: `translate(${ctx.width / 2} ${ctx.height / 2}) rotate(${mark.angle})` }, text)),
      tag('rect', { width: ctx.width, height: ctx.height, fill: 'url(#wmind-export-watermark)', opacity: mark.opacity / 100 }));
  }
  const svg = tag('svg', { xmlns: 'http://www.w3.org/2000/svg', 'xmlns:xlink': 'http://www.w3.org/1999/xlink',
    width, height, viewBox: '0 0 ' + ctx.width + ' ' + ctx.height, 'font-family': 'sans-serif', 'xml:space': 'preserve' }, body.join(''));
  return packageFile(doc, 'svg', encode(svg), plan.missingImages);
}
