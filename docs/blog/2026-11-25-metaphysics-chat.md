---
category: 工具
tags: [观象, AI 对话, 命令行]
article_type: announcement
stage: 本地验证
abstract: 在 Sun World 对话中查询四柱、六爻和黄历，也可以用本机命令读取完整的计算结果。
---

# 在 Sun World 对话中使用观象

在「工具箱」中打开「命运 · 观象」。站点已启用观象引擎时，点「打开 AI 对话」，键入 `/观象 易经 9 7 7 7 7 7`，引擎会从初爻向上读取六个数，得到本卦乾、初爻动、变卦姤。继续询问「初爻是什么意思」，当前对话的模型会根据结果解释术语。站点暂时无法计算时，说明页会显示本机运行方法。

## 一、在聊天中排盘 {#chat}

- **八字**　发送 `/观象 八字 2005-12-23 08:37 Asia/Shanghai`，结果为乙酉、戊子、辛巳、壬辰。如果出生时刻未知，可以只填日期。引擎会列出能确定的柱位，保留其余柱位的差异。
- **黄历**　发送 `/观象 黄历 2026-11-25` 可以查询当天的农历和传统宜忌。未指定时区时使用 `Asia/Shanghai`。

在对话里提交算例时，Sun World 服务端会收到输入。登录后，原始命令和计算结果保存在该账号的聊天记录中。后续向模型提问时，传入的是计算摘要。八字、卦象和黄历的解释用于传统文化研习。

## 二、完全在本机计算 {#local}

已安装观象引擎的用户也可以从 Sun World 命令行计算。把环境变量 `SUN_WORLD_METAPHYSICS_CLI_PATH` 指向本机 `metaphysics` 可执行文件，然后在 Sun World 仓库根目录运行：

```sh
corepack pnpm sun integrations run metaphysics iching.calculate --input-json '{"lines":[9,7,7,7,7,7]}'
```

这个入口在本机输出完整 JSON。使用自己的资料时，可通过 `--input-file` 读取本地 JSON 文件。运行 `corepack pnpm sun integrations inspect metaphysics` 可查看全部八个模块的用途。
