const zh = {
  title: '我的分享', empty: '还没有分享链接。可在已同步导图的云端菜单里创建。',
  active: '有效', revoked: '已撤销', permanent: '永久有效', views: '访问次数', created: '创建于',
  edit: '编辑分享', save: '保存更改', saved: '已更新分享设置', renew: '更改有效期会重新开放已过期的链接。',
  editDays: '从今天起的有效天数', daysHint: '留空保留原到期时间，0 表示永久。', badDays: '请输入 0 到 3650 的整数。',
  newPassword: '填写新密码', keepPassword: '留空保留原密码', reveal: '查看分享密码', hide: '隐藏分享密码',
  legacy: '旧分享密码不可查看，可重设。', unlocked: '移除密码后，知道链接的人即可访问。',
  copy: '复制链接', copied: '已复制链接，不含密码', failed: '无法复制或分享，请稍后重试。',
  open: '打开本机副本', reload: '刷新列表', shareHint: '复制与系统分享均不含密码。', disabled: '该链接已不可用，请刷新列表。',
  confirm: '新设置将用于原链接。',
};
const en: Record<keyof typeof zh, string> = {
  title: 'My shares', empty: 'No links yet. Create one from the cloud menu of a synced map.',
  active: 'Active', revoked: 'Revoked', permanent: 'No expiration', views: 'Views', created: 'Created',
  edit: 'Edit share', save: 'Save changes', saved: 'Sharing settings updated', renew: 'Changing the expiry will reactivate this expired link.',
  editDays: 'Days from today', daysHint: 'Leave blank to keep the current expiry. Use 0 for no expiry.', badDays: 'Enter a whole number from 0 to 3650.',
  newPassword: 'Enter a new password', keepPassword: 'Leave blank to keep the password', reveal: 'Show link password', hide: 'Hide link password',
  legacy: 'This older password cannot be displayed. You can reset it.', unlocked: 'Without a password, anyone with the link can view the map.',
  copy: 'Copy link', copied: 'Link copied without password', failed: 'Could not copy or share. Try again later.',
  open: 'Open local copy', reload: 'Refresh list', shareHint: 'Copied and shared links exclude the password.', disabled: 'This link is no longer active. Refresh the list.',
  confirm: 'These settings apply to the existing link.',
};
export const shareText = { zh, en };
