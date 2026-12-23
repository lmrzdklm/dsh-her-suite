# dsh-her-suite

把「凑出一个完整的她」的几个 DeepSeek Harness 插件合成一个包，并在上面加一层学自
[Alforiack 1.0](https://github.com/liikaelvin/dsh-alforiack) 的**档案层**。

以前情绪、记忆、面板各是一个插件，各存各的；现在是**一个插件行、一份档案卡、一个写入口**。

## 一个包里有什么

| 块 | 来源 | 作用 |
| --- | --- | --- |
| 情绪 `emotion` | `dsh-emotion-sim` 0.20.0 | 事件 → 评价 → 状态；0–100 各轴，自动提取事件，`feel` 工具，情绪面板 `/emotion-sim` |
| 记忆 `memory` | `dsh-xiaoyu-wake` 1.0.3 | 事件 / 条目 / 锚点三层，语义检索，跨设备同步，`mem_*` 工具，醒来卡，安全脱敏，子代理隔离 |
| 状态面板 `panel` | `local-her-panel` 0.1.0 | dsh-go 手机原生界面里的「她此刻 / 夜间任务 / 最近消息」；非 dsh-go 环境自动跳过 |
| 档案 `archive` | **新写** | 把身份、在意的事、相信的、在等的、最近记下和此刻状态收成一张卡注入提示词；统一权限与封存；判断留痕；白板迁移 |

四块共用同一个 `ctx`、同一份 `DSH_HOME`；原来的数据目录不变（`~/.dsh/endocrine`、`~/.dsh/xiaoyu-wake`），
换成本包**不用搬数据**。

## 学自 Alforiack 的三条（只借做法，没抄代码）

Alforiack 是方寸心云作者的角色档案引擎（PolyForm Noncommercial 许可）。我们把它的思路落到自己插件上：

1. **判断与状态分开**（`lib/archive-core.mjs` 的 `judgeAndApply`）
   判断只交「推力」`{mood:+12, anger:-5}`，不改身份、不读档案；本机按时间衰减、上下限来结算。
   判不出来（出错 / 超时 / 没结果）就**只做衰减**并在 `judgments.jsonl` 留一条 `ok:false` 记录，绝不编情绪。
2. **封存与权限**（`writeArchive` / `sealArchive` / `verifySeal`）
   档案分层：`identity`、`value` 封存后只有主人能改；角色可以写日记、提信念（先记「待确认」）、记期待。
   越权写入被拒并记进 `denials.jsonl`；封存带哈希，被偷改可用一次校验发现。
3. **白板迁移**（`createBlankArchive`）
   新档案从空白开始并附 `MIGRATION.md`：角色自己写「我是谁、在意什么、相信什么、在等什么、最近发生了什么」，
   写完由主人封存。封住的是初始档案和权限表，不是把状态冻住；以后照常记新的。

## 安装

```bash
dsh plugin --profile <profile> add github:lmrzdklm/dsh-her-suite
# 本地目录：dsh plugin --profile <profile> add /path/to/dsh-her-suite
```

装好重载 / 重启 DSH。它和下面这些旧插件功能重叠，**避免同时启用两套**（会双写状态、重复注册工具）：

- `dsh-emotion-sim`
- `dsh-xiaoyu-wake`
- `local-her-panel`

建议先备份 profile 的 `package.json` 与 `cordis.patch.yml`，再停用/移除旧的三个，启用本包。

## 档案在哪、怎么写

默认在 `$DSH_HOME/her-archive/xiaoyu/`（`$DSH_HOME` 默认 `~/.dsh`）：

```
archive.json      身份/价值观/信念/期待/状态（单一真相）
journal/*.jsonl   按天追加的日记（只追加）
judgments.jsonl   每次情绪判断的留痕（含失败）
denials.jsonl     越权写入记录
state/snapshot.json  情绪 + 记忆 + 档案的统一快照
MIGRATION.md      白板迁移指引
```

**角色工具** `her_archive`（权限 `role`，角色自己可用）：

| action | 说明 |
| --- | --- |
| `status` | 看当前档案卡（会先按时间衰减状态） |
| `journal` | 追加一条日记 |
| `belief` | 提一条信念（`status: proposed`）；带 `id` 可更新 |
| `expectation` | 记一条在等的事 |
| `judge` | 给一句话记情绪推力 `pushes`；带 `error` 则记一次失败留痕 |

**主人通道**（本机 HTTP，`POST /her-archive`，JSON body）：

```json
{"action":"identity","text":"我是谁……"}
{"action":"value","text":"在意的事……"}
{"action":"seal"}
{"action":"verify"}
{"action":"list"}
{"action":"blank","id":"another","name":"另一个她"}
```

`GET /her-archive` 可看当前档案卡与封存校验结果。

## 配置（profile patch，可选）

```yaml
- insert:
    - id: her-suite
      name: 'dsh-her-suite'
      config:
        memory:
          takeover: true
          card: true
          migrate: true
          dataRoot: '/root/.dsh/xiaoyu-wake/data'   # 默认值，可不写
        archive:
          archiveId: xiaoyu
          archiveName: 她
          archiveDir: '/root/.dsh/her-archive'       # 默认值，可不写
```

## 测试

```bash
npm test
# test/archive.test.mjs  档案核心：权限/封存/判断留痕/白板/衰减 8/8
# test/smoke-apply.mjs   隔离 HOME 里用 mock ctx 跑合并后的 apply（工具/提示词/路由齐全）
```

## 兼容

- DSH `>=0.2.0`（在 DSH 0.3.0-rc.2、Node 24 上验证）
- 仅用 Node 标准库，无原生模块；记忆内核的向量运行时仍按原方式首次启动自解压
- 许可：MIT（学习对象的 Alforiack 为独立项目，非商业许可，本仓库不含其代码或资源）
