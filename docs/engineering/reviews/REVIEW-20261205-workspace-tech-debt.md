# SDKWork 工作区技术债务审计报告

- 审计日期：2026-12-05
- 审计范围：`D:\sdkwork-space` 下 131 个 `sdkwork-*` 仓库（其中 91 个为带 `agent.app.config.json` 的独立应用仓库）
- 审计方式：自动化模式扫描 + 逐类人工核验（排除 `node_modules` / `target` / `.git` / 历史文档）
- 关联背景：本报告延续 sdkwork-drive 与 sdkwork-api-cloud-gateway 已完成的两轮技术债清理

## 一、结论摘要

| 债务类型 | 扫描原始命中 | 核验后真实债务 | 判定 |
| --- | --- | --- | --- |
| A. 服务端硬编码 SQLite | 474 | **2 个仓库**（canvas、notes） | **真实债务，高危** |
| B. 服务端跨引擎抽象残留（`AnyPool`） | — | **4 个仓库**（knowledgebase、modelkit、voice、webserver） | **真实债务，中危** |
| C. 服务端从环境变量读取租户凭据 | 129 | 0 | 合法（均为服务间部署密钥） |
| D. 活跃文档引用不存在的路径 | 5472 | **6 个生成 SDK + 若干架构文档** | **真实债务，低危** |

**核心发现**：在 drive 与 gateway 中清理的那两类债务（服务端 SQLite、凭据来源混乱）在**其他仓库同样存在同源实例**，其中 canvas 和 notes 的缺陷模式与 drive 完全一致——自身 `database.manifest.json` 只声明 `postgres`，代码却硬编码 SQLite。

---

## 二、A 类：服务端硬编码 SQLite（高危）

### A-1. sdkwork-canvas

**矛盾证据**：

- `database/database.manifest.json` 声明 `"engines": ["postgres"]`、`"defaultEngine": "postgres"`
- 但服务端 assembly 直接打开 `AnyPool` 并安装 SQLite schema

```
crates/sdkwork-api-canvas-assembly/src/service/database.rs
  :2   use sqlx::any::AnyPoolOptions;
  :5   use sdkwork_canvas_pages_repository_sqlx::install_sqlite_schema;
  :12  sqlx::any::install_default_drivers();
  :34  install_sqlite_schema(&pool)
```

- `crates/sdkwork-canvas-pages-repository-sqlx/src/schema.rs:3` — `SQLITE_CORE_SQL` = `include_str!("sqlite_core.sql")`
- 该仓库已存在 `crates/sdkwork-canvas-pages-repository-sqlx/src/DEPRECATED.md`

**代码中的注释暴露了设计缺陷**（`database.rs:22-27`）：当检测到 `SDKWORK_DATABASE_SQLITE_URL` 时优先走 SQLite，否则回退到 PostgreSQL profile —— 这正是 DATABASE_SPEC §3.1 明确禁止的"按运行时分支切换引擎"。

### A-2. sdkwork-notes

与 canvas 完全相同的缺陷模式，同样声明 `engines: ["postgres"]`：

```
crates/sdkwork-api-notes-assembly/src/service/database.rs
  :1   use sqlx::any::AnyPoolOptions;
  :4   use sdkwork_notes_pages_repository_sqlx::install_sqlite_schema;
  :12  sqlx::any::install_default_drivers();
  :34  install_sqlite_schema(&pool)
```

**风险**：服务端若以 SQLite 文件运行，多副本部署会各自持有互不可见的数据，且迁移、并发、备份语义全部失效。

---

## 三、B 类：服务端跨引擎抽象残留（中危）

以下仓库**没有** SQLite schema，但整个仓储层以 `sqlx::AnyPool` / `AnyRow` 编程，而 manifest 均只声明 `postgres`：

| 仓库 | `AnyPool` 引用数 | 证据 |
| --- | --- | --- |
| sdkwork-knowledgebase | 146 | `crates/sdkwork-intelligence-knowledgebase-repository-sqlx/src/agent_profile_store.rs:13,42,50` |
| sdkwork-modelkit | 20 | `crates/sdkwork-modelkit-catalog-repository-sqlx/src/schema.rs:1-3` |
| sdkwork-voice | 16 | `crates/sdkwork-voice-generation-repository-sqlx/src/lib.rs:15,83,87` |
| sdkwork-webserver | 4 | `crates/sdkwork-webserver-knowledgebase-provider/src/in_process.rs:36,57` |
| sdkwork-agents | 1 | `crates/sdkwork-agents-knowledgebase-bridge/src/in_process.rs:72` |

**为什么是债务**：`AnyPool` 是"同时兼容多引擎"的抽象，它会：

1. 屏蔽 PostgreSQL 专有类型（JSONB、数组、`RETURNING` 语义差异）
2. 阻止编译期 SQL 校验
3. 让代码误以为可以切换引擎，而 manifest 早已只支持 postgres

这与 drive 仓库中已清理的 `bin/begin_transaction_sql()` 返回 SQLite 语义的 `"BEGIN"` 属同一类问题。

> 注：`sdkwork-database` 本身提供 `AnyPool` 是**合法的**——它是被清理的底座，其他仓库选择不用即可。

---

## 四、C 类：环境变量凭据（判定为合法，无需整改）

扫描命中 129 条 `std::env::var("..._TOKEN/KEY/SECRET")`，集中在 appstore(18)、cloudrouter(12)、kernel(12)、iam(8) 等。

**逐项核验结论：合法**。这些是**服务间部署密钥**（如 `APPSTORE_DEPLOY_SERVICE_AUTH_TOKEN`、`SDKWORK_AIOT_INTERNAL_TOKEN`），不是租户业务凭据。

判定依据：

- 规范只禁止"租户的第三方云服务凭据"放环境变量，因为那需要按租户隔离与轮换
- 部署级密钥（数据库口令、服务间 token）本就属于部署环境，规范允许

**这类不需要整改**，与 drive 中 `SDKWORK_DRIVE_TENCENT_COS_*`（租户云存储 AK/SK）性质完全不同。

---

## 五、D 类：文档与生成产物不一致（低危）

### D-1. 生成 SDK 的 README 宣称不存在的发布脚本（6 处）

```
<repo>/sdks/<sdk>/<sdk>-typescript/generated/server-openapi/README.md
  "This SDK includes cross-platform publish scripts in `bin/`:"
  - `bin/publish-core.mjs`
  - `bin/publish.sh`
  - `bin/publish.ps1`
```

**实测**：该 SDK 根目录下只有 `generated/`、`src/`、`package.json`、`node_modules/`，**不存在 `bin/` 目录**。

受影响仓库：sdkwork-account、sdkwork-agents（多个 SDK family）。

**根因**：README 是生成模板的一部分，模板描述了 `custom/bin` 发布脚本，但该 SDK family 未启用 `custom/` 根，模板未按实际生成结果裁剪。属于生成器模板与实际产物不一致，按 SDK_SPEC 需从**生成器源头**修复，不能手改生成产物。

### D-2. 架构文档引用已删除的 SQLite 资产

`sdkwork-account/docs/architecture/tech/TECH_ARCHITECTURE.md`：

- `:26` — "with Postgres as production target and SQLite for local/test parity"
- `:89` — 数据库基线列出 `tests/fixtures/database/sqlite/ddl/baseline/`
- `:153` — 引用 `tests/fixtures/database/sqlite/ddl/baseline/0001_account_baseline.sql`（**该文件不存在**）
- `:184` — "JSON is `JSONB` in Postgres and `TEXT` in SQLite"

`sdkwork-account/specs/TOKEN_BANK_ACCOUNT_SPEC.md:93` 与 `PRD.md:220` 同样保留双引擎表述。

这与 drive 中已修复的 `TECH-database-architecture.md` 过时描述属同一类债务。

### D-3. 其余命中的判定

5472 条中绝大多数经过核验属于以下**非债务**情形：

- `docs/reports`、`docs/reviews`、`docs/archive`、`TECH-release-*` 等历史记录类文档（描述当时状态，不应追溯修改）
- 生成的 `node_modules` 内重复 README

---

## 六、判定为合法、无需整改的项

| 项 | 判定理由 |
| --- | --- |
| sdkwork-aiot 的 `DeviceDatabaseEngine::Sqlite` 与 `sqlite_sync` | 面向**边缘设备/网关本地存储**（`AIOT_DEVICE_DATABASE_SERVICE_NAME`、`aiot_device_sqlite_file_config`），属客户端/边缘端，不在服务端禁令范围 |
| sdkwork-database 的 `AnyPool` 实现 | 底座能力，供客户端与工具使用 |
| PC/移动端 `engine = "sqlite"` 配置 | 客户端合法用法 |
| 部署级环境变量密钥 | 见第三节 |

---

## 七、修复建议与优先级

### P0 — 服务端硬编码 SQLite（canvas、notes）

1. 将 `SqlCanvasStore` / `SqlNotesStore` 从 `AnyPool` 迁移到 `sqlx::PgPool`
2. `install_sqlite_schema` 从 assembly 启动路径移除，改用 PostgreSQL DDL
3. 删除 `sqlite_core.sql`、`install_sqlite_schema`、`DEPRECATED.md`
4. 参照 drive 的完成标准：删除服务端 `sqlite` Cargo feature，并把任何"接受 SQLite"的测试反转为"拒绝 SQLite"
5. 删除 `SDKWORK_DATABASE_SQLITE_URL` 在服务端的分支判断

> 建议直接复用本次 drive 的改动模式（见 drive 仓库 `DATABASE_SPEC` 新条款）。

### P1 — `AnyPool` 迁移到 `PgPool`

knowledgebase（146 处，工作量最大，建议优先评估）、modelkit、voice、webserver、agents。

> 可分批：先处理新代码，再渐进迁移存量。

### P2 — 文档与生成器

1. 修正 6 处 SDK README 的 `bin/` 声明（改生成器模板，重新生成）
2. 更新 sdkwork-account 的架构文档与 PRD，移除 SQLite parity 表述

---

## 八、规范层面建议

当前 `sdkwork-specs` 已有的 `DATABASE_SPEC` §3.1 与 `MIGRATION_SPEC` §4（本次已补强）足以作为整改依据，但建议增补：

1. **`AnyPool` 白名单**：明确只有客户端/边缘/工具场景可用，服务端仓储层**必须**用 `PgPool`
2. **生成物文档一致性门禁**：SDK 生成后校验 README 声明的路径确实存在
3. **manifest 与代码一致性门禁**：仓库声明 `engines: ["postgres"]` 时，服务端代码若出现 SQLite installer 应直接 fail

---

## 九、审计方法与局限

- 扫描器：`_tools/audit-tech-debt-precise.mjs`、`_tools/audit-server-sqlite.mjs`、`_tools/audit-live-doc-refs.mjs`（只读）
- 局限 1：首轮正则过于宽泛（12509 条命中），经两轮收紧后才定位到 6 个真实仓库；说明**单纯关键词扫描对这类债务噪声极大**，必须配套人工核验
- 局限 2：本次未编译除 drive / gateway 外的仓库，`AnyPool` 迁移的实际工作量需在对应仓库内单独评估
- 局限 3：`docs/reports` 等历史文档未纳入判定，若需要"文档全局一致性"另需单独一轮
