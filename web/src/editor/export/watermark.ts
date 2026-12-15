export type Watermark = { angle: number; x: number; y: number; opacity: number };
export const DEFAULT_WATERMARK: Watermark = { angle: -30, x: 180, y: 94, opacity: 18 };
export const WATERMARK_LIMITS = { angle: [-90, 90], x: [72, 420], y: [36, 280], opacity: [5, 65] } as const;

export function normalizeWatermark(value: Watermark): Watermark {
  const clamp = (key: keyof Watermark) => {
    const [min, max] = WATERMARK_LIMITS[key];
    return Math.round(Math.max(min, Math.min(max, Number.isFinite(value[key]) ? value[key] : DEFAULT_WATERMARK[key])));
  };
  return { angle: clamp('angle'), x: clamp('x'), y: clamp('y'), opacity: clamp('opacity') };
}
