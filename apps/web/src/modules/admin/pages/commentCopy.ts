export const commentCopy = {
  zh: {
    intro: '通过后计入文章评论数。驳回已通过的评论会同步更新计数。',
    archived: '文章已归档',
    missing: '文章正文不可用',
    unavailable: '文章已归档或正文不可用。可驳回这条评论，或刷新后再核对。',
    conflict: '这条评论已被其他人审核，请刷新列表后核对。',
    removed: '评论或文章已被移除，请刷新列表。',
    readError: '评论加载失败，请重试。',
    stale: '列表刷新失败，当前显示上次加载的数据。请重试后再审核。',
    versionMissing: '缺少审核版本，请刷新列表。',
    approved: '已通过评论',
    rejected: '已驳回评论',
    more: '展开全文',
    less: '收起全文',
    empty: '暂无此状态的评论。',
    previous: '上一页',
    next: '下一页',
    count: (n: number) => '共 ' + n + ' 条',
  },
  en: {
    intro:
      'Approving a comment adds it to the article count. Rejecting an approved comment removes it from the count.',
    archived: 'Archived article',
    missing: 'Article text unavailable',
    unavailable:
      'The article is archived or unavailable. Reject this comment or refresh to check again.',
    conflict:
      'Another reviewer changed this comment. Refresh to check its current status.',
    removed: 'The comment or article has been removed. Refresh the list.',
    readError: 'Could not load comments. Try again.',
    stale:
      'Refresh failed. Showing the previous list. Retry before moderating.',
    versionMissing: 'Review version unavailable. Refresh the list.',
    approved: 'Approved comment',
    rejected: 'Rejected comment',
    more: 'Show full comment',
    less: 'Collapse comment',
    empty: 'No comments with this status.',
    previous: 'Previous',
    next: 'Next',
    count: (n: number) => n + (n === 1 ? ' comment' : ' comments'),
  },
}
