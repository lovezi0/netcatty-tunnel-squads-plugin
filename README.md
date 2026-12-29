<h1 align="center">Tunnel Squads / 隧道编组</h1>

<p align="center">
    <img src="assets/icon-light.png" width="128" height="128" alt="Tunnel Squads" />
</p>

<p align="center">
  Netcatty 端口转发分组插件：将多条端口转发规则编为分组，按组一键批量开启或停止，支持逆序关停与并发控制。</p>
</p>

## 功能

- 创建、删除分组，向分组添加或移除宿主端口转发规则（不删除宿主规则本身）
- 分组内成员通过上移 / 下移按钮调整启动顺序
- 按组批量 `start` / `stop`：跳过已处于目标状态的规则，汇总成功、跳过与失败明细
- 停止前二次确认，默认逆序关停（后加入的规则先关闭）
- 滑动窗口并发池，并发数 1–8 可配
- 支持按分组独立覆盖执行策略（并发数、停止前二次确认、逆序关停），默认继承全局设置
- Vault 页面「隧道编组」面板 + 命令面板入口

## 命令

| 命令 | 说明 |
| --- | --- |
| `com.txpoi.tunnel-squads.openPanel` | 打开隧道编组面板 |
| `com.txpoi.tunnel-squads.startGroup` | 选择分组并批量启动 |
| `com.txpoi.tunnel-squads.stopGroup` | 选择分组并批量停止（遵循确认与逆序设置） |

## 设置

| 设置项 | 默认值 | 说明 |
| --- | --- | --- |
| `com.txpoi.tunnel-squads.concurrency` | `2` | 批量执行并发数，1–8 |
| `com.txpoi.tunnel-squads.confirmDestructiveStop` | `true` | 停止分组前弹出宿主确认框 |
| `com.txpoi.tunnel-squads.reverseStopOrder` | `true` | 停止时按成员顺序逆序执行 |

## 开发与构建

需要 Node.js >= 22，并准备一份 Netcatty 源码检出（默认取本仓库同级的 `../Netcatty`，也可用环境变量 `NETCATTY_SOURCE` 指定）。

```powershell
npm run prepare:sdk   # 复制插件契约/SDK/CLI 到 vendor/ 并构建
npm run typecheck
npm test
npm run build         # 输出 dist/index.js
npm run validate      # 暂存到干净目录后运行官方清单校验
npm run pack          # 输出 dist/com.txpoi.tunnel-squads-0.2.0.ncpkg
```

`vendor/` 由 `prepare:sdk` 生成并已被 git 忽略；`pack` 只会把清单、`dist/index.js`、图标、README 和 LICENSE 装入安装包。

## 安装

在 Netcatty 2.0+（API `0.2.0`）中打开 Settings → Plugins → Browse → Import `.ncpkg`，导入 `dist/com.txpoi.tunnel-squads-0.2.0.ncpkg` 后启用插件。插件必需权限为 `views`、`commands`、`menus`、`settings.read`、`storage`、`portForward.read`、`portForward.manage`；`ui.interact` 为可选权限，用于停止确认与命令面板分组选择。

## 目录

```
netcatty.plugin.json   插件清单
src/engine.ts          分组存储、宿主规则对账与批量执行引擎
src/index.ts           插件入口、命令注册与视图挂载
src/view.tsx           Vault 页面「隧道编组」视图
src/constants.ts       插件 ID、命令与设置键
src/engine.test.ts     Vitest 单元测试
scripts/               本地 SDK 准备、打包与图标生成脚本
assets/                浅色 / 深色包图标
docs/                  设计与开发参考资料
```
