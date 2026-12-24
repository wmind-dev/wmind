/** SVG as an image is inert; this also includes the editor's generated equations/artwork. */
export function isEmbeddedImage(source: string): boolean {
  return /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(source)
    || /^data:image\/svg\+xml(?:;base64,|,)/i.test(source);
}
