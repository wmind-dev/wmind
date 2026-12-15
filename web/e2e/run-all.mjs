/**
 * 一次跑完二十套界面验收。
 *
 * 逐个**子进程**跑，不 import：每套脚本的计数是模块级单例（见 lib/harness.mjs），
 * 同进程跑会串台；而且一套崩了不该带塌其余套件。
 *
 * 用法：
 *   node e2e/run-all.mjs            # 二十套全跑
 *   node e2e/run-all.mjs a11y share # 只跑指定的
 */

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { API, BASE } from './lib/harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** 顺序有讲究：先快后慢，崩得早的放前面，省得等两分钟才知道环境没起来。 */
const SUITE = [
  ['session-bootstrap', '启动会话恢复 / 刷新顺序 / 过期与重试'],
  ['session-devices', '网页登录设备与桌面云端会话 / 确认撤销与状态刷新'],
  ['session-devices-live', '真实服务端双浏览器 / 精确撤销 JWT 与刷新 Cookie'],
  ['desktop-file-preview', '桌面双击文件 / 只读全屏与窗口降级 / 连续预览'],
  ['desktop-sync', '桌面单图同步 / 冲突确认 / 另存副本 / 编辑器重载'],
  ['errors', '错误处理（断网提示）'],
  ['register', '关闭注册'],
  ['locale', '登录页语言切换'],
  ['avatars', '头像来源优先级 / 上传与回退'],
  ['settings-cleanup', '设置精简 / 导航字号 / 确认弹窗布局'],
  ['audit-logs', '操作日志翻译 / 事件上下文 / 完整查询与日期边界'],
  ['select-overflow', '下拉菜单高度 / 受限空间与键盘滚动'],
  ['backup-timezone', '固定时区搜索 / 保存刷新 / 中英文与受限视口'],
  ['admin-settings-layout', '后台短字段桌面并排 / 手机单列 / 备份默认S3'],
  ['admin-ai-history', 'AI 会话审计 / 管理只读 / 窄屏及中英文'],
  ['admin-session-policy', '三端会话有效期 / 精确单位转换 / 差量保存'],
  ['trash-retention', '回收站保留设置 / 剩余天数'],
  ['recent-maps', '最近导图计数 / 宫格列表 / 操作菜单'],
  ['import-tabs', '文件与 Markdown 文本导入'],
  ['import-batch', '批量导入 / 原生 XMind 连线 / 最后成功项'],
  ['import-mindmaps', '第三方导图导入 / 桌面只读与转换'],
  ['desktop-ai', '桌面 AI 来源、远端设置与本机保存'],
  ['ai-generation', 'AI配置 / 多格式素材 / 生成保存 / 取消与重试'],
  ['editor-assistant', '编辑助手 / 默认只问答 / 显式编辑 / 删除审批'],
  ['ai-text-attachments', 'AI文本附件 / 编码 / 原文与预算 / 点击与拖放'],
  ['user-menu', '用户导航 / 权限 / 键盘与窄屏'],
  ['account-menu-layout', '账户菜单 / 正常与矮视口 / 紧凑顶栏与触控'],
  ['two-factor', '账户双因素认证'],
  ['login-encryption', '登录密码公钥加密与防重放'],
  ['templates', '模板选择与管理'],
  ['palettes', '参考色板 / 分类切换 / 旧主题兼容'],
  ['editor-appearance', '控件字号 / 全画布形状 / 分支连线'],
  ['zoom-presets', '底部快捷缩放 / 中心锚点 / 键盘'],
  ['canvas', '多画布 / 大纲 / ZEN'],
  ['mobile-canvas', '移动工具栏横滑 / 单指平移与双指缩放 / PC操作兼容'],
  ['canvas-navigation', '单行底栏 / 画布菜单 / 滚动条 / 中心定位'],
  ['canvas-view-reload', '作者视角 / 冲突重载 / 草稿恢复 / 浏览零写入'],
  ['a11y', '画布无障碍'],
  ['type-to-edit', '主题直接输入 / 首字符与中文输入法 / 焦点与只读边界'],
  ['editor-flow', '连续输入 / 拖拽反馈与排序 / 键盘导航跟随'],
  ['diagram', '流程图 / 气泡图 / 自由定位 / 分支和回路 / 重开'],
  ['annotations', '概要 / 边界 / 联系'],
  ['toolbar', '操作提示 / 独立主题按钮'],
  ['panel-controls', '面板唯一入口 / 悬浮展开 / 结构选择'],
  ['drag-return', '拖拽回归 / 取消脱离'],
  ['insert-content', 'Insert 内容编辑与导出'],
  ['summary-endpoints', '概要选中与联系端点'],
  ['summary-empty', '概要清空 / 重新编辑 / 保存刷新'],
  ['annotation-delete', '联系与边界选中删除'],
  ['relationship-routing', '联系线走向调整'],
  ['markers', '主题标记'],
  ['culling', '视口裁剪'],
  ['export', '导出与界面语言'],
  ['export-policy', 'JPEG默认格式 / 分享强制品牌 / 图形与拆分出口'],
  ['share', '分享链接'],
  ['share-canvas-state', '分享视图 / 滚动缩放 / 临时折叠 / 刷新恢复'],
  ['share-collapse-a11y', '分享折叠键盘操作 / 可访问名称 / 焦点保持'],
  ['share-font-loading', '分享字体延迟 / 就绪后布局 / 保存视角'],
  ['share-defaults', '分享默认权限 / 期限 / 文案与异步配置'],
  ['share-password-management', '4位随机密码 / 查看复制与重设 / 旧哈希兼容'],
  ['share-password-query', '密码链接预填 / URL清理 / 不自动验证与分享隔离'],
];

function probe(url) {
  return fetch(url, { signal: AbortSignal.timeout(5000) }).then(
    (res) => res.ok,
    () => false,
  );
}

function runOne(name) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(HERE, `${name}.mjs`)], {
      stdio: 'inherit',
      env: process.env,
    });
    child.on('exit', (code) => resolve({ name, code: code ?? 1, ms: Date.now() - started }));
    child.on('error', (error) => {
      console.error(`无法启动 ${name}.mjs：${error.message}`);
      resolve({ name, code: 1, ms: Date.now() - started });
    });
  });
}

async function main() {
  const wanted = process.argv.slice(2);
  const suites = wanted.length === 0 ? SUITE : SUITE.filter(([name]) => wanted.includes(name));
  if (suites.length === 0) {
    console.error(`没有匹配的套件。可选：${SUITE.map(([name]) => name).join(' / ')}`);
    process.exit(2);
  }

  // 环境没起来时给出人话，而不是让六套脚本各超时一次。
  const [apiUp, webUp] = await Promise.all([probe(`${API}/api/v1/health/live`), probe(`${BASE}/`)]);
  if (!apiUp || !webUp) {
    console.error(`后端 ${API} ${apiUp ? '正常' : '连不上'}；前端 ${BASE} ${webUp ? '正常' : '连不上'}。`);
    console.error('先把后端和前端起起来，见 e2e/README.md。');
    process.exit(2);
  }

  const results = [];
  for (const [name, label] of suites) {
    console.log(`\n${'═'.repeat(70)}\n${label}（${name}.mjs）\n${'═'.repeat(70)}`);
    results.push(await runOne(name));
  }

  console.log(`\n${'═'.repeat(70)}\n汇总\n${'═'.repeat(70)}`);
  for (const item of results) {
    const label = SUITE.find(([name]) => name === item.name)?.[1] ?? item.name;
    // 不 padEnd：标签是中英混排，按字符数补空格只会越补越歪。
    console.log(`${item.code === 0 ? '通过' : '失败'}  ${label} — ${(item.ms / 1000).toFixed(1)}s`);
  }
  const failed = results.filter((item) => item.code !== 0);
  console.log(`\n${results.length - failed.length}/${results.length} 套通过`);
  if (failed.length > 0) console.log(`失败：${failed.map((item) => item.name).join(' / ')}`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
