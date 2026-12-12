export const dailyProbe = Object.freeze({
  date: '2000-01-01',
  timezone: 'Asia/Shanghai',
})

export const metaphysicsManifest = {
  schemaVersion: '1',
  adapterId: 'metaphysics',
  displayName: '命运 · 观象',
  transport: 'cli',
  binary: {
    environmentVariable: 'SUN_WORLD_METAPHYSICS_CLI_PATH',
    officialSource: 'https://blog.sunworld.site/tools/metaphysics',
    inputMode: 'stdin-json',
    doctorArguments: ['daily', '--input', '-'],
    doctorStdin: JSON.stringify(dailyProbe),
  },
  capabilities: [
    {
      id: 'bazi.calculate',
      description: '根据出生日期和时区计算四柱与候选盘。',
      effect: 'read',
      required: ['date', 'timezone'],
    },
    {
      id: 'study.calculate',
      description: '根据出生资料或手工四柱研读十神与干支关系。',
      effect: 'read',
      required: [],
    },
    {
      id: 'cycles.calculate',
      outputLimit: 8 * 1024 * 1024,
      description: '根据出生资料或手工四柱计算指定流年的岁运关系。',
      effect: 'read',
      required: ['year'],
    },
    {
      id: 'daily.calculate',
      description: '根据日期、时区和选填个人资料计算日辰参考。',
      effect: 'read',
      required: ['date', 'timezone'],
    },
    {
      id: 'palm.calculate',
      description: '整理手别与已观察到的掌纹。',
      effect: 'read',
      required: ['hand', 'lines'],
    },
    {
      id: 'fengshui.calculate',
      description: '按测量方位和室内观察生成文化说明。',
      effect: 'read',
      required: [],
    },
    {
      id: 'iching.calculate',
      description: '根据自下而上的六爻计算本卦、变卦与动爻。',
      effect: 'read',
      required: ['lines'],
    },
    {
      id: 'route.calculate',
      description: '根据请求中的关键词匹配研习模块。',
      effect: 'read',
      required: ['request'],
    },
  ],
}
