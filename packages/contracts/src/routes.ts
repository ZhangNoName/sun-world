export const API_ROUTES = {
  health: {
    health: '/healthz',
    ready: '/readyz',
  },
  base: {
    summary: '/base/',
    categories: '/base/blog/category',
    tags: '/base/blog/tag',
  },
  blog: {
    list: '/blogs/',
    detail: '/blogs/{blog_id}',
    comments: '/blogs/{blog_id}/comments',
    views: '/blogs/{blog_id}/views',
    history: '/blogs/{blog_id}/history',
    revision: '/blogs/{blog_id}/history/{revision}',
    drafts: '/blogs/drafts',
    draft: '/blogs/drafts/{draft_id}',
    publish: '/blogs/drafts/{draft_id}/publish',
    schedule: '/blogs/drafts/{draft_id}/schedule',
    scheduling: '/blogs/scheduling',
    media: '/blogs/media',
    mediaItem: '/blogs/media/{media_id}',
    mediaPreview: '/blogs/media/{media_id}/preview',
    articleImage: '/blogs/{blog_id}/media/{media_id}',
    archived: '/blogs/archived',
    archive: '/blogs/{blog_id}/archive',
    create: '/blogs/',
    delete: '/blogs/{blog_id}',
    update: '/blogs/{blog_id}',
  },
  auth: {
    login: '/auth/login',
    register: '/auth/register',
    logout: '/auth/logout',
    refreshToken: '/auth/refresh_token',
    session: '/auth/session',
    capabilities: '/auth/capabilities',
    resetPasswordRequest: '/auth/reset_password/request',
    resetPassword: '/auth/reset_password',
    methods: '/auth/methods',
    verificationRequest: '/auth/verification/request',
    verificationComplete: '/auth/verification/complete',
    oauthStart: '/auth/oauth/{provider}/start',
    oauthCallback: '/auth/oauth/{provider}/callback',
    connections: '/auth/connections',
    connectionVerificationRequest: '/auth/connections/verification/request',
    connectionVerificationComplete: '/auth/connections/verification/complete',
  },
  user: {
    me: '/user/me',
  },
  admin: {
    metrics: '/admin/metrics',
    metricsHistory: '/admin/metrics/history',
    telemetry: '/admin/telemetry',
    alerts: '/admin/alerts',
    alertActions: '/admin/alerts/actions',
    logs: '/admin/logs',
    comments: '/admin/comments',
    pendingComments: '/admin/comments/summary',
    recentPublications: '/admin/publications/recent',
    comment: '/admin/comments/{comment_id}',
    aiMetrics: '/admin/ai/metrics',
    aiOutcomes: '/admin/ai/outcomes',
    aiProviders: '/admin/ai/providers',
    aiProvider: '/admin/ai/providers/{provider_id}',
    dictionaryTypes: '/admin/dictionaries/types',
    dictionaryType: '/admin/dictionaries/types/{type_id}',
    dictionaryItems: '/admin/dictionaries/types/{type_id}/items',
    dictionaryItem: '/admin/dictionaries/types/{type_id}/items/{item_id}',
  },
  dictionaries: {
    read: '/dictionaries/{code}',
  },
  ai: {
    chat: '/ai/chat',
    chatStream: '/ai/chat_stream',
    chatChunkStream: '/ai/chat-chunk-stream',
    generateImage: '/ai/generate-image',
    readImage: '/ai/read-image',
    blogQaCapabilities: '/ai/v1/blog-qa/capabilities',
    blogQaRunStream: '/ai/v1/blog-qa/runs/stream',
    blogQaRun: '/ai/v1/blog-qa/runs/{run_id}',
    blogQaCancel: '/ai/v1/blog-qa/runs/{run_id}/cancel',
    providers: '/ai/v1/providers',
    metaphysicsAvailability: '/ai/v1/metaphysics/availability',
    providerProfiles: '/ai/v1/provider-profiles',
    personas: '/ai/v1/personas',
    persona: '/ai/v1/personas/{persona_id}',
    skills: '/ai/v1/skills',
    skill: '/ai/v1/skills/{skill_id}',
    conversations: '/ai/v1/conversations',
    conversation: '/ai/v1/conversations/{conversation_id}',
    message: '/ai/v1/messages/{message_id}',
    attachment: '/ai/v1/messages/{message_id}/attachments/{ordinal}',
    messageFeedback: '/ai/v1/messages/{message_id}/feedback',
    runStream: '/ai/v1/runs/stream',
    mcpConnections: '/ai/v1/mcp/connections',
    mcpConnection: '/ai/v1/mcp/connections/{connection_id}',
    mcpDiscover: '/ai/v1/mcp/connections/{connection_id}/discover',
    mcpTools: '/ai/v1/mcp/connections/{connection_id}/tools',
    mcpToolCall:
      '/ai/v1/mcp/connections/{connection_id}/tools/{tool_name}/call',
  },
  integrations: {
    connectors: '/integrations/v1/connectors',
    connector: '/integrations/v1/connectors/{adapter_id}',
  },
  telemetry: {
    events: '/telemetry/events',
  },
} as const

export const API_ROUTE_GROUPS = {
  public: [
    API_ROUTES.health.health,
    API_ROUTES.health.ready,
    API_ROUTES.base.summary,
    API_ROUTES.base.categories,
    API_ROUTES.base.tags,
    API_ROUTES.blog.list,
    API_ROUTES.blog.detail,
    API_ROUTES.blog.comments,
    API_ROUTES.blog.views,
    API_ROUTES.blog.articleImage,
    API_ROUTES.auth.methods,
    API_ROUTES.auth.capabilities,
    API_ROUTES.auth.verificationRequest,
    API_ROUTES.auth.verificationComplete,
    API_ROUTES.auth.oauthStart,
    API_ROUTES.auth.oauthCallback,
    API_ROUTES.ai.chat,
    API_ROUTES.ai.chatStream,
    API_ROUTES.ai.chatChunkStream,
    API_ROUTES.ai.blogQaCapabilities,
    API_ROUTES.ai.providers,
    API_ROUTES.ai.metaphysicsAvailability,
    API_ROUTES.ai.runStream,
    API_ROUTES.integrations.connectors,
    API_ROUTES.integrations.connector,
    API_ROUTES.telemetry.events,
    API_ROUTES.dictionaries.read,
  ],
  authRequired: [
    API_ROUTES.ai.blogQaRunStream,
    API_ROUTES.ai.blogQaRun,
    API_ROUTES.ai.blogQaCancel,
    API_ROUTES.auth.logout,
    API_ROUTES.auth.refreshToken,
    API_ROUTES.auth.session,
    API_ROUTES.auth.connections,
    API_ROUTES.auth.connectionVerificationRequest,
    API_ROUTES.auth.connectionVerificationComplete,
    API_ROUTES.user.me,
    API_ROUTES.admin.metrics,
    API_ROUTES.admin.metricsHistory,
    API_ROUTES.admin.telemetry,
    API_ROUTES.admin.alerts,
    API_ROUTES.admin.alertActions,
    API_ROUTES.admin.logs,
    API_ROUTES.admin.comments,
    API_ROUTES.admin.pendingComments,
    API_ROUTES.admin.recentPublications,
    API_ROUTES.admin.comment,
    API_ROUTES.admin.aiMetrics,
    API_ROUTES.admin.aiOutcomes,
    API_ROUTES.admin.aiProviders,
    API_ROUTES.admin.aiProvider,
    API_ROUTES.admin.dictionaryTypes,
    API_ROUTES.admin.dictionaryType,
    API_ROUTES.admin.dictionaryItems,
    API_ROUTES.admin.dictionaryItem,
    API_ROUTES.blog.history,
    API_ROUTES.blog.revision,
    API_ROUTES.blog.drafts,
    API_ROUTES.blog.draft,
    API_ROUTES.blog.publish,
    API_ROUTES.blog.schedule,
    API_ROUTES.blog.scheduling,
    API_ROUTES.blog.media,
    API_ROUTES.blog.mediaItem,
    API_ROUTES.blog.mediaPreview,
    API_ROUTES.blog.archived,
    API_ROUTES.blog.archive,
    API_ROUTES.blog.delete,
    API_ROUTES.blog.update,
    API_ROUTES.ai.providerProfiles,
    API_ROUTES.ai.personas,
    API_ROUTES.ai.persona,
    API_ROUTES.ai.skills,
    API_ROUTES.ai.skill,
    API_ROUTES.ai.conversations,
    API_ROUTES.ai.conversation,
    API_ROUTES.ai.message,
    API_ROUTES.ai.attachment,
    API_ROUTES.ai.messageFeedback,
    API_ROUTES.ai.mcpConnections,
    API_ROUTES.ai.mcpConnection,
    API_ROUTES.ai.mcpDiscover,
    API_ROUTES.ai.mcpTools,
    API_ROUTES.ai.mcpToolCall,
  ],
} as const

export const API_ROUTE_METHODS = {
  'ai.blogQaCapabilities': {
    path: API_ROUTES.ai.blogQaCapabilities,
    method: 'GET',
  },
  'ai.blogQaRunStream': { path: API_ROUTES.ai.blogQaRunStream, method: 'POST' },
  'ai.blogQaRun': { path: API_ROUTES.ai.blogQaRun, method: 'GET' },
  'ai.blogQaCancel': { path: API_ROUTES.ai.blogQaCancel, method: 'POST' },
  'blog.views': { path: API_ROUTES.blog.views, method: 'POST' },
  'blog.history': { path: API_ROUTES.blog.history, method: 'GET' },
  'blog.revision': { path: API_ROUTES.blog.revision, method: 'GET' },
  'blog.drafts': { path: API_ROUTES.blog.drafts, method: 'GET' },
  'blog.draft': { path: API_ROUTES.blog.draft, method: 'GET' },
  'blog.saveDraft': { path: API_ROUTES.blog.draft, method: 'PUT' },
  'blog.publish': { path: API_ROUTES.blog.publish, method: 'POST' },
  'blog.schedule': { path: API_ROUTES.blog.schedule, method: 'PUT' },
  'blog.scheduling': { path: API_ROUTES.blog.scheduling, method: 'GET' },
  'blog.media.list': { path: API_ROUTES.blog.media, method: 'GET' },
  'blog.media.upload': { path: API_ROUTES.blog.media, method: 'POST' },
  'blog.media.delete': { path: API_ROUTES.blog.mediaItem, method: 'DELETE' },
  'blog.media.preview': { path: API_ROUTES.blog.mediaPreview, method: 'GET' },
  'blog.articleImage': { path: API_ROUTES.blog.articleImage, method: 'GET' },
  'blog.archived': { path: API_ROUTES.blog.archived, method: 'GET' },
  'blog.archive': { path: API_ROUTES.blog.archive, method: 'PUT' },
  'blog.comments.list': { path: API_ROUTES.blog.comments, method: 'GET' },
  'blog.comments.create': { path: API_ROUTES.blog.comments, method: 'POST' },
  'admin.comments': { path: API_ROUTES.admin.comments, method: 'GET' },
  'admin.pendingComments': {
    path: API_ROUTES.admin.pendingComments,
    method: 'GET',
  },
  'admin.recentPublications': {
    path: API_ROUTES.admin.recentPublications,
    method: 'GET',
  },
  'admin.comment.review': { path: API_ROUTES.admin.comment, method: 'PUT' },
  'admin.aiMetrics': { path: API_ROUTES.admin.aiMetrics, method: 'GET' },
  'admin.aiOutcomes': { path: API_ROUTES.admin.aiOutcomes, method: 'GET' },
  'health.health': {
    path: API_ROUTES.health.health,
    method: 'GET',
  },
  'health.ready': {
    path: API_ROUTES.health.ready,
    method: 'GET',
  },
  'base.summary': {
    path: API_ROUTES.base.summary,
    method: 'GET',
  },
  'base.categories': {
    path: API_ROUTES.base.categories,
    method: 'GET',
  },
  'base.tags': {
    path: API_ROUTES.base.tags,
    method: 'GET',
  },
  'blog.list': {
    path: API_ROUTES.blog.list,
    method: 'GET',
  },
  'blog.detail': {
    path: API_ROUTES.blog.detail,
    method: 'GET',
  },
  'blog.create': {
    path: API_ROUTES.blog.create,
    method: 'POST',
  },
  'blog.delete': {
    path: API_ROUTES.blog.delete,
    method: 'DELETE',
  },
  'blog.update': {
    path: API_ROUTES.blog.update,
    method: 'PUT',
  },
  'auth.login': {
    path: API_ROUTES.auth.login,
    method: 'POST',
  },
  'auth.register': {
    path: API_ROUTES.auth.register,
    method: 'POST',
  },
  'auth.logout': {
    path: API_ROUTES.auth.logout,
    method: 'POST',
  },
  'auth.refreshToken': {
    path: API_ROUTES.auth.refreshToken,
    method: 'POST',
  },
  'auth.resetPasswordRequest': {
    path: API_ROUTES.auth.resetPasswordRequest,
    method: 'POST',
  },
  'auth.resetPassword': {
    path: API_ROUTES.auth.resetPassword,
    method: 'POST',
  },
  'auth.methods': {
    path: API_ROUTES.auth.methods,
    method: 'GET',
  },
  'auth.verificationRequest': {
    path: API_ROUTES.auth.verificationRequest,
    method: 'POST',
  },
  'auth.verificationComplete': {
    path: API_ROUTES.auth.verificationComplete,
    method: 'POST',
  },
  'auth.oauthStart': {
    path: API_ROUTES.auth.oauthStart,
    method: 'GET',
  },
  'auth.oauthCallback': {
    path: API_ROUTES.auth.oauthCallback,
    method: 'GET',
  },
  'auth.capabilities': {
    path: API_ROUTES.auth.capabilities,
    method: 'GET',
  },
  'auth.session': {
    path: API_ROUTES.auth.session,
    method: 'GET',
  },
  'auth.connections': {
    path: API_ROUTES.auth.connections,
    method: 'GET',
  },
  'auth.connectionVerificationRequest': {
    path: API_ROUTES.auth.connectionVerificationRequest,
    method: 'POST',
  },
  'auth.connectionVerificationComplete': {
    path: API_ROUTES.auth.connectionVerificationComplete,
    method: 'POST',
  },
  'user.me': {
    path: API_ROUTES.user.me,
    method: 'GET',
  },
  'admin.metrics': {
    path: API_ROUTES.admin.metrics,
    method: 'GET',
  },
  'admin.metricsHistory': {
    path: API_ROUTES.admin.metricsHistory,
    method: 'GET',
  },
  'admin.telemetry': {
    path: API_ROUTES.admin.telemetry,
    method: 'GET',
  },
  'admin.alerts': {
    path: API_ROUTES.admin.alerts,
    method: 'GET',
  },
  'admin.alertActions': { path: API_ROUTES.admin.alertActions, method: 'PUT' },
  'admin.logs': {
    path: API_ROUTES.admin.logs,
    method: 'GET',
  },
  'admin.aiProviders.list': {
    path: API_ROUTES.admin.aiProviders,
    method: 'GET',
  },
  'admin.aiProviders.create': {
    path: API_ROUTES.admin.aiProviders,
    method: 'POST',
  },
  'admin.aiProvider.update': {
    path: API_ROUTES.admin.aiProvider,
    method: 'PUT',
  },
  'admin.aiProvider.delete': {
    path: API_ROUTES.admin.aiProvider,
    method: 'DELETE',
  },
  'admin.dictionaryTypes.list': {
    path: API_ROUTES.admin.dictionaryTypes,
    method: 'GET',
  },
  'admin.dictionaryTypes.create': {
    path: API_ROUTES.admin.dictionaryTypes,
    method: 'POST',
  },
  'admin.dictionaryType.update': {
    path: API_ROUTES.admin.dictionaryType,
    method: 'PUT',
  },
  'admin.dictionaryType.delete': {
    path: API_ROUTES.admin.dictionaryType,
    method: 'DELETE',
  },
  'admin.dictionaryItems.list': {
    path: API_ROUTES.admin.dictionaryItems,
    method: 'GET',
  },
  'admin.dictionaryItems.create': {
    path: API_ROUTES.admin.dictionaryItems,
    method: 'POST',
  },
  'admin.dictionaryItem.update': {
    path: API_ROUTES.admin.dictionaryItem,
    method: 'PUT',
  },
  'admin.dictionaryItem.delete': {
    path: API_ROUTES.admin.dictionaryItem,
    method: 'DELETE',
  },
  'dictionaries.read': {
    path: API_ROUTES.dictionaries.read,
    method: 'GET',
  },
  'ai.chat': {
    path: API_ROUTES.ai.chat,
    method: 'POST',
  },
  'ai.chatStream': {
    path: API_ROUTES.ai.chatStream,
    method: 'POST',
  },
  'ai.chatChunkStream': {
    path: API_ROUTES.ai.chatChunkStream,
    method: 'POST',
  },
  'ai.generateImage': {
    path: API_ROUTES.ai.generateImage,
    method: 'POST',
  },
  'ai.readImage': {
    path: API_ROUTES.ai.readImage,
    method: 'POST',
  },
  'ai.providers': {
    path: API_ROUTES.ai.providers,
    method: 'GET',
  },
  'ai.metaphysicsAvailability': {
    path: API_ROUTES.ai.metaphysicsAvailability,
    method: 'GET',
  },
  'ai.providerProfiles.list': {
    path: API_ROUTES.ai.providerProfiles,
    method: 'GET',
  },
  'ai.providerProfiles.save': {
    path: API_ROUTES.ai.providerProfiles,
    method: 'POST',
  },
  'ai.personas.list': {
    path: API_ROUTES.ai.personas,
    method: 'GET',
  },
  'ai.personas.create': {
    path: API_ROUTES.ai.personas,
    method: 'POST',
  },
  'ai.persona.get': {
    path: API_ROUTES.ai.persona,
    method: 'GET',
  },
  'ai.persona.update': {
    path: API_ROUTES.ai.persona,
    method: 'PUT',
  },
  'ai.persona.delete': {
    path: API_ROUTES.ai.persona,
    method: 'DELETE',
  },
  'ai.skills.list': {
    path: API_ROUTES.ai.skills,
    method: 'GET',
  },
  'ai.skills.create': {
    path: API_ROUTES.ai.skills,
    method: 'POST',
  },
  'ai.skill.get': {
    path: API_ROUTES.ai.skill,
    method: 'GET',
  },
  'ai.skill.update': {
    path: API_ROUTES.ai.skill,
    method: 'PUT',
  },
  'ai.skill.delete': {
    path: API_ROUTES.ai.skill,
    method: 'DELETE',
  },
  'ai.conversations.list': {
    path: API_ROUTES.ai.conversations,
    method: 'GET',
  },
  'ai.conversations.create': {
    path: API_ROUTES.ai.conversations,
    method: 'POST',
  },
  'ai.conversation': {
    path: API_ROUTES.ai.conversation,
    method: 'GET',
  },
  'ai.conversation.update': {
    path: API_ROUTES.ai.conversation,
    method: 'PATCH',
  },
  'ai.conversation.delete': {
    path: API_ROUTES.ai.conversation,
    method: 'DELETE',
  },
  'ai.message': {
    path: API_ROUTES.ai.message,
    method: 'PATCH',
  },
  'ai.attachment': {
    path: API_ROUTES.ai.attachment,
    method: 'GET',
  },
  'ai.messageFeedback': {
    path: API_ROUTES.ai.messageFeedback,
    method: 'PUT',
  },
  'ai.runStream': {
    path: API_ROUTES.ai.runStream,
    method: 'POST',
  },
  'ai.mcpConnections.list': {
    path: API_ROUTES.ai.mcpConnections,
    method: 'GET',
  },
  'ai.mcpConnections.create': {
    path: API_ROUTES.ai.mcpConnections,
    method: 'POST',
  },
  'ai.mcpConnection.update': {
    path: API_ROUTES.ai.mcpConnection,
    method: 'PUT',
  },
  'ai.mcpConnection.delete': {
    path: API_ROUTES.ai.mcpConnection,
    method: 'DELETE',
  },
  'ai.mcpDiscover': {
    path: API_ROUTES.ai.mcpDiscover,
    method: 'POST',
  },
  'ai.mcpTools': {
    path: API_ROUTES.ai.mcpTools,
    method: 'GET',
  },
  'ai.mcpToolCall': {
    path: API_ROUTES.ai.mcpToolCall,
    method: 'POST',
  },
  'integrations.connectors': {
    path: API_ROUTES.integrations.connectors,
    method: 'GET',
  },
  'integrations.connector': {
    path: API_ROUTES.integrations.connector,
    method: 'GET',
  },
  'telemetry.events': {
    path: API_ROUTES.telemetry.events,
    method: 'POST',
  },
} as const

export type ApiRouteGroup = keyof typeof API_ROUTE_GROUPS
export type ApiRoute =
  | (typeof API_ROUTE_GROUPS.public)[number]
  | (typeof API_ROUTE_GROUPS.authRequired)[number]
  | typeof API_ROUTES.auth.login
  | typeof API_ROUTES.auth.register
  | typeof API_ROUTES.auth.resetPasswordRequest
  | typeof API_ROUTES.auth.resetPassword
  | typeof API_ROUTES.blog.create
  | typeof API_ROUTES.ai.generateImage
  | typeof API_ROUTES.ai.readImage
