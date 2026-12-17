import { useSyncExternalStore } from 'react'
import type { components } from '@sun-world/contracts'

import i18n from '@/i18n'

export type ManageLocale = 'zh' | 'en'

export interface ManageCopy {
  comments: {
    title: string
    description: string
    article: string
    author: string
    content: string
    time: string
    status: string
    actions: string
    unavailableArticle: string
    approve: string
    reject: string
    refresh: string
    failure: string
    states: { pending: string; approved: string; rejected: string }
  }
  aiOperations: {
    title: string
    intro: string
    process: string
    description: string
    refresh: string
    since: string
    latency: string
    samples: string
    logs: string
    outcomes: string
    range: string
    refreshOutcomes: string
    details: string
    empty: string
    incomplete: string
    total: string
    usage: string
    input: string
    output: string
    unknownUsage: string
    unknown: string
    usageNote: string
    failures: string
    noFailures: string
    noDetails: string
    missingId: string
    loadMore: string
    moreFailed: string
    reasons: Record<components['schemas']['AiRunFailure']['code'], string>
    fields: {
      started: string
      active: string
      completed: string
      failed: string
      cancelled: string
    }
  }
  language: {
    label: string
    trigger: string
    chinese: string
    english: string
    choose: string
  }
  brand: string
  nav: {
    workbench: string
    overview: string
    requestMetrics: string
    content: string
    comments: string
    aiOperations: string
    blog: string
    ai: string
    models: string
    system: string
    dictionaries: string
    auditLogs: string
  }
  aria: {
    openNavigation: string
    restoreSidebar: string
    expandSidebar: string
    collapseSidebar: string
    hideSidebar: string
    closeNavigation: string
    navigation: string
    breadcrumb: string
  }
  breadcrumb: {
    manage: string
    overview: string
  }
  account: {
    menu: (name: string) => string
    profile: string
    settings: string
    publicSite: string
    signOut: string
    adminRole: string
  }
  search: {
    title: string
    moreFilters: string
    collapse: string
    submit: string
    reset: string
  }
  table: {
    loading: string
    retry: string
    empty: string
    selectAll: string
    selectRow: (value: string) => string
    pageNavigation: string
    pageSizeLabel: string
    pageSizeOption: (value: number) => string
    yes: string
    no: string
    loadError: string
  }
  form: {
    ariaLabel: string
    save: string
    selectPlaceholder: string
    dictionaryError: string
    required: (label: string) => string
  }
  guard: {
    checking: string
    signInRequired: string
    signInMessage: string
    signIn: string
    adminRequired: string
    forbiddenMessage: string
  }
  overview: {
    eyebrow: string
    title: string
    description: string
    averageDuration: string
    chartUnavailable: string
    retry: string
    empty: string
  }
  metrics: {
    eyebrow: string
    title: string
    description: string
    updated: (value: string) => string
    notLoaded: string
    refresh: string
    requestsTitle: string
    unavailable: (label: string, stale: boolean) => string
    retry: (label: string) => string
    activeAlerts: string
    noActiveAlerts: string
    statusCodes: string
    noStatusData: string
    requests: string
    routeLatency: string
    noRouteMetrics: string
    errors: string
    webVitals: string
    noBrowserPerformance: string
    samples: string
    poor: string
    recentRum: string
    noRecentEvents: string
    metricsOverview: string
    threshold: string
    average: string
    totalRequests: string
    currentProcessRequests: string
    errorRequests: string
    errorRate: string
    avgDuration: string
    p95Duration: string
    peakDuration: string
    latencyCaption: string
    rumEvents: string
    browserTelemetry: string
    webVitalsKinds: string
    rejectedEvents: string
    rejectedByContract: string
    browserErrors: string
    browserErrorsCaption: string
    alerts: string
    severitySummary: (critical: number, warning: number) => string
    requestHistory: string
    rumHistory: string
    snapshots: (limit: number) => string
  }
  blog: {
    title: string
    keyword: string
    searchTitle: string
    category: string
    tags: string
    words: string
    comments: string
    views: string
    updated: string
    actions: string
    edit: string
    published: string
    archived: string
    archivedAt: string
    archivedDescription: string
    refresh: string
    cancel: string
    metadataError: string
    missingRevision: string
    bodyUnavailable: string
    imageUnavailable: string
    conflict: string
    failure: string
    changes: Record<
      'archive' | 'restore' | 'delete',
      {
        label: string
        confirm: string
        warning: string
        success: string
      }
    >
    editorTitle: (editing: boolean) => string
    description: string
    editorDescription: (editing: boolean) => string
    newArticle: string
    createArticle: string
    saveChanges: string
    abstract: string
    content: string
    categoryId: string
    author: string
    tagsPlaceholder: string
    untitled: string
  }
  models: {
    service: string
    name: string
    searchModel: string
    id: string
    model: string
    baseUrl: string
    authMode: string
    supportsImages: string
    noAuth: string
    bearerAuth: string
    credential: string
    credentialNotRequired: string
    credentialConfigured: string
    credentialMissing: string
    status: string
    enabledStatus: string
    disabledStatus: string
    defaultStatus: string
    defaultLabel: string
    notDefaultLabel: string
    order: string
    updated: string
    actions: string
    edit: string
    delete: string
    enable: string
    disable: string
    setDefault: string
    modelId: string
    displayName: string
    sortOrder: string
    enabled: string
    isDefault: string
    apiKey: string
    apiKeyPlaceholder: string
    apiKeyKeepHint: string
    title: string
    description: string
    newModel: string
    editorTitle: (editing: boolean) => string
    editorDescription: string
    saveChanges: string
    createModel: string
    confirmDelete: (name: string) => string
    defaultProtected: string
  }
  logs: {
    eyebrow: string
    level: string
    allLevels: string
    applyFilters: string
    count: string
    retry: string
    empty: string
    auditEvents: string
    retention: (files: number, maxBytes: string) => string
    time: string
    severity: string
    eventType: string
    eventPlaceholder: string
    method: string
    route: string
    status: string
    duration: string
    requestId: string
    title: string
    description: string
    refresh: string
    severityLabels: Record<string, string>
  }
  dictionaries: {
    code: string
    name: string
    searchCode: string
    searchName: string
    description: string
    status: string
    enabled: string
    updated: string
    actions: string
    items: string
    edit: string
    delete: string
    value: string
    label: string
    color: string
    order: string
    title: string
    pageDescription: string
    newDictionary: string
    itemTitle: (code: string) => string
    itemDescription: (name: string) => string
    backToTypes: string
    newItem: string
    dictionaryItem: string
    dictionaryType: string
    changesApplied: string
    save: string
    confirmTypeDelete: (code: string) => string
    confirmItemDelete: (value: string) => string
  }
}

const manageCopies: Record<ManageLocale, ManageCopy> = {
  zh: {
    comments: {
      title: '评论审核',
      description:
        '新评论先审核后公开。通过后计入文章评论数，驳回已公开评论将同步隐藏。',
      article: '文章 ID',
      author: '作者',
      content: '评论内容',
      time: '提交时间',
      status: '状态',
      actions: '审核操作',
      unavailableArticle: '文章正文已不可用，可以驳回这条评论。',
      approve: '通过',
      reject: '驳回',
      refresh: '刷新',
      failure: '操作失败，请刷新列表确认状态后重试。',
      states: { pending: '待审核', approved: '已通过', rejected: '已驳回' },
    },
    aiOperations: {
      title: 'AI 运行监控',
      intro: '按生成结果排查普通聊天故障。未受理的请求请查看请求指标。',
      process: '当前进程累计',
      description:
        '各 API 进程单独计数，重启归零。p95 取当前进程最近 500 次结束的运行。',
      refresh: '刷新进程指标',
      since: '统计起点',
      latency: '运行耗时 p95',
      samples: '样本数',
      logs: '查看审计日志',
      outcomes: '普通聊天 · 近 24 小时',
      range: '结束时间（本地）',
      refreshOutcomes: '刷新聊天结果',
      details: '查看失败明细',
      empty: '这段时间暂无已记录的结束结果。',
      incomplete: '当前进程有部分运行未能写入，统计结果可能不完整。',
      total: '已结束',
      usage: '模型用量',
      input: '输入 Token',
      output: '输出 Token',
      unknownUsage: '用量未知的运行',
      unknown: '未知',
      usageNote:
        '仅合计模型已返回的 Token。未知用量按全部已结束的运行统计，包含失败和取消。此处数据不用于计费。',
      failures: '失败明细',
      noFailures: '这段时间暂无已记录的失败。',
      noDetails: '有失败记录，但明细暂时不可用。请刷新聊天结果。',
      missingId: '无请求 ID',
      loadMore: '加载更多失败记录',
      moreFailed:
        '加载更多失败记录时出错。已保留当前列表，若仍失败请刷新统计。',
      reasons: {
        AI_PROVIDER_FAILED: '模型服务失败',
        AI_STORAGE_UNAVAILABLE: '存储不可用',
        AI_INVALID_REQUEST: '请求无效',
        AI_INTERNAL_ERROR: '内部错误',
      },
      fields: {
        started: '已受理',
        active: '进行中',
        completed: '成功',
        failed: '失败',
        cancelled: '取消',
      },
    },
    language: {
      label: '语言',
      trigger: '语言：中文',
      chinese: '中文',
      english: 'English',
      choose: '选择语言',
    },
    brand: '太阳世界管理',
    nav: {
      workbench: '工作台',
      overview: '概览',
      requestMetrics: '请求指标',
      content: '内容管理',
      blog: '博客管理',
      comments: '评论审核',
      aiOperations: '运行监控',
      ai: 'AI 管理',
      models: '模型管理',
      system: '系统管理',
      dictionaries: '字典管理',
      auditLogs: '审计日志',
    },
    aria: {
      openNavigation: '打开管理导航',
      restoreSidebar: '恢复侧栏',
      expandSidebar: '展开侧栏',
      collapseSidebar: '收起侧栏',
      hideSidebar: '隐藏侧栏',
      closeNavigation: '关闭管理导航',
      navigation: '管理导航',
      breadcrumb: '面包屑',
    },
    breadcrumb: { manage: '管理', overview: '概览' },
    account: {
      menu: (name) => `${name} 的账户菜单`,
      profile: '个人资料',
      settings: '账号设置',
      publicSite: '返回前台',
      signOut: '退出登录',
      adminRole: '管理员',
    },
    search: {
      title: '搜索',
      moreFilters: '更多筛选',
      collapse: '收起',
      submit: '搜索',
      reset: '重置',
    },
    table: {
      loading: '正在加载数据…',
      retry: '重试',
      empty: '暂无数据',
      selectAll: '选择全部行',
      selectRow: (value) => `选择 ${value}`,
      pageNavigation: '管理页面导航',
      pageSizeLabel: '每页条数',
      pageSizeOption: (value) => `${value} 条/页`,
      yes: '是',
      no: '否',
      loadError: '无法加载数据',
    },
    form: {
      ariaLabel: '表单',
      save: '保存',
      selectPlaceholder: '请选择',
      dictionaryError: '字典选项加载失败',
      required: (label) => `${label} 为必填项`,
    },
    guard: {
      checking: '正在检查管理员权限…',
      signInRequired: '需要登录',
      signInMessage: '登录后才能访问管理中心。',
      signIn: '前往登录',
      adminRequired: '需要管理员权限',
      forbiddenMessage: '当前账号没有管理员权限。',
    },
    overview: {
      eyebrow: '概览',
      title: '运营概览',
      description: '按路由对比平均请求耗时。',
      averageDuration: '平均耗时',
      chartUnavailable: '图表暂时无法显示，请重试或刷新页面。',
      retry: '重试',
      empty: '暂无路由数据。',
    },
    metrics: {
      eyebrow: '运营',
      title: '请求指标',
      description: '请求、错误、延迟和浏览器遥测的实时快照。',
      updated: (value) => `更新于 ${value}`,
      notLoaded: '尚未加载',
      refresh: '刷新',
      requestsTitle: '接口请求',
      unavailable: (label, stale) =>
        stale
          ? `${label}刷新失败，当前显示上次成功加载的数据。`
          : `${label}加载失败。`,
      retry: (label) => `重试加载${label}`,
      activeAlerts: '进程阈值与定时告警',
      noActiveAlerts: '当前进程未触发阈值。',
      statusCodes: '状态码',
      noStatusData: '暂无状态数据。',
      requests: '请求',
      routeLatency: '路由延迟',
      noRouteMetrics: '暂无路由指标。',
      errors: '错误',
      webVitals: 'Web Vitals',
      noBrowserPerformance: '暂无浏览器性能数据。',
      samples: '样本',
      poor: '较差',
      recentRum: '近期 RUM 事件',
      noRecentEvents: '暂无近期事件。',
      metricsOverview: '指标概览',
      threshold: '阈值',
      average: '平均',
      totalRequests: '总请求',
      currentProcessRequests: '当前进程累计请求数',
      errorRequests: '错误请求',
      errorRate: '错误率',
      avgDuration: '平均耗时',
      p95Duration: 'P95 耗时',
      peakDuration: '峰值耗时',
      latencyCaption: '当前窗口响应耗时',
      rumEvents: 'RUM 事件',
      browserTelemetry: '浏览器遥测事件',
      webVitalsKinds: '浏览器性能指标种类',
      rejectedEvents: '拒绝事件',
      rejectedByContract: '被契约拒绝',
      browserErrors: '浏览器错误',
      browserErrorsCaption: '全局、Promise 与 API 错误',
      alerts: '进程阈值命中',
      severitySummary: (critical, warning) =>
        `${critical} 严重 / ${warning} 警告`,
      requestHistory: '请求历史',
      rumHistory: 'RUM 历史',
      snapshots: (limit) => `最近 ${limit} 个快照`,
    },
    blog: {
      title: '标题',
      keyword: '关键词',
      searchTitle: '搜索标题',
      category: '分类',
      tags: '标签',
      words: '字数',
      comments: '评论',
      views: '浏览量',
      updated: '更新时间',
      actions: '操作',
      edit: '编辑',
      published: '已公开',
      archived: '已归档',
      archivedAt: '归档时间',
      archivedDescription:
        '归档文章已对访客隐藏。恢复公开后，原链接将重新可用。',
      refresh: '刷新',
      cancel: '取消',
      metadataError: '分类或标签暂时不可用，以下显示编号。',
      missingRevision: '缺少文章版本信息，请刷新列表后重试。',
      bodyUnavailable: '归档正文不可用，无法恢复公开。请先检查正文存储。',
      imageUnavailable:
        '插图不可用，无法恢复公开。请让上传者重新上传原图后再试。',
      conflict: '文章已变更或已移除。请核对最新列表后重新操作。',
      failure: '操作失败，请重试或刷新列表。',
      changes: {
        archive: {
          label: '归档',
          confirm: '确认归档',
          warning:
            '归档后，访客无法查看文章。你可以在已归档列表中恢复公开，继续使用原链接。',
          success: '文章已归档。',
        },
        restore: {
          label: '恢复公开',
          confirm: '确认恢复公开',
          warning: '文章将重新公开，访客可以通过原链接阅读。',
          success: '文章已恢复公开。',
        },
        delete: {
          label: '删除',
          confirm: '确认删除',
          warning: '删除后无法在后台恢复这篇文章。',
          success: '文章已删除。',
        },
      },
      editorTitle: (editing) => (editing ? '编辑文章' : '新建文章'),
      description: '搜索、审核已发布内容，并进入文章编辑流程。',
      editorDescription: (editing) =>
        editing ? '更新文章元数据和内容。' : '创建包含必要元数据的文章草稿。',
      newArticle: '新建文章',
      createArticle: '创建文章',
      saveChanges: '保存修改',
      abstract: '摘要',
      content: '内容',
      categoryId: '分类 ID',
      author: '作者',
      tagsPlaceholder: '标签一, 标签二',
      untitled: '无标题',
    },
    models: {
      service: '模型服务',
      name: '名称',
      searchModel: '搜索模型服务',
      id: 'ID',
      model: '模型',
      baseUrl: '基础 URL',
      authMode: '认证方式',
      supportsImages: '此模型支持图片输入',
      noAuth: '无需认证',
      bearerAuth: 'Bearer Token',
      credential: '凭据',
      credentialNotRequired: '无需密钥',
      credentialConfigured: '已配置',
      credentialMissing: '未配置',
      status: '状态',
      enabledStatus: '已启用',
      disabledStatus: '已停用',
      defaultStatus: '默认',
      defaultLabel: '默认模型',
      notDefaultLabel: '非默认',
      order: '排序',
      updated: '更新时间',
      actions: '操作',
      edit: '编辑',
      delete: '删除',
      enable: '启用',
      disable: '停用',
      setDefault: '设为默认',
      modelId: '模型 ID',
      displayName: '显示名称',
      sortOrder: '排序值',
      enabled: '启用',
      isDefault: '设为默认模型',
      apiKey: 'API Key',
      apiKeyPlaceholder: '仅在新增或替换凭据时填写',
      apiKeyKeepHint: '留空将保留当前服务端凭据。',
      title: 'AI 模型管理',
      description:
        '维护公共 AI 模型、认证方式、启用状态和默认模型。密钥只保存在服务端。',
      newModel: '新建模型',
      editorTitle: (editing) => (editing ? '编辑模型' : '新建模型'),
      editorDescription:
        '公共模型由 Sun World 服务端调用，浏览器不会直连模型地址。',
      saveChanges: '保存修改',
      createModel: '创建模型',
      confirmDelete: (name) => `确定删除模型“${name}”？`,
      defaultProtected: '默认模型不能停用或删除，请先设置另一个默认模型。',
    },
    logs: {
      eyebrow: '安全',
      level: '级别',
      allLevels: '全部级别',
      applyFilters: '应用筛选',
      count: '数量',
      retry: '重试',
      empty: '暂无审计事件',
      auditEvents: '审计事件',
      retention: (files, maxBytes) =>
        `保留 ${files} 个日志文件，单文件上限 ${maxBytes}`,
      time: '时间',
      severity: '严重程度',
      eventType: '事件类型',
      eventPlaceholder: '例如 request_completed',
      method: '方法',
      route: '路由',
      status: '状态',
      duration: '耗时',
      requestId: '请求 ID',
      title: '审计日志',
      description:
        '按请求 ID 精确查找，最多显示保留日志中匹配条件的最新 100 条事件。较早的记录可能已被清理。',
      refresh: '刷新',
      severityLabels: {
        debug: '调试',
        info: '信息',
        warning: '警告',
        error: '错误',
        critical: '严重',
      },
    },
    dictionaries: {
      code: '编码',
      name: '名称',
      searchCode: '搜索编码',
      searchName: '搜索名称',
      description: '描述',
      status: '状态',
      enabled: '启用',
      updated: '更新时间',
      actions: '操作',
      items: '字典项',
      edit: '编辑',
      delete: '删除',
      value: '值',
      label: '标签',
      color: '颜色',
      order: '排序',
      title: '字典类型',
      pageDescription: '管理供后台表格和表单复用的启用值。',
      newDictionary: '新建字典',
      itemTitle: (code) => `字典项：${code}`,
      itemDescription: (name) => `${name} 的启用值。`,
      backToTypes: '返回字典类型',
      newItem: '新建字典项',
      dictionaryItem: '字典项',
      dictionaryType: '字典类型',
      changesApplied: '保存后立即生效。',
      save: '保存',
      confirmTypeDelete: (code) => `确定删除字典 ${code}？`,
      confirmItemDelete: (value) => `确定删除字典项 ${value}？`,
    },
  },
  en: {
    comments: {
      title: 'Comment moderation',
      description:
        'Comments become public after approval. Rejecting a published comment also updates the article count.',
      article: 'Article ID',
      author: 'Author',
      content: 'Comment',
      time: 'Submitted',
      status: 'Status',
      actions: 'Review',
      unavailableArticle:
        'The article is unavailable. You can reject this comment.',
      approve: 'Approve',
      reject: 'Reject',
      refresh: 'Refresh',
      failure:
        'The operation failed. Refresh to confirm the current state and retry.',
      states: {
        pending: 'Pending',
        approved: 'Approved',
        rejected: 'Rejected',
      },
    },
    aiOperations: {
      title: 'AI run monitoring',
      intro:
        'Review standard chat outcomes. Requests rejected before a run starts appear in request metrics.',
      process: 'Current process totals',
      description:
        'Each API process counts separately and resets on restart. The p95 latency covers its latest 500 finished runs.',
      refresh: 'Refresh process metrics',
      since: 'Since',
      latency: 'Run latency p95',
      samples: 'Samples',
      logs: 'View audit logs',
      outcomes: 'Standard chat · Last 24 hours',
      range: 'Finished (local time)',
      refreshOutcomes: 'Refresh chat outcomes',
      details: 'View failure details',
      empty: 'No finished runs recorded for this period.',
      incomplete:
        'This process could not save some runs. Totals may be incomplete.',
      total: 'Finished',
      usage: 'Model usage',
      input: 'Input tokens',
      output: 'Output tokens',
      unknownUsage: 'Runs with unknown usage',
      unknown: 'Unknown',
      usageNote:
        'Only reported tokens are counted. Unknown usage includes all finished runs without a report, including failures and cancellations. These figures are for monitoring only.',
      failures: 'Failure details',
      noFailures: 'No failures recorded for this period.',
      noDetails:
        'Failures were recorded, but details are unavailable. Refresh the chat outcomes.',
      missingId: 'No request ID',
      loadMore: 'Load more failures',
      moreFailed:
        'Could not load more failures. Your current list is still shown. Refresh the statistics if retrying fails.',
      reasons: {
        AI_PROVIDER_FAILED: 'Model service failure',
        AI_STORAGE_UNAVAILABLE: 'Storage unavailable',
        AI_INVALID_REQUEST: 'Invalid request',
        AI_INTERNAL_ERROR: 'Internal error',
      },
      fields: {
        started: 'Accepted',
        active: 'Active',
        completed: 'Completed',
        failed: 'Failed',
        cancelled: 'Cancelled',
      },
    },
    language: {
      label: 'Language',
      trigger: 'Language: English',
      chinese: '中文',
      english: 'English',
      choose: 'Choose language',
    },
    brand: 'Sun World Manage',
    nav: {
      workbench: 'Workbench',
      overview: 'Overview',
      requestMetrics: 'Request metrics',
      content: 'Content management',
      blog: 'Blog management',
      comments: 'Comment moderation',
      aiOperations: 'Run monitoring',
      ai: 'AI management',
      models: 'Model management',
      system: 'System management',
      dictionaries: 'Dictionaries',
      auditLogs: 'Audit logs',
    },
    aria: {
      openNavigation: 'Open management navigation',
      restoreSidebar: 'Restore sidebar',
      expandSidebar: 'Expand sidebar',
      collapseSidebar: 'Collapse sidebar',
      hideSidebar: 'Hide sidebar',
      closeNavigation: 'Close management navigation',
      navigation: 'Management navigation',
      breadcrumb: 'Breadcrumb',
    },
    breadcrumb: { manage: 'Manage', overview: 'Overview' },
    account: {
      menu: (name) => `Account menu for ${name}`,
      profile: 'Personal profile',
      settings: 'Account settings',
      publicSite: 'Return to public site',
      signOut: 'Sign out',
      adminRole: 'Admin',
    },
    search: {
      title: 'Search',
      moreFilters: 'More filters',
      collapse: 'Collapse',
      submit: 'Search',
      reset: 'Reset',
    },
    table: {
      loading: 'Loading data…',
      retry: 'Retry',
      empty: 'No data',
      selectAll: 'Select all rows',
      selectRow: (value) => `Select ${value}`,
      pageNavigation: 'Manage page navigation',
      pageSizeLabel: 'Items per page',
      pageSizeOption: (value) => `${value} / page`,
      yes: 'Yes',
      no: 'No',
      loadError: 'Could not load data',
    },
    form: {
      ariaLabel: 'Schema form',
      save: 'Save',
      selectPlaceholder: 'Select an option',
      dictionaryError: 'Dictionary options could not be loaded',
      required: (label) => `${label} is required`,
    },
    guard: {
      checking: 'Checking administrator access…',
      signInRequired: 'Sign in required',
      signInMessage: 'Sign in to access the management center.',
      signIn: 'Go to sign in',
      adminRequired: 'Administrator access required',
      forbiddenMessage: 'This account does not have administrator permissions.',
    },
    overview: {
      eyebrow: 'Overview',
      title: 'Operations overview',
      description: 'Compare average request duration by route.',
      averageDuration: 'Average duration',
      chartUnavailable: 'The chart is unavailable. Retry or refresh the page.',
      retry: 'Retry',
      empty: 'No route data available.',
    },
    metrics: {
      eyebrow: 'Operations',
      title: 'Request metrics',
      description:
        'Live snapshots for requests, errors, latency, and browser telemetry.',
      updated: (value) => `Updated ${value}`,
      notLoaded: 'Not loaded yet',
      refresh: 'Refresh',
      requestsTitle: 'API requests',
      unavailable: (label, stale) =>
        stale
          ? `Could not refresh ${label}. Showing the last successful snapshot.`
          : `Could not load ${label}.`,
      retry: (label) => `Retry loading ${label}`,
      activeAlerts: 'Process thresholds and periodic alerts',
      noActiveAlerts: 'No process thresholds exceeded.',
      statusCodes: 'Status codes',
      noStatusData: 'No status data.',
      requests: 'requests',
      routeLatency: 'Route latency',
      noRouteMetrics: 'No route metrics.',
      errors: 'errors',
      webVitals: 'Web Vitals',
      noBrowserPerformance: 'No browser performance data.',
      samples: 'samples',
      poor: 'poor',
      recentRum: 'Recent RUM events',
      noRecentEvents: 'No recent events.',
      metricsOverview: 'Metrics overview',
      threshold: 'threshold',
      average: 'avg',
      totalRequests: 'Total requests',
      currentProcessRequests: 'Requests accumulated by the current process',
      errorRequests: 'Error requests',
      errorRate: 'error rate',
      avgDuration: 'Average duration',
      p95Duration: 'P95 duration',
      peakDuration: 'Peak duration',
      latencyCaption: 'Response duration in the current window',
      rumEvents: 'RUM events',
      browserTelemetry: 'Browser telemetry events',
      webVitalsKinds: 'Browser performance metric types',
      rejectedEvents: 'Rejected events',
      rejectedByContract: 'rejected by contract',
      browserErrors: 'Browser errors',
      browserErrorsCaption: 'Global, Promise, and API errors',
      alerts: 'Process threshold breaches',
      severitySummary: (critical, warning) =>
        `${critical} critical / ${warning} warning`,
      requestHistory: 'Request history',
      rumHistory: 'RUM history',
      snapshots: (limit) => `Last ${limit} snapshots`,
    },
    blog: {
      title: 'Title',
      keyword: 'Keyword',
      searchTitle: 'Search title',
      category: 'Category',
      tags: 'Tags',
      words: 'Words',
      comments: 'Comments',
      views: 'Views',
      updated: 'Updated',
      actions: 'Actions',
      edit: 'Edit',
      published: 'Published',
      archived: 'Archived',
      archivedAt: 'Archived on',
      archivedDescription:
        'Archived articles are hidden from visitors. Publishing again restores access at the original link.',
      refresh: 'Refresh',
      cancel: 'Cancel',
      metadataError: 'Categories or tags are unavailable. Showing IDs.',
      missingRevision:
        'The article version is missing. Refresh the list and try again.',
      bodyUnavailable:
        'The archived article body is unavailable. Check its storage before restoring it.',
      imageUnavailable:
        'An article image is unavailable. Ask the uploader to upload the original file again before restoring.',
      conflict:
        'The article changed or was removed. Review the latest list before trying again.',
      failure: 'The action failed. Try again or refresh the list.',
      changes: {
        archive: {
          label: 'Archive',
          confirm: 'Confirm archive',
          warning:
            'Visitors will no longer see the article. You can publish it again from Archived using the original link.',
          success: 'Article archived.',
        },
        restore: {
          label: 'Publish again',
          confirm: 'Confirm publication',
          warning:
            'The article will be public again. Visitors can read it at the original link.',
          success: 'Article published again.',
        },
        delete: {
          label: 'Delete',
          confirm: 'Confirm deletion',
          warning: 'You cannot restore a deleted article from this dashboard.',
          success: 'Article deleted.',
        },
      },
      editorTitle: (editing) => (editing ? 'Edit article' : 'New article'),
      description:
        'Search, review, and open the authoring workflow for published content.',
      editorDescription: (editing) =>
        editing
          ? 'Update the article metadata and content.'
          : 'Create an article draft with the required metadata.',
      newArticle: 'New article',
      createArticle: 'Create article',
      saveChanges: 'Save changes',
      abstract: 'Abstract',
      content: 'Content',
      categoryId: 'Category ID',
      author: 'Author',
      tagsPlaceholder: 'tag-a, tag-b',
      untitled: 'Untitled',
    },
    models: {
      service: 'Model service',
      name: 'Name',
      searchModel: 'Search model services',
      id: 'ID',
      model: 'Model',
      baseUrl: 'Base URL',
      authMode: 'Authentication',
      supportsImages: 'Supports image input',
      noAuth: 'No authentication',
      bearerAuth: 'Bearer token',
      credential: 'Credential',
      credentialNotRequired: 'Not required',
      credentialConfigured: 'Configured',
      credentialMissing: 'Missing',
      status: 'Status',
      enabledStatus: 'Enabled',
      disabledStatus: 'Disabled',
      defaultStatus: 'Default',
      defaultLabel: 'Default model',
      notDefaultLabel: 'Not default',
      order: 'Order',
      updated: 'Updated',
      actions: 'Actions',
      edit: 'Edit',
      delete: 'Delete',
      enable: 'Enable',
      disable: 'Disable',
      setDefault: 'Set default',
      modelId: 'Model ID',
      displayName: 'Display name',
      sortOrder: 'Sort order',
      enabled: 'Enabled',
      isDefault: 'Use as default model',
      apiKey: 'API Key',
      apiKeyPlaceholder: 'Enter only when creating or replacing a credential',
      apiKeyKeepHint: 'Leave blank to keep the current server-side credential.',
      title: 'AI model management',
      description:
        'Manage public AI models, authentication, availability, and the default model. Keys remain server-side.',
      newModel: 'New model',
      editorTitle: (editing) => (editing ? 'Edit model' : 'New model'),
      editorDescription:
        'Public models are called by the Sun World server; browsers never connect to model endpoints directly.',
      saveChanges: 'Save changes',
      createModel: 'Create model',
      confirmDelete: (name) => `Delete model “${name}”?`,
      defaultProtected:
        'The default model cannot be disabled or deleted. Set another default model first.',
    },
    logs: {
      eyebrow: 'Security',
      level: 'Level',
      allLevels: 'All levels',
      applyFilters: 'Apply filters',
      count: 'Count',
      retry: 'Retry',
      empty: 'No audit events',
      auditEvents: 'Audit events',
      retention: (files, maxBytes) =>
        `Retaining ${files} log files, ${maxBytes} per file maximum`,
      time: 'Time',
      severity: 'Severity',
      eventType: 'Event type',
      eventPlaceholder: 'request_completed',
      method: 'Method',
      route: 'Route',
      status: 'Status',
      duration: 'Duration',
      requestId: 'Request ID',
      title: 'Audit logs',
      description:
        'Filter by exact request ID. Only the latest 100 matching events are shown. Older records may have expired.',
      refresh: 'Refresh',
      severityLabels: {
        debug: 'Debug',
        info: 'Info',
        warning: 'Warning',
        error: 'Error',
        critical: 'Critical',
      },
    },
    dictionaries: {
      code: 'Code',
      name: 'Name',
      searchCode: 'Search code',
      searchName: 'Search name',
      description: 'Description',
      status: 'Status',
      enabled: 'Enabled',
      updated: 'Updated',
      actions: 'Actions',
      items: 'Items',
      edit: 'Edit',
      delete: 'Delete',
      value: 'Value',
      label: 'Label',
      color: 'Color',
      order: 'Order',
      title: 'Dictionary types',
      pageDescription:
        'Manage reusable enabled values used by administrative tables and forms.',
      newDictionary: 'New dictionary',
      itemTitle: (code) => `Items: ${code}`,
      itemDescription: (name) => `Enabled values for ${name}.`,
      backToTypes: 'Back to types',
      newItem: 'New item',
      dictionaryItem: 'Dictionary item',
      dictionaryType: 'Dictionary type',
      changesApplied: 'Changes are applied immediately after saving.',
      save: 'Save',
      confirmTypeDelete: (code) => `Delete dictionary ${code}?`,
      confirmItemDelete: (value) => `Delete dictionary item ${value}?`,
    },
  },
}

export function useManageCopy() {
  return manageCopies[useManageLocale()]
}

export function useManageLocale(): ManageLocale {
  const language = useSyncExternalStore(
    (onStoreChange) => {
      i18n.on('languageChanged', onStoreChange)
      return () => i18n.off('languageChanged', onStoreChange)
    },
    () => i18n.language,
    () => i18n.language
  )
  return language?.startsWith('en') ? 'en' : 'zh'
}

export function getManageCopy(locale: ManageLocale) {
  return manageCopies[locale]
}
