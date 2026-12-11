# Agent Note: 按工作区继承权限

Status: implemented

[English](2026-12-11-workspace-permission-inheritance.md) | 中文

## Problem

权限预设原本只按 Session 选择，而唯一持久的未来会话默认值是进程级的 `permission.defaultPreset`。用户在某个工作区的 Session 中选择完全权限后，该工作区后续每个 Session 仍需重新选择。若每次点击新会话时都以浏览器当前 Session 为准，不同客户端会得到不同答案，也无法跨 Host 重启保留。

## Decision

工作区成员上显式执行 `/permission <preset>` 后，配置预设会记录为这个工作区的默认值，保存在 `permission_presets` 存储域的 `workspace_defaults` 表中，以 `WorkspaceId` 为键。slash 命令与 composer 选择器共用这条写入路径。`SessionHeader.cwd` 等于工作区路径的全新或仍为空白普通 Session，会优先读取该默认值，其次才使用全局 `defaultPreset`；工作区内存活的空白 Session 会立即切换到新默认值，持久化但未运行的空白会话在重新打开时采用它。

已开始会话、fork、side conversation、subagent 以及工作区之外的 Session 都保留各自已记录的权限。`auto` 与推导出的 `custom` 绝不会记录为工作区默认值。较低层的 `set()` 与 `setPreset()` API 仍只影响当前会话，因此 Auto review 兜底等 integration 无法静默把一次操作提升为工作区默认值。配置表中的预设被移除后，该记录在读取时被忽略，全局回退值继续生效。缺少 `workspaceRegistry` 时不查找工作区；缺少 `storageDomain` 时取值仅保留在进程内。

## Alternatives considered

**每次选择都修改全局设置默认值。** 这会让一个项目的选择支配所有无关工作区，并会在并发 Session 之间产生竞争。

**把选择保存在浏览器 `localStorage`。** 它只适用于 Web 客户端，无法跨其他客户端或 Host 侧会话创建，而且每个浏览器 profile 会产生互相冲突的副本。

**从工作区最近创建的 Session 推导默认值。** Session 顺序可手动调整，也不记录哪个 Session 最后修改了权限；打开旧 Session 可能选中无关值。

**在 Workspace 记录中增加权限字段。** Workspace registry 是通用的目录与成员实体。权限专用字段会让每个 Workspace 消费方都携带权限词汇；改由权限包拥有独立域更合适。

**记住所有程序化权限写入。** Auto review 的关闭兜底与无人值守调用方会在没有选择项目策略的情况下设置 Session。记住这些写入会把运行兜底变成持久安全设置。

## Consequences

工作区现在能跨 Session 与 Host 重启记住用户显式选择的权限。因此完全权限可能一直是该工作区的默认值，直到用户通过 `/permission` 选择其他预设；composer 仍会为继承的完全权限显示警示色，但不会重复风险确认，因为用户已经接受过该预设。全局设置行成为未记录选择的工作区所用的回退值。删除工作区会留下很小的默认值记录，重新创建的工作区会获得新身份，因此不会继承该记录。

不引入 Session 格式变更或模型可见输入：记录值只在 Session 发布时用于播种既有的 `permission/preset` 与旋钮事件。

## Testing

包测试覆盖后续 Session 继承、工作区隔离、存活空白会话同步、服务重挂载、Host 重启持久化、Auto 排除以及程序化写入仅限当前会话。
