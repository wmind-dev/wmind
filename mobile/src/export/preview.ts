import { Skia } from '@shopify/react-native-skia';
import type { WmindDocument } from '@/editor/model/types';
import { ExportError } from './file';
import { graphicPlan, type GraphicOptions } from './graphics';
import { drawGraphicLayers, rasterBytes } from './raster';
import { svgFile } from './svg';

export type GraphicPreviewSource = { doc: WmindDocument; sheetId: string; options: GraphicOptions };

// In-memory only. No WebView, file creation, or handoff to another app.
export function buildPreview({ doc, sheetId, options }: GraphicPreviewSource) {
  const plan = graphicPlan(doc, sheetId, options);
  const { width, height, ctx } = plan;
  const transparent = ctx.background === null;
  if (options.format !== 'svg') {
    // PNG/JPEG pixels are decoded from the same bytes the exporter produces.
    // PDF embeds that exact JPEG; no PDF parser or re-rasterization is needed.
    const { bytes, missingImages } = rasterBytes(options.format === 'png' ? 'png' : 'jpeg', plan);
    const data = Skia.Data.fromBytes(bytes);
    try {
      const image = Skia.Image.MakeImageFromEncoded(data);
      if (!image) throw new ExportError('render');
      return { kind: 'image' as const, image, width, height, transparent, missingImages };
    } finally { data.dispose(); }
  }

  // Validate the actual SVG output size, but render its bounds and layers
  // without interpreting XML or bypassing the encoded-image pixel budget.
  const { missingImages } = svgFile(doc, plan);
  const recorder = Skia.PictureRecorder();
  try {
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, width, height));
    if (ctx.background) {
      const paint = Skia.Paint();
      try {
        paint.setColor(Skia.Color(ctx.background));
        canvas.drawRect(Skia.XYWHRect(0, 0, width, height), paint);
      } finally { paint.dispose(); }
    }
    const omitted = drawGraphicLayers(canvas, plan, width / ctx.width, height / ctx.height);
    return { kind: 'vector' as const, picture: recorder.finishRecordingAsPicture(), width, height, transparent,
      missingImages: Math.max(missingImages, omitted) };
  } finally { recorder.dispose(); }
}

export type GraphicPreview = ReturnType<typeof buildPreview>;
