import i18n from '@/lib/i18n';
import type { WmindDocument } from '../model/types';
import * as outline from './text-core';

// Resolve at export time so changing language does not require a reload.
function labels(): outline.OutlineLabels {
  return {
    untitledTopic: i18n.t('editor.export.untitledTopic'),
    untitledMap: i18n.t('editor.untitledMap'),
    floatingSection: i18n.t('editor.export.floatingSection'),
  };
}

export function exportMarkdown(document: WmindDocument, sheetId: string | null): string {
  return outline.exportMarkdown(document, sheetId, labels());
}

export function exportOpml(document: WmindDocument, sheetId: string | null): string {
  return outline.exportOpml(document, sheetId, labels());
}
