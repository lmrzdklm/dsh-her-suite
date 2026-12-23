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

## 学到的做法（只借思路，没抄别人的代码）

### 来自 Alforiack 1.0（方寸心云，PolyForm Noncommercial）
1. **判断与状态分开**（`judgeAndApply`）：判断只交「推力」`{mood:+12, anger:-5}`，不改身份、不读档案；
   本机按时间衰减、上下限结算。判不出来（出错 / 超时 / 没结果）就**只做衰减**并在 `judgments.jsonl`
   留 `ok:false` 记录，绝不编情绪。
2. **封存与权限**（`writeArchive` / `sealArchive` / `verifySeal`）：`identity`、`value` 封存后只有主人能改；
   角色可写日记、提信念、记期待。越权写入被拒并记 `denials.jsonl`；封存带哈希，偷改可查出。
3. **白板迁移**（`createBlankArchive`）：空档案 + `MIGRATION.md`，角色自己写「我是谁、在意什么、相信什么、
   在等什么、最近发生了什么」，写完由主人封存；封的是初始档案和权限表，不冻结以后的生活。
4. **每类信息定规矩**：谁能写、何时写、哪些只能看，都写在权限表与 `reality`/`status` 字段里。

### 来自佳佳海马体（我们此前评估后学来的两条）
5. **现实层** `reality`：`fact / speech / hypothesis / fiction`。角色默认写不出「事实」——要写 `fact`
   必须有 `evidence`；否则降成 `hypothesis`（候选）或 `speech`（自述）。假设与虚构**不自动注入**卡，
   只报「另有 N 条拿不准」，等主人确认（`confirm-belief` / `reject-belief`）。
6. **固定主题坐标** `topics`：日常/工作/学习/关系/家人/情绪/健康/钱/兴趣/未来，按关键词归类；
   查档案带 `cue` 时只注入同主题条目，对不上就明说「没有对应记录，不确定就说不知道」，不硬编。

### 来自 compact-suite / 类人记忆评估
7. **证据分级与「不知道」**：每条信念带 `confidence`（<0.5 标〔拿不准〕）与 `evidence`；卡里明写
   「拿不准或没证据时就说不知道」。
8. **改判留痕**：每次改信念都在 `revisions.jsonl` 记前/后文本、状态、哈希，并记 `beforeHash/afterHash`。

### 来自自家状态总线影子层的实践
9. **影子模式**：`config.archive.shadow: true` 时只把「本来会注入的卡」写进 `shadow.jsonl`，不改提示词；
   先看几天对得上再切 on。
10. **统一状态快照**：每次注入顺手写 `state/snapshot.json`，把情绪读数、记忆规模、档案状态放在一份文件里对齐。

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
| `close-expectation` | 关掉一条已落地的期待（带 `expectationId`） |
| `status` 可带 `cue` | 只看这条话题相关档案；对不上会明说不知道 |

写日记/信念/期待还可以带 `reality`（现实层）、`evidence`（证据）、`topics`（主题坐标）。

**主人通道**（本机 HTTP，`POST /her-archive`，JSON body）：

```json
{"action":"identity","text":"我是谁……"}
{"action":"value","text":"在意的事……"}
{"action":"seal"}
{"action":"verify"}
{"action":"list"}
{"action":"blank","id":"another","name":"另一个她"}
{"action":"confirm-belief","id":"b-3"}
{"action":"reject-belief","id":"b-4"}
{"action":"close-expectation","id":"e-2"}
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
          shadow: false                              # true=只记不注入（影子验收）
```

## 测试

```bash
npm test
# test/archive.test.mjs  档案核心：权限/封存/判断留痕/白板/衰减/现实层/主题闸 10/10
# test/smoke-apply.mjs   隔离 HOME 里用 mock ctx 跑合并后的 apply（工具/提示词/路由齐全）
```

## 兼容

- DSH `>=0.2.0`（在 DSH 0.3.0-rc.2、Node 24 上验证）
- 仅用 Node 标准库，无原生模块；记忆内核的向量运行时仍按原方式首次启动自解压
- 许可：MIT（学习对象的 Alforiack 为独立项目，非商业许可，本仓库不含其代码或资源）
