import type { RefObject } from 'react';

export type InlineGuard = RefObject<(() => boolean) | null>;
