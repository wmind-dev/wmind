import enUS from '@/lib/i18n/locales/en-US.json';
import zhCN from '@/lib/i18n/locales/zh-CN.json';

const zh = {
  mindmap: '思维导图', 'logic-right': '向右逻辑图', 'logic-left': '向左逻辑图', 'org-chart': '组织架构图',
  'tree-right': '树状图', timeline: '时间轴', fishbone: '鱼骨图', brace: '括号图', 'tree-table': '树形表格',
  flow: '流程图', bubble: '气泡图', back: '返回文件库', rename: '修改导图名称', unsaved: '未保存',
  saved: '已保存到本机', retry: '点此重试', undo: '撤销', redo: '重做', fit: '适应画布', read: '全屏浏览',
  editMap: '返回编辑', sheet: '画布', addSheet: '新增画布', removeSheet: '删除画布？', renameSheet: '修改画布名称',
  outline: '查找与大纲', search: '搜索当前画布', empty: '没有匹配的主题', more: '加载更多', untitled: '无标题主题',
  remove: '删除', removeTopics: '删除选中的内容？', removeHint: '子主题及相关连线也会移除，可撤销。',
  edit: '编辑', editTitle: '编辑主题', child: '子主题', sibling: '同级', addChild: '添加子主题', addSibling: '添加同级主题',
  expand: '展开', collapse: '折叠', next: '新增步骤', addStep: '添加并连接步骤', stepHint: '选中后拖动可调整步骤位置。',
  connect: '连线', connectTo: '轻点另一个端点连线 · 取消', links: '关系与分组', title: '标题', addTitle: '添加名称',
  theme: '主题与结构', palette: '导图配色', format: '格式', insert: '插入', apply: '完成', cancel: '取消',
  canvasShape: '全画布形状', canvasStructure: '当前画布结构', inherited: '跟随主题', lineStart: '线首',
  normal: '常规', left: '左', center: '中', right: '右', top: '上', bottom: '下', auto: '自动',
  select: '多选', selectHint: '轻点增减选项', finish: '结束多选', marker: '标记', clear: '清除', open: '打开',
  unchecked: '待办', checked: '已完成', noTodo: '移除待办', limitLabels: '标签最多 30 个。', invalidTask: '请检查日期、优先级和进度。',
  date: '年-月-日', limit: '文档过大、主题过多或层级过深，无法执行此操作。', failed: '无法完成操作',
  floating: '自由主题', copy: '复制分支', paste: '粘贴分支', moveUp: '上移', moveDown: '下移', selectTopic: '选择主题',
  linkError: '无法打开这个链接。', image: '图片', files: '附件', addFile: '添加附件', share: '另存或分享',
  replace: '替换图片', pick: '选择图片', unavailable: '图片未嵌入，或无法在本机显示。原始内容已保留。',
  imageLimit: '支持 PNG、JPEG、WebP 和 GIF。每张最多 5 MiB、800 万像素，文档最多 8 MiB。',
  invalidImage: '图片无效、过大或格式不支持。请先缩小图片或转为 PNG / JPEG。',
  filesLimit: '每个附件最多 2 MiB，单个主题最多 100 个。附件会随导图分享或同步。',
  removeFile: '移除附件？', removeImage: '移除图片？', preview: '预览图片', original: '原始图片',
  switchLink: '将替换现有文件链接，已内嵌的文件将被移除。', overall: '整张画布', reset: '重置', position: '图片位置',
  deleteAnnotation: '移除这项标注？', editLine: '编辑连线', connectPair: '连接选中的两项', addFloat: '新增自由主题',
};
const en: Record<keyof typeof zh, string> = {
  mindmap: 'Mind map', 'logic-right': 'Logic right', 'logic-left': 'Logic left', 'org-chart': 'Org chart',
  'tree-right': 'Tree', timeline: 'Timeline', fishbone: 'Fishbone', brace: 'Brace', 'tree-table': 'Tree table',
  flow: 'Flowchart', bubble: 'Bubble map', back: 'Back to library', rename: 'Rename map', unsaved: 'Not saved',
  saved: 'Saved locally', retry: 'Tap to retry', undo: 'Undo', redo: 'Redo', fit: 'Fit map', read: 'Read full screen',
  editMap: 'Back to editing', sheet: 'Canvas', addSheet: 'New canvas', removeSheet: 'Delete canvas?', renameSheet: 'Rename canvas',
  outline: 'Find & outline', search: 'Search this canvas', empty: 'No matching topics', more: 'Load more', untitled: 'Untitled topic',
  remove: 'Delete', removeTopics: 'Delete selection?', removeHint: 'Child topics and related lines will also be removed. You can undo this.',
  edit: 'Edit', editTitle: 'Edit topic', child: 'Child', sibling: 'Sibling', addChild: 'Add child topic', addSibling: 'Add sibling topic',
  expand: 'Expand', collapse: 'Fold', next: 'Add step', addStep: 'Add a connected step', stepHint: 'Drag a selected step to move it.',
  connect: 'Connect', connectTo: 'Tap another endpoint · Cancel', links: 'Connect & group', title: 'Title', addTitle: 'Add title',
  theme: 'Theme & layout', palette: 'Map colours', format: 'Format', insert: 'Insert', apply: 'Done', cancel: 'Cancel',
  canvasShape: 'Shape for entire canvas', canvasStructure: 'Canvas layout', inherited: 'Use theme', lineStart: 'Start',
  normal: 'Normal', left: 'Left', center: 'Centre', right: 'Right', top: 'Top', bottom: 'Bottom', auto: 'Auto',
  select: 'Select', selectHint: 'Tap to toggle items', finish: 'Finish selecting', marker: 'Markers', clear: 'Clear', open: 'Open',
  unchecked: 'To-do', checked: 'Completed', noTodo: 'Remove to-do', limitLabels: 'Up to 30 labels.', invalidTask: 'Check dates, priority and progress.',
  date: 'YYYY-MM-DD', limit: 'The map would exceed the document size, topic or depth limit.', failed: 'Unable to complete action',
  floating: 'Floating topic', copy: 'Copy branches', paste: 'Paste branches', moveUp: 'Move up', moveDown: 'Move down', selectTopic: 'Select a topic',
  linkError: 'Could not open this link.', image: 'Image', files: 'Attachments', addFile: 'Add attachment', share: 'Save or share',
  replace: 'Replace image', pick: 'Choose image', unavailable: 'Image not embedded or unavailable on this device. Original content preserved.',
  imageLimit: 'PNG, JPEG, WebP or GIF. Up to 5 MiB and 8 megapixels per image, 8 MiB per map.',
  invalidImage: 'Invalid, oversized or unsupported image. Resize or convert to PNG / JPEG first.',
  filesLimit: 'Up to 2 MiB each, 100 files per topic. Attachments are included when sharing or syncing the map.',
  removeFile: 'Remove attachment?', removeImage: 'Remove image?', preview: 'Preview image', original: 'Original image',
  switchLink: 'This replaces the current file link and removes its embedded file.', overall: 'Whole canvas', reset: 'Reset', position: 'Image position',
  deleteAnnotation: 'Remove this annotation?', editLine: 'Edit line', connectPair: 'Connect selected pair', addFloat: 'Add floating topic',
};
export const editorStrings = { zh, en };
export type Language = keyof typeof editorStrings;
export function shared(lang: Language, key: string): string {
  const strings: Record<string, string> = lang === 'zh' ? zhCN.editor : enUS.editor;
  return strings[key] ?? key;
}
