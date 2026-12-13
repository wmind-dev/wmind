// The shared font registry records CSS paths at import time. Native Skia never fetches them.
export const publicAssetUrl = (path: string) => path;
