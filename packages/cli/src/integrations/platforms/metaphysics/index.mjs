import { defineIntegrationAdapter } from '../../adapter-contract.mjs'
import { fixedCommand } from '../../command-utils.mjs'
import { dailyProbe, metaphysicsManifest } from './manifest.mjs'

export const metaphysicsAdapter = defineIntegrationAdapter({
  manifest: metaphysicsManifest,
  validateDoctorResult(result) {
    const data = result?.data
    const methods = data?.fortune?.methods
    const almanac =
      Array.isArray(methods) && methods.every((method) => isText(method?.id))
        ? methods.find((method) => method.id === 'almanac')
        : undefined
    if (
      result?.ok !== true ||
      result?.module !== 'daily' ||
      result?.schema_version !== '1.0' ||
      data?.date !== dailyProbe.date ||
      data?.timezone !== dailyProbe.timezone ||
      !isText(almanac?.summary) ||
      !isText(almanac?.data?.lunar_date) ||
      !isTextList(almanac?.data?.yi) ||
      !isTextList(almanac?.data?.ji)
    ) {
      throw new Error(
        '观象引擎与 Sun World 的聊天黄历不兼容，请更新到支持 fortune.methods 中 almanac 摘要、农历和宜忌字段的版本。'
      )
    }
  },
  buildCommand({ capability }) {
    const [module] = capability.id.split('.')
    return fixedCommand([module, '--input', '-'])
  },
})

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function isTextList(value) {
  return Array.isArray(value) && value.every(isText)
}
