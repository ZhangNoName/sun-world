---
category: 前端
tags: [Monorepo, pnpm, 依赖管理]
article_type: howto
abstract: 使用 pnpm 的 --filter 参数为指定子项目安装依赖，说明包名匹配、根目录工具依赖和多个子项目共用依赖时的处理方式。
---

# 〖前端〗pnpm 指定子项目安装依赖及常见问题解决指南

在 Monorepo 项目中，给某个子项目安装依赖时，可以先进入对应目录再执行命令。但项目比较多的时候，来回切换目录容易弄错位置。这里介绍另一种方式：在根目录通过 `--filter` 指定要操作的子项目。

本文假设已经安装项目要求的 Node.js 和 pnpm，并且项目使用 pnpm workspace。下面的目录和包名是示例，执行时需要替换成自己项目中的配置。

## 一、pnpm 的子项目选择方式 {#package-selection}

### 1.1 什么是 --filter？ {#filter-purpose}

`--filter` 用来限定命令作用的包。比如仓库中有前台和后台两个项目，只给前台安装依赖时，可以先选中前台对应的包，再执行 `add`。

常用的选择方式有两种：

- **按包名选择**：匹配子项目 `package.json` 中的 `name`。
- **按目录选择**：匹配相对于当前工作目录的路径。

需要注意，包名不一定和文件夹名称相同。具体匹配规则可以参考 [pnpm Filtering 文档](https://pnpm.io/filtering)。

### 1.2 项目结构示例 {#workspace-layout}

假设项目目录如下：

```text
project-root/
├── apps/
│   ├── web/
│   │   └── package.json
│   └── admin/
│       └── package.json
├── package.json
└── pnpm-workspace.yaml
```

其中 `pnpm-workspace.yaml` 配置为：

```yaml
packages:
  - 'apps/*'
```

`apps/web/package.json` 中的包名为 `@demo/web`，`apps/admin/package.json` 中的包名为 `@demo/admin`。两者都应有各自的 `package.json`；只有文件夹并不会自动成为可操作的包。[Workspace 配置说明](https://pnpm.io/workspaces)

## 二、依赖安装问题及解决方案 {#installation-problems}

### 问题 1：如何在根目录给前台安装依赖？ {#install-web-dependency}

如果 `vue-router` 只用于前台，可以在仓库根目录执行：

```bash
pnpm --filter '@demo/web' add vue-router@4
```

这里假设前台使用 Vue 3，因此示例选择 Vue Router 4。安装后，检查 `apps/web/package.json` 的 `dependencies`，其中应新增 `vue-router`。

如果不想记包名，也可以按目录选择：

```bash
pnpm --filter './apps/web' add vue-router@4
```

以上两条命令选择一种即可。目录写法以当前工作目录为基准，所以这里需要在仓库根目录执行。

### 问题 2：为什么没有匹配到子项目？ {#no-package-match}

如果命令提示没有匹配到项目，先检查选择条件。例如文件夹叫 `web`，但包名是 `@demo/frontend`，继续使用 `@demo/web` 就无法选中。

可以按下面的顺序检查：

1. 查看目标目录中的 `package.json`，确认 `name`。
2. 查看根目录的 `pnpm-workspace.yaml`，确认目标目录包含在 `packages` 配置中。
3. 使用目录匹配时，确认当前所在目录。

在脚本中还可以加上 `--fail-if-no-match`：

```bash
pnpm --filter '@demo/web' --fail-if-no-match add vue-router@4
```

这样没有匹配结果时，命令会以非零状态退出，方便脚本发现问题。它只是让匹配失败更明显，**不会修复包名或 workspace 配置**。[参数说明](https://pnpm.io/filtering#--fail-if-no-match)

### 问题 3：多个子项目都需要同一个依赖怎么办？ {#shared-dependency}

如果前台和后台都需要 `vue-router`，可以分别给两个项目添加：

```bash
pnpm --filter '@demo/web' add vue-router@4
pnpm --filter '@demo/admin' add vue-router@4
```

安装后，两个项目的 `package.json` 都应声明这个依赖。这里假设后台也使用 Vue 3；如果技术栈或版本不同，需要分别选择兼容版本。

需要注意，**共用同一个依赖，不代表只在根目录声明就够了**。每个直接使用该依赖的子项目都应表达自己的依赖关系，否则只看子项目的 `package.json`，无法知道它实际需要哪些包。

根目录安装的包在某些目录布局下可能被子项目解析到，但这不能代替子项目的依赖声明。`--filter` 决定的是给谁添加依赖；依赖文件如何存储和链接由 pnpm 管理，不应把两件事混在一起。

### 问题 4：哪些依赖适合安装到根目录？ {#root-tools}

如果工具由根目录脚本统一调用，例如统一格式化使用的 Prettier，可以在根目录执行：

```bash
pnpm add -Dw prettier
```

其中 `-D` 表示开发依赖，`-w` 表示添加到 workspace 根目录。执行后应检查根目录的 `package.json`，确认 `prettier` 位于 `devDependencies`。[pnpm add 参数说明](https://pnpm.io/cli/add)

如果只是给前台增加业务依赖，仍然使用前面的 `--filter`。是否装到根目录，取决于谁负责调用这个包。

## 三、安装后如何确认 {#verify-installation}

安装完成后，可以先查看改动：

```bash
git diff -- package.json apps/web/package.json apps/admin/package.json pnpm-lock.yaml
```

主要确认以下几点：

- 给前台安装的依赖，是否写到了前台的 `package.json`。
- 两个项目都使用的依赖，是否分别声明。
- 根目录的工具依赖，是否放到了根目录的 `devDependencies`。

最后运行目标项目已有的构建或检查脚本。例如前台定义了 `build` 脚本时，可以执行：

```bash
pnpm --filter '@demo/web' run build
```

依赖声明正确只是第一步，构建是否通过还取决于版本兼容性和项目代码。本文命令依据官方文档整理，未在上述示例工程中执行安装和构建。
