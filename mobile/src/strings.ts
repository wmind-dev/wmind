import type { Language } from './appearance';

const zh = {
  loading: '加载中', openLibrary: '正在打开文件库', openMap: '正在打开导图', importing: '正在导入文件',
  close: '关闭', cancel: '取消', remove: '删除', done: '完成', retry: '重试', back: '返回文件库',
  language: '语言设置', system: '跟随系统', zh: '简体中文', en: 'English',
  temporary: '语言偏好无法保存，本次使用仍有效。', operation: '操作未完成', tryAgain: '操作未完成，请稍后重试。',
  importFailed: '导入失败', exportFailed: '导出失败', openFile: '打开的导图.wmind',
  fileLimit: '文件超过 12 MB，请先在桌面版拆分。', unavailable: '本设备无法打开系统分享面板。', share: '导出 Wmind 文件',
};
const en: Record<keyof typeof zh, string> = {
  loading: 'Loading', openLibrary: 'Opening library', openMap: 'Opening map', importing: 'Importing file',
  close: 'Close', cancel: 'Cancel', remove: 'Delete', done: 'Done', retry: 'Retry', back: 'Back to library',
  language: 'Language settings', system: 'Use system language', zh: '简体中文', en: 'English',
  temporary: 'Could not save your language. It will apply for this session only.', operation: 'Action failed', tryAgain: 'Could not complete the action. Please try again.',
  importFailed: 'Import failed', exportFailed: 'Export failed', openFile: 'Opened map.wmind',
  fileLimit: 'This file exceeds 12 MB. Split it in the desktop app first.', unavailable: 'Sharing is unavailable on this device.', share: 'Export Wmind file',
};
export const strings: Record<Language, typeof zh> = { zh, en };
