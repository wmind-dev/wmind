import type { Watermark } from '@/editor/export/watermark';
import { buildExportContext, DEFAULT_EXPORT_OPTIONS, type ExportContext } from '@/editor/export/context';
import { layoutAnnotations } from '@/editor/layout/annotations';
import type { WmindDocument } from '@/editor/model/types';
import type { Scene } from '../geometry';
import { checkDocument } from '../documents';
import { encode, ExportError, inlineImage, type Scope } from './file';

export type GraphicFormat = 'svg' | 'jpeg' | 'png' | 'pdf';
export type GraphicOptions = {
  format: GraphicFormat;
  scope: Scope;
  scale: 0.5 | 1 | 2 | 3;
  transparent: boolean;
  padding: 24 | 40 | 80;
  watermark?: Watermark;
};

export type GraphicPlan = {
  ctx: ExportContext;
  width: number;
  height: number;
  layers: { x: number; y: number; scene: Scene }[];
  missingImages: number;
};

export function pixelSize(width: number, height: number, scale: number, vector: boolean) {
  const w = Math.ceil(width * scale), h = Math.ceil(height * scale);
  // A separate RGBA surface, snapshot and compressed output coexist during encode.
  if (![w, h].every(v => Number.isSafeInteger(v) && v > 0 && v <= (vector ? 100_000 : 8192)) ||
      (!vector && w * h > 6_000_000)) throw new ExportError('dimensions');
  return { width: w, height: h };
}

export function graphicPlan(doc: WmindDocument, sheetId: string, options: GraphicOptions): GraphicPlan {
  checkDocument(doc);
  encode(JSON.stringify(doc));
  if (options.scope === 'current' && !doc.sheets.some(s => s.id === sheetId)) throw new ExportError('render');
  const alpha = options.transparent && (options.format === 'png' || options.format === 'svg');
  const ctx = buildExportContext(doc, sheetId, { ...DEFAULT_EXPORT_OPTIONS, ...options, transparent: alpha, brand: false });
  const pixels = pixelSize(ctx.width, ctx.height, ctx.scale, options.format === 'svg');
  let missingImages = 0;
  const layers = ctx.sheets.map(({ sheet, theme, layout, offsetX, offsetY, bounds }) => {
    if (![bounds.x, bounds.y, bounds.width, bounds.height].every(n => Number.isFinite(n) && Math.abs(n) < 1e7))
      throw new ExportError('dimensions');
    for (const sz of layout.sizes.values()) {
      if (sz.image && !inlineImage(sz.image.src)) missingImages++;
      if (sz.details?.media.some(art => art.kind === 'equation')) missingImages++;
    }
    return {
      x: offsetX - bounds.x, y: offsetY - bounds.y,
      scene: { layout, annotations: layoutAnnotations(sheet, layout, theme), bounds, background: theme.global.backgroundColor },
    };
  });
  return { ctx, ...pixels, layers, missingImages };
}
