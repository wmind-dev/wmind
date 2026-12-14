import { ImageFormat, Skia, type SkCanvas } from '@shopify/react-native-skia';
import type { WmindDocument } from '@/editor/model/types';
import { buildImagePdf, jpegSize, pageSizePoints } from '@/editor/export/pdf';
import { record } from '../render';
import { checked, ExportError, packageFile } from './file';
import type { GraphicPlan } from './graphics';

export function drawGraphicLayers(canvas: SkCanvas, plan: GraphicPlan, scaleX: number, scaleY = scaleX) {
  const budget = { pixels: 8_000_000, missing: 0 };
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
