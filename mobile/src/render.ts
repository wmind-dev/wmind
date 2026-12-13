import { Skia, PaintStyle, FontSlant, type SkCanvas, type SkPaint } from '@shopify/react-native-skia';
import { edgePath } from '@/editor/viewer/edges';
import { setMeasureBackend } from '@/editor/layout/measure';
import { topicContentGeometry } from '@/editor/layout/topic-content';
import type { Rect, Point } from '@/editor/layout/types';
import type { ComputedStyle, LineEnd } from '@/editor/model/types';
import { markerVisual } from './editorContent';
import type { Scene } from './geometry';

const rect = (b: Rect) => Skia.XYWHRect(b.x, b.y, b.width, b.height);
const colorOf = (value: string) => Skia.Color(value) ?? Skia.Color('#344055');

function paragraph(text: string, size: number, weight: number, color: string, italic = false) {
  // The native system font manager supplies Chinese, Latin and emoji fallbacks.
  const builder = Skia.ParagraphBuilder.Make();
  const p = builder.pushStyle({ fontSize: size, color: colorOf(color),
    fontStyle: { weight, slant: italic ? FontSlant.Italic : FontSlant.Upright } })
    .addText(text).build();
  // Android Skia 2.14 registers dispose on Paragraph, not ParagraphBuilder.
  // The short-lived builder is owned by JSI; calling its TS-only method breaks cold start.
  p.layout(100000);
  return p;
}

setMeasureBackend({
  widthOf(text, font) {
    if (!text) return 0;
    const p = paragraph(text, font.size, font.weight, '#000000', font.italic);
    const width = Math.ceil(p.getMaxIntrinsicWidth());
    p.dispose();
    return width;
  },
  baselineOffset: f => f.size * 0.32,
});

function paint(color: string, width = 0, dashed: boolean | string = false) {
  const p = Skia.Paint();
  p.setAntiAlias(true);
  p.setColor(colorOf(color));
  if (width) {
    p.setStyle(PaintStyle.Stroke);
    p.setStrokeWidth(width);
    if (dashed) p.setPathEffect(Skia.PathEffect.MakeDash(typeof dashed === 'string' ? dashed.split(' ').map(Number) : [5, 4], 0));
  }
  return p;
}
function label(c: SkCanvas, text: string, x: number, y: number, color: string, size = 12,
  weight = 500, align: 'start' | 'middle' | 'end' = 'middle', italic = false, decoration?: ComputedStyle['textDecoration']) {
  if (!text) return;
  const p = paragraph(text, size, weight, color, italic);
  const offset = align === 'middle' ? 0.5 : align === 'end' ? 1 : 0;
  const w = p.getLongestLine(), left = x - offset * w;
  p.paint(c, left, y - p.getHeight() / 2);
  if (decoration && decoration !== 'none') {
    const dy = decoration === 'underline' ? size * 0.54 : 0;
    c.drawLine(left, y + dy, left + w, y + dy, paint(color, Math.max(1, size / 16)));
  }
  p.dispose();
}
function svg(c: SkCanvas, path: string, p: SkPaint) {
  if (!path) return;
  const shape = Skia.Path.MakeFromSVGString(path);
  if (shape) c.drawPath(shape, p);
}

function end(c: SkCanvas, point: Point, angle: number, type: LineEnd, color: string, width: number) {
  if (type === 'none') return;
  if (type === 'dot') return c.drawCircle(point.x, point.y, Math.max(2, width * 1.4), paint(color));
  const s = Math.max(8, width * 3.5);
  c.save();
  c.translate(point.x, point.y);
  c.rotate(angle, 0, 0);
  svg(c, 'M0 0 L-' + s + ' ' + s / 2 + ' V-' + s / 2 + ' Z', paint(color));
  c.restore();
}

function shape(c: SkCanvas, box: Rect, style: ComputedStyle, p: SkPaint) {
  const { x, y, width: w, height: h } = box;
  const kind = style.shape;
  if (kind === 'none') return;
  if (kind === 'underline') return c.drawLine(x, y + h, x + w, y + h, p);
  if (kind === 'ellipse') return c.drawOval(rect(box), p);
  if (kind === 'circle') return c.drawCircle(x + w / 2, y + h / 2, Math.min(w, h) / 2, p);
  if (kind === 'diamond' || kind === 'hexagon' || kind === 'parallelogram') {
    const i = kind === 'hexagon' ? Math.min(h / 2, w / 3) : Math.min(h / 3, w / 4);
    const points = kind === 'diamond' ? [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]
      : kind === 'hexagon' ? [[i, 0], [w - i, 0], [w, h / 2], [w - i, h], [i, h], [0, h / 2]]
      : [[i, 0], [w, 0], [w - i, h], [0, h]];
    svg(c, 'M' + points.map(([dx, dy]) => (x + dx) + ' ' + (y + dy)).join(' L') + 'Z', p);
    return;
  }
  const r = kind === 'capsule' ? h / 2 : kind === 'rect' ? 0 : 10;
  c.drawRRect(Skia.RRectXY(rect(box), r, r), p);
}

// No fetching file://, content:// or network URLs embedded in a document.
function imageBox(c: SkCanvas, x: number, y: number, w: number, h: number, src: string, budget: ImageBudget) {
  const area = Skia.XYWHRect(x, y, w, h);
  const match = src.length < 7_000_000 && /^data:image\/(?:png|jpeg|webp|gif);base64,([a-zA-Z0-9+/=]+)$/.exec(src);
  if (match && budget.pixels > 0) {
    try {
      const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBase64(match[1]));
      if (image && image.width() * image.height() <= budget.pixels) {
        budget.pixels -= image.width() * image.height();
        c.drawImageRect(image, Skia.XYWHRect(0, 0, image.width(), image.height()), area, Skia.Paint());
        return;
      }
    } catch { /* Corrupt image: retain its frame rather than failing the entire map. */ }
  }
  budget.missing++;
  c.drawRRect(Skia.RRectXY(area, 6, 6), paint('#e6edf5'));
  label(c, '▧', x + w / 2, y + h / 2, '#576677', Math.min(w / 2, 12));
}

// Exports share the image budget across sheets and report every placeholder.
type ImageBudget = { pixels: number; missing: number };

// One display list per document change. Camera updates only move the Skia Group.
export function record(scene: Scene, exportBudget?: ImageBudget) {
  const { layout, bounds, annotations } = scene;
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(Skia.XYWHRect(bounds.x - 64, bounds.y - 64, bounds.width + 128, bounds.height + 128));
  for (const b of annotations.boundaries) {
    const area = Skia.RRectXY(rect(b.rect), 14, 14);
    const fill = paint(b.fill);
    fill.setAlphaf(b.fillOpacity);
    canvas.drawRRect(area, fill);
    canvas.drawRRect(area, paint(b.stroke, b.strokeWidth, !!b.strokeDasharray));
    label(canvas, b.title, b.rect.x + b.rect.width / 2, b.rect.y - 9, b.stroke);
  }
  for (const edge of layout.edges) {
    if (edge.lineStyle === 'none' || !edge.lineWidth) continue;
    svg(canvas, edgePath(edge), paint(edge.lineColor, edge.lineWidth));
    const angle = edge.orientation === 'h' ? edge.from.x <= edge.to.x ? 0 : 180 : edge.from.y <= edge.to.y ? 90 : -90;
    end(canvas, edge.to, angle, edge.lineEnd, edge.lineColor, edge.lineWidth);
  }
  for (const rel of annotations.relationships) {
    if (rel.lineStyle === 'none') continue;
    svg(canvas, rel.path, paint(rel.color, rel.width, rel.dash ?? false));
    end(canvas, rel.to, rel.endAngle, rel.lineEnd, rel.color, rel.width);
    end(canvas, rel.from, rel.startAngle, rel.lineStart, rel.color, rel.width);
    label(canvas, rel.title, rel.label.x, rel.label.y - 10, rel.color);
  }
  for (const { brace, connector, rect: b, style, lines } of annotations.summaries) {
    const line = paint(style.borderColor, Math.max(1, style.borderWidth));
    svg(canvas, brace, line);
    canvas.drawLine(connector.from.x, connector.from.y, connector.to.x, connector.to.y, line);
    canvas.drawRRect(Skia.RRectXY(rect(b), 7, 7), paint(style.fill));
    label(canvas, lines.join('\n'), b.x + b.width / 2, b.y + b.height / 2, style.textColor, style.fontSize, style.fontWeight);
  }
  const budget = exportBudget ?? { pixels: 8_000_000, missing: 0 };
  for (const [id, box] of layout.boxes) {
    const s = layout.styles.get(id)!, sz = layout.sizes.get(id)!;
    if (s.fill && s.fillPattern !== 'none' && s.shape !== 'underline') shape(canvas, box, s, paint(s.fill));
    if (s.borderStyle !== 'none' && s.borderWidth > 0) {
      shape(canvas, box, s, paint(s.borderColor, s.borderWidth, s.borderStyle === 'dot' ? '1 3' : s.borderStyle === 'dash'));
    }
    const g = topicContentGeometry(box, s, sz.lines, sz.image, sz.markers, sz.details);
    const lh = g.textRect.height / (sz.lines.length || 1);
    sz.lines.forEach((line, i) => label(canvas, line, g.textX, g.textRect.y + (i + 0.5) * lh, s.textColor,
      s.fontSize, s.fontWeight, g.textAnchor, s.fontStyle === 'italic', s.textDecoration));
    if (sz.image) imageBox(canvas, g.imageX, g.imageY, sz.image.width, sz.image.height, sz.image.src, budget);
    if (g.todoRect) label(canvas, sz.details?.todo ? '☑' : '☐', g.todoRect.x + 8, g.todoRect.y + 8, s.textColor, 16);
    if (g.entryRect) label(canvas, '…', g.entryRect.x + 8, g.entryRect.y + 8, s.textColor, 16);
    for (const m of g.markerRects) {
      const { color, symbol } = markerVisual(m.marker.markerId);
      canvas.drawCircle(m.x + m.size / 2, m.y + m.size / 2, m.size / 2, paint(color));
      label(canvas, symbol, m.x + m.size / 2, m.y + m.size / 2, '#ffffff', 10);
    }
    sz.details?.lines.forEach((l, i) => label(canvas, l.text, box.x + box.width / 2, g.detailsY + 18 + i * 20, s.textColor, 11));
    let mediaY = g.detailsY + 8 + (sz.details?.lines.length ?? 0) * 20;
    for (const art of sz.details?.media ?? []) {
      // Only artwork() can produce these two kinds. Never parse SVG supplied by a file or URL.
      if (art.kind === 'sticker' || art.kind === 'illustration') {
        const dom = Skia.SVG.MakeFromString(decodeURIComponent(art.src.slice('data:image/svg+xml,'.length)));
        if (dom) {
          canvas.save();
          canvas.translate(box.x + (box.width - art.width) / 2, mediaY);
          canvas.scale(art.width / (art.kind === 'sticker' ? 56 : 160), art.height / (art.kind === 'sticker' ? 56 : 100));
          canvas.drawSvg(dom, art.kind === 'sticker' ? 56 : 160, art.kind === 'sticker' ? 56 : 100);
          canvas.restore();
        } else budget.missing++;
      } else {
        budget.missing++;
        label(canvas, '∑', box.x + box.width / 2, mediaY + art.height / 2, s.textColor);
      }
      mediaY += art.height + 8;
    }
    for (const badge of sz.details?.badges ?? []) {
      const x = box.x + badge.x, y = box.y + box.height + badge.y;
      canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(x, y, badge.width, badge.height), 6, 6), paint('#e6edf5'));
      label(canvas, badge.lines.join('\n'), x + badge.width / 2, y + badge.height / 2, '#394b68', 11);
    }
    if (!exportBudget && box.hiddenChildren) {
      const x = box.x + (box.side === 'left' ? -10 : box.width + 10), y = box.y + box.height / 2;
      canvas.drawCircle(x, y, 11, paint('#415c99'));
      label(canvas, String(box.hiddenChildren), x, y, '#ffffff', 9, 600);
    }
  }
  return recorder.finishRecordingAsPicture();
}
