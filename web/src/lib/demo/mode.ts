/** Compile-time opt in. Never derived from a URL, account or server setting. */
export const isDemo = import.meta.env.VITE_WMIND_DEMO === '1';

export { isEmbeddedImage } from '@/editor/model/embedded-image';
