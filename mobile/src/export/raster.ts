import { ImageFormat, Skia } from '@shopify/react-native-skia';
import type { WmindDocument } from '@/editor/model/types';
import { buildImagePdf, jpegSize, pageSizePoints } from '@/editor/export/pdf';
import { record } from '../render';
import { checked, ExportError, packageFile } from './file';
import type { GraphicPlan } from './graphics';

export function rasterFile(doc: WmindDocument, format: 'jpeg' | 'png' | 'pdf', plan: GraphicPlan) {
  const { width, height, ctx } = plan;
  // CPU raster surface: synchronous encoders do not need a GPU readback or a mounted canvas.
  const surface = Skia.Surface.Make(width, height);
  if (!surface) throw new ExportError('render');
  const budget = { pixels: 8_000_000, missing: 0 };
  let bytes: Uint8Array;
  try {
    const canvas = surface.getCanvas();
    canvas.clear(Skia.Color(ctx.background ?? (format === 'png' ? 'transparent' : '#ffffff')));
    canvas.scale(ctx.scale, ctx.scale);
    for (const layer of plan.layers) {
      const picture = record(layer.scene, budget);
      try {
        canvas.save();
        canvas.translate(layer.x, layer.y);
        canvas.drawPicture(picture);
        canvas.restore();
      } finally { picture.dispose(); }
    }
    surface.flush();
    const snapshot = surface.makeImageSnapshot();
    if (!snapshot) throw new ExportError('render');
    try {
      const encoded = snapshot.encodeToBytes(format === 'png' ? ImageFormat.PNG : ImageFormat.JPEG, 94);
      if (!encoded) throw new ExportError('render');
      bytes = checked(encoded);
    } finally { snapshot.dispose(); }
  } finally { surface.dispose(); }

  if (format === 'pdf') {
    const size = jpegSize(bytes);
    if (!size || size.width !== width || size.height !== height) throw new ExportError('render');
    const page = pageSizePoints(ctx.width, ctx.height);
    bytes = buildImagePdf({ jpeg: bytes, imageWidth: size.width, imageHeight: size.height, pageWidth: page.width,
      pageHeight: page.height, creator: 'Wmind', title: doc.title });
  }
  return packageFile(doc, format, bytes, budget.missing);
}
