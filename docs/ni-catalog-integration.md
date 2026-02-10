# 在 `ni` 中集成 `nip` 能力的设计文档

## 背景

`@antfu/nip` 的核心价值是：在安装依赖时理解并使用 workspace catalog，自动复用已有版本来源（workspace / catalog），必要时再让用户选择 catalog，并补齐 catalog 条目。

当前 `@antfu/ni` 的 `ni` 命令主要负责“按包管理器映射安装命令”，尚未在参数层做 catalog-aware 处理。

目标是在不破坏 `ni` 现有职责和兼容性的前提下，把 `nip` 的核心体验并入 `ni`。

## 官方机制调研结论

1. pnpm
- catalog 定义在 `pnpm-workspace.yaml` 的 `catalog` / `catalogs`。
- 依赖中可引用 `catalog:` 或 `catalog:<name>`。
- `catalogMode` 默认 `manual`，`pnpm add` 并不会自动把新依赖加入 catalog。

2. Yarn (Berry)
- catalog 定义在 `.yarnrc.yml` 的 `catalog` / `catalogs`。
- 依赖中可引用 `catalog:` 或 `catalog:<name>`。
- catalog 插件从 Yarn `4.10.0` 开始默认内置。

3. Bun
- catalog 定义在 workspace root `package.json`，推荐放在 `workspaces.catalog` / `workspaces.catalogs`，顶层 `catalog` / `catalogs` 也支持。
- 依赖中可引用 `catalog:` 或 `catalog:<name>`。
- catalog 仅在 workspace 场景可用。

## 设计目标

1. 在 `ni` 的安装流程中自动识别并应用 catalog/workspace 版本来源。
2. 优先无提示自动决策，无法自动决策时再交互。
3. 在非交互场景（CI / programmatic）不阻塞执行。
4. 对参数解析保持保守，避免误判复杂命令参数。

## 非目标

1. 不重构 `parseNi` 的命令映射职责。
2. 不引入全量 npm 元信息策略或复杂版本求解器。
3. 不尝试覆盖所有复杂 CLI 参数组合；复杂场景回退到原行为。

## 用户体验与行为规则

### 触发条件

仅在以下条件同时满足时启用 catalog 集成逻辑：

1. 当前命令语义为“add dependency”（不是 `install`/`--frozen`/`-g`）。
2. 参数形态可安全识别依赖列表（保守策略）。
3. 当前 agent 为 `pnpm` / `yarn@berry` / `bun`。
4. 发现该 agent 对应的 catalog 配置文件且存在可用 catalog（`catalog` 或 `catalogs`）。

### 自动决策优先级

对每个待安装依赖（用户没有显式写版本）按以下顺序：

1. 如果是 workspace 本地包，使用 `workspace:*`。
2. 如果在某个 catalog 中已存在条目，直接使用对应 catalog 引用。
3. 否则：
   - 交互模式：让用户选择 catalog（可选“跳过 catalog”）。
   - 非交互模式：保留原始依赖写法（回退原行为）。

### 选择后行为

当用户选择 catalog 且该依赖在该 catalog 里不存在时：

1. 解析 npm 最新版本并生成默认范围（`^x.y.z`）。
2. 写入 catalog 配置。
3. 依赖写入使用 `catalog:` / `catalog:<name>`。

## 技术方案

## 架构位置

新增 catalog 集成层，放在 `src/commands/ni.ts` 中调用（`parseNi` 之前）：

1. 解析参数并提取可处理依赖；
2. 加载 catalog 提供者（pnpm/yarn/bun）；
3. 计算每个依赖的来源与最终 spec；
4. 必要时交互与写回配置；
5. 返回改写后的参数再交给 `parseNi`。

这样可保持 `parseNi` 的纯命令映射语义，避免影响 programmatic API 兼容性。

## 模块拆分

新增 `src/catalog.ts`：

1. 参数解析：
- `parseSpec()`
- `splitInstallArgs()`

2. workspace 包发现：
- 复用 `tinyglobby`，基于 workspace root 搜索 `package.json` 名称集合。

3. provider 抽象：
- `CatalogProvider` 接口：`read()`, `write()`, `resolveRoot()`
- `pnpm`, `yarn`, `bun` 三个 provider

4. 版本解析：
- npm registry `/<name>/latest` 获取版本，失败则提示并回退。

5. 执行入口：
- `resolveCatalogInstallArgs(agent, args, ctx)`。

## 配置读写策略

1. pnpm / yarn 使用 YAML 解析与序列化。
2. bun 使用 JSON 读写（2 空格缩进）。
3. 写回前仅修改必要字段：`catalog` / `catalogs`。
4. 未触发修改时不写文件。

## 稳健性策略

1. 遇到无法安全识别参数时，直接回退原参数。
2. 非交互模式严禁 prompt。
3. 配置读取失败时不阻塞主流程，打印 warning 后回退。
4. npm 版本解析失败时不强制中断，允许继续普通安装。

## 测试设计

新增 `test/catalog/catalog.spec.ts`，覆盖：

1. `parseSpec`：普通包、scope 包、显式版本。
2. 已存在 catalog 自动命中，不触发 prompt。
3. workspace 包自动转 `workspace:*`。
4. 新包在交互选择 catalog 后写回配置并改写参数。
5. 非交互模式下新包不 prompt、回退原始参数。

测试以“功能行为”描述为主，不堆叠大量边界 case。

## 兼容性与风险

1. 复杂参数组合（尤其带值选项）不做激进解析，保证“宁可不处理，也不误处理”。
2. Yarn catalog 依赖 plugin 能力；无可用 catalog 配置时自动回退。
3. 配置序列化可能改变注释/格式（YAML 常见风险），后续可考虑保留注释的 AST 写回策略。

## 里程碑

1. 第一阶段（本次实现）
- `ni` 集成 catalog-aware add 流程。
- 支持 pnpm/yarn@berry/bun 三 provider。
- 完成核心单元测试与 lint/typecheck/test。

2. 第二阶段（可选）
- 增强复杂参数解析。
- 提供 `--catalog` 显式参数。
- 改进 YAML 注释保留。

## 参考资料

- pnpm Catalogs: https://pnpm.io/catalogs
- Yarn Catalogs: https://yarnpkg.com/features/catalogs
- Bun Catalogs: https://bun.sh/docs/pm/catalogs
