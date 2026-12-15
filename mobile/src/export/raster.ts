import { ClipOp, FilterMode, ImageFormat, Skia, TileMode, type SkCanvas } from '@shopify/react-native-skia';
import type { WmindDocument } from '@/editor/model/types';
import { buildImagePdf, jpegSize, pageSizePoints } from '@/editor/export/pdf';
import { record } from '../render';
import { checked, ExportError, packageFile } from './file';
import type { GraphicPlan } from './graphics';

export function drawGraphicLayers(canvas: SkCanvas, plan: GraphicPlan, scaleX: number, scaleY = scaleX, imagePixels = 8_000_000) {
  const budget = { pixels: imagePixels, missing: 0 };
  canvas.save();
  try {
    canvas.scale(scaleX, scaleY);
    for (const layer of plan.layers) {
      const picture = record(layer.scene, budget);
      canvas.save();
      try {
        canvas.translate(layer.x, layer.y);
        canvas.drawPicture(picture);
      } finally { canvas.restore(); picture.dispose(); }
    }
    const watermark = plan.ctx.watermark;
    if (watermark) {
      // Record only one centered tile, never a full-size intermediate or one JS
      // draw per tile. Apply the same origin and rotation as the SVG path.
      const bounds = Skia.XYWHRect(-watermark.x / 2, -watermark.y / 2, watermark.x, watermark.y);
      const recorder = Skia.PictureRecorder();
      const tile = recorder.beginRecording(bounds);
      const paragraph = Skia.ParagraphBuilder.Make({ maxLines: 1 })
        .pushStyle({ color: Skia.Color('#696969'), fontSize: 18, fontStyle: { weight: 600 } })
        .addText(watermark.text).build();
      paragraph.layout(2048);
      const textWidth = paragraph.getLongestLine();
      const fit = Math.min(1, (watermark.x - 12) / Math.max(1, textWidth));
      tile.scale(fit, 1);
      paragraph.paint(tile, -textWidth / 2, -paragraph.getHeight() / 2);
      const picture = recorder.finishRecordingAsPicture();
      const shader = picture.makeShader(TileMode.Repeat, TileMode.Repeat, FilterMode.Linear, undefined, bounds);
      const paint = Skia.Paint();
      try {
        paint.setShader(shader);
        paint.setAlphaf(watermark.opacity / 100);
        const { width, height } = plan.ctx;
        const radius = Math.hypot(width, height) / 2;
        canvas.clipRect(Skia.XYWHRect(0, 0, width, height), ClipOp.Intersect, false);
        canvas.translate(width / 2, height / 2);
        canvas.rotate(watermark.angle, 0, 0);
        canvas.drawRect(Skia.XYWHRect(-radius, -radius, radius * 2, radius * 2), paint);
      } finally { paint.dispose(); shader.dispose(); picture.dispose(); paragraph.dispose(); recorder.dispose(); }
    }
  } finally { canvas.restore(); }
  return budget.missing;
}

export function rasterBytes(format: 'jpeg' | 'png', plan: GraphicPlan) {
  const { width, height, ctx } = plan;
  // CPU raster surface: synchronous encoders do not need a GPU readback or a mounted canvas.
  const surface = Skia.Surface.Make(width, height);
  if (!surface) throw new ExportError('render');
  let bytes: Uint8Array;
  let missingImages: number;
  try {
    const canvas = surface.getCanvas();
    canvas.clear(Skia.Color(ctx.background ?? (format === 'png' ? 'transparent' : '#ffffff')));
    missingImages = drawGraphicLayers(canvas, plan, ctx.scale);
    surface.flush();
    const snapshot = surface.makeImageSnapshot();
    if (!snapshot) throw new ExportError('render');
    try {
      const encoded = snapshot.encodeToBytes(format === 'png' ? ImageFormat.PNG : ImageFormat.JPEG, 94);
      if (!encoded) throw new ExportError('render');
      bytes = checked(encoded);
    } finally { snapshot.dispose(); }
  } finally { surface.dispose(); }

  return { bytes, missingImages };
}

export function rasterFile(doc: WmindDocument, format: 'jpeg' | 'png' | 'pdf', plan: GraphicPlan) {
  const { bytes: raster, missingImages } = rasterBytes(format === 'pdf' ? 'jpeg' : format, plan);
  let bytes = raster;
  if (format === 'pdf') {
    const { width, height, ctx } = plan;
    const size = jpegSize(bytes);
    if (!size || size.width !== width || size.height !== height) throw new ExportError('render');
    const page = pageSizePoints(ctx.width, ctx.height);
    bytes = buildImagePdf({ jpeg: bytes, imageWidth: size.width, imageHeight: size.height, pageWidth: page.width,
      pageHeight: page.height, creator: 'Wmind', title: doc.title });
  }
  return packageFile(doc, format, bytes, missingImages);
}
