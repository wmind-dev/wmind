import { ApiError } from '@/lib/api/errors';
import type { UploadedFile } from '@/lib/api/files';
import type { Topic, WmindDocument } from '@/editor/model/types';
import { isEmbeddedImage } from './mode';

function fail(code: string): never {
  throw new ApiError({ error: { code, message: '' } }, 400);
}

function detectFormat(bytes: Uint8Array): string | undefined {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0x89 && ascii(1, 4) === 'PNG' && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return 'gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  return undefined;
}

export async function imageDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    const decoded = await createImageBitmap(blob);
    try { return { width: decoded.width, height: decoded.height }; }
    finally { decoded.close(); }
  }
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = reject;
      image.src = url;
    });
  } finally { URL.revokeObjectURL(url); }
}

/** Keep a self-contained stable source, not an object URL tied to this page's lifetime. */
export async function inlineUpload(body: unknown, decode = imageDimensions): Promise<UploadedFile> {
  const input = body instanceof FormData ? body.get('file') : null;
  if (!(input instanceof Blob)) fail('BAD_REQUEST');
  if (input.size > 8 * 1024 * 1024) fail('FILE_TOO_LARGE');
  const bytes = new Uint8Array(await input.arrayBuffer());
  const format = detectFormat(bytes);
  if (!format) fail('FILE_TYPE_NOT_ALLOWED');
  let dimensions;
  try { dimensions = await decode(new Blob([bytes], { type: 'image/' + format })); }
  catch { fail('FILE_TYPE_NOT_ALLOWED'); }
  if (!dimensions.width || !dimensions.height || dimensions.width * dimensions.height > 64_000_000) fail('FILE_TOO_LARGE');
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return { uid: crypto.randomUUID(), url: 'data:image/' + format + ';base64,' + btoa(binary), ...dimensions, format, bytes: bytes.length };
}

/**
 * XMind packages image bytes even when the source is already inline; the ordinary
 * fetch collector intentionally skips data URLs. Supply them directly in the demo
 * rather than fetching or changing the behavior of the production/native exporter.
 */
export function demoXmindImageSources(doc: WmindDocument, loaded: ReadonlyMap<string, string>): Map<string, string> {
  const images = new Map(loaded);
  const stack: Topic[] = [];
  for (const sheet of doc.sheets) stack.push(sheet.rootTopic, ...sheet.floatingTopics);
  while (stack.length) {
    const topic = stack.pop()!;
    if (topic.image && isEmbeddedImage(topic.image.src)) images.set(topic.image.src, topic.image.src);
    for (const child of topic.children.attached) stack.push(child);
    for (const child of topic.children.detached) stack.push(child);
  }
  return images;
}
