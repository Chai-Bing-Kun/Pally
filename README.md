# Pally

Pally 是一个面向小群体的轻量群组通讯应用：支持账号登录、创建或加入群组、在一台设备上管理多个群组、离线查看本地历史，以及通过群组口令分享和切换群组。项目包含 Cloudflare Worker 后端、H5 网页版、uni-app（Vue 3）App 源码和管理员后台。

- 网页版：<https://chuu.ccwu.cc/app/pally/>
- 后端 API：<https://chuu.ccwu.cc/app/pally/api/>
- 代码仓库：<https://github.com/Chai-Bing-Kun/Pally>
- 当前 App 版本：`0.1.4`（versionCode `104`）

## 功能概览

### 客户端

- **账号登录**：账号数据保存在服务端 D1，客户端只保存登录会话；支持读取当前账号、修改自己的用户名/密码和退出登录。
- **群组**：创建群组会得到群组 ID、加入码（token）和群组口令；同一台设备可以保存并进入多个群组。
- **群组口令**：格式为 `PALLY1:<base64url(群组ID:加入码)>`，可在设置页复制、从剪贴板载入，聊天页也提供群组选择器直接切换。
- **本地历史**：App 端使用 `plus.sqlite` 将消息保存在本机 `_doc/pally.db`；H5 端使用浏览器存储，适合预览和模拟多设备。
- **增量同步**：客户端按服务端自增序号 `seq` 拉取新消息，重复提交同一 `msgId` 不会产生重复记录；同步进度通过 `last_seq` 上报。
- **群组刷新**：进入群组时向服务端刷新群组名称；管理员在后台改群名后，客户端下次进入该群即可看到新名称。
- **兼容与迁移**：旧版单群组配置会在首次读取时自动迁移为多群组列表；从本机“移除”群组不会删除服务器数据，也不会删除已同步到本机的聊天记录。

### 管理员后台

后台入口由 Worker Secret `ADMIN_PATH` 决定，完整地址为：

```text
https://chuu.ccwu.cc/app/pally/<ADMIN_PATH>/
```

后台不需要也不应该出现在公开页面或仓库中，具体配置方法见[管理员后台](#管理员后台)。

后台功能：

- **概览**：账号、群组、消息、设备、登录会话数量及最近消息。
- **用户账号**：搜索、新建、重命名、重置密码、强制下线、删除。密码只保存加盐 SHA-256 哈希，后台无法查看明文；重置密码后该账号所有登录会话立即失效。
- **群组**：查看群组及消息数、设备数；可修改群组显示名称，群组 ID、加入码和已有消息保持不变。
- **消息**：按群组或关键词筛选；可删除单条或勾选批量删除（单次最多 100 条）。删除会永久移除 D1 中的记录，但不会远程清除设备本地已保存的副本。
- **设备同步 / 登录会话**：只读查看，支持分页、搜索和按群组筛选；不会返回群组 token 或登录 token。

## 技术栈

| 层次 | 技术 |
| --- | --- |
| 前端 | uni-app 3、Vue 3、Vite 5 |
| App 本地存储 | `plus.sqlite`（`_doc/pally.db`） |
| H5 本地存储 | 浏览器本地存储（uni storage，带 profile 命名空间） |
| 后端 | Cloudflare Workers（ES Module，JavaScript） |
| 数据库 | Cloudflare D1（SQLite），绑定名 `DB` |
| 静态资源 | Workers Static Assets，绑定名 `ASSETS`，目录 `backend/public` |
| 定时任务 | Cloudflare Cron Trigger，每小时第 17 分钟清理一次 D1 可删除消息 |
| 后台 | 单页 HTML/JS，作为文本模块打包进 Worker |

## 整体架构

```text
┌──────────────────────────┐
│ Android App（uni-app）    │  本地完整历史：plus.sqlite
│ H5 网页（浏览器存储）      │  本地缓存历史：浏览器 storage
└─────────────┬────────────┘
              │ HTTPS / JSON
              ▼
┌────────────────────────────────────────────┐
│ Cloudflare Worker：pally-api               │
│  ├─ /app/pally/api/*  → 业务 API            │
│  ├─ /app/pally/<ADMIN_PATH>/* → 管理后台    │
│  ├─ /app/pally/*      → H5 静态资源         │
│  └─ Cron（每小时）    → 清理过期且已送达消息 │
└──────────────────┬─────────────────────────┘
                   ▼
        Cloudflare D1：pally-db
        groups / messages / clients / accounts / ...
```

- 后端 Worker 只处理 `chuu.ccwu.cc/app/pally` 及其子路径，不影响同一域名下的其他站点；同时保留无前缀 API 路由，方便 `workers.dev` 和本地调试。
- D1 只作为消息中继和账号数据库，不是完整聊天归档。完整历史保存在各设备本地，D1 中只保留尚未安全清理的消息。
- H5 构建产物位于 `backend/public/app/pally/`，由 `wrangler deploy` 随 Worker 一起上传。
- App 的生产服务器地址写在 `app/src/lib/server.js` 的 `SERVER_BASE_URL`，修改后必须重新打包 App 才生效。

## 目录结构

```text
Pally/
├── README.md                         # 本说明文件
├── app/                              # uni-app + Vue 3 前端源码
│   ├── package.json                  # 前端脚本与依赖
│   ├── vite.config.js
│   └── src/
│       ├── App.vue
│       ├── main.js
│       ├── manifest.json             # App/H5 配置，注意保留 SQLite 模块
│       ├── pages.json                # 页面路由
│       ├── pages/
│       │   ├── login/login.vue       # 登录页
│       │   ├── setup/setup.vue       # 群组口令与“我的群组”
│       │   └── chat/chat.vue         # 聊天、同步与群组切换
│       ├── lib/
│       │   ├── api.js                # Worker HTTP 客户端
│       │   ├── server.js             # 服务器地址
│       │   ├── profile.js            # 本机设备 ID、多群组配置
│       │   ├── invite.js             # 群组口令编解码
│       │   ├── session.js            # 账号会话
│       │   ├── sync.js               # 同步引擎
│       │   └── store/                # 本地存储实现（SQLite / JSON storage）
│       └── static/                   # 图标等静态资源
├── backend/                          # Cloudflare Worker 后端
│   ├── src/
│   │   ├── index.js                  # API、路由、账号、群组、消息和清理逻辑
│   │   ├── admin.js                  # 管理后台接口与鉴权
│   │   └── admin.html                # 管理后台页面（不放入 public）
│   ├── migrations/
│   │   ├── 0001_init.sql             # groups / messages / clients
│   │   ├── 0002_accounts.sql         # accounts / account_sessions
│   │   └── 0003_admin.sql            # 管理员会话、登录限速、settings
│   ├── public/app/pally/             # H5 构建产物（由前端构建后复制）
│   ├── package.json
│   └── wrangler.toml                 # Worker、D1、静态资源、路由和定时任务配置
└── HBuilderX_file/Pally/             # 本机 HBuilderX 工程镜像（被 .gitignore 忽略）
```

> `HBuilderX_file/`、`node_modules/`、`.wrangler/`、`dist/`、`.dev.vars` 等都不提交到 Git。全新克隆仓库后，`HBuilderX_file/Pally` 需要自行从 `app/src` 同步建立。

## 本地存储与同步机制

1. 登录成功后，客户端保存账号会话 token（`lib/session.js`）。群组配置保存在本机，包含 `groupId`、`token` 和群组名称。
2. App 使用 `plus.sqlite` 打开 `_doc/pally.db`，其中 `messages` 表保存完整本地消息，`kv` 表保存辅助信息；H5 使用浏览器本地存储模拟同样的消息库。
3. 发送消息时先写入本地，再以 `msgId` 幂等提交到 Worker；Worker 分配全局自增 `seq`。
4. 设备拉取消息时携带 `since`，只获取 `seq > since` 的消息；随后通过 `/api/sync/ack` 上报本设备已拉取到的最大序号 `last_seq`。
5. Worker 的定时任务只删除满足以下条件的 D1 消息：`seq` 不大于所有 180 天内活跃设备的 `last_seq`，并且消息超过群组保留天数（默认 14 天）或超过行数上限（默认 2000 行）。
6. 没有活跃设备时，已同步历史的保留判断按全部消息视为可清理处理；因此长期不打开 App 的设备，其本地历史仍然存在，但无法从 D1 补回已经被清理的消息。

多群组相关约定：

- 新用户首次进入设置页会看到默认群组口令的预填，但只有点击保存/进入后才会写入本机。
- 已经保存过群组或主动清空过配置的用户，不会被重新预填默认口令。
- “移除”只删除本机群组入口，不删除服务器群组，也不清除已同步的本地消息。
- 如果从本机移除全部群组，而聊天页仍停留在旧群组，下次启动会自动回到设置页重新加入。
- H5 调试支持 `?profile=B` 模拟另一台设备，`?server=http://127.0.0.1:8787` 临时指向本地 Worker；`server` 覆盖只在 H5 生效。

## 数据库（Cloudflare D1）

迁移文件按顺序执行：`0001_init.sql` → `0002_accounts.sql` → `0003_admin.sql`。

| 表 | 用途 | 关键字段 |
| --- | --- | --- |
| `groups` | 群组 | `id`、`name`、`token_hash`、`retention_days`、`max_rows` |
| `messages` | 消息中继 | `seq` 自增主键、`group_id`、`msg_id`、`client_id`、`sender_name`、`body`、`created_at`、`received_at`；`(group_id, msg_id)` 唯一 |
| `clients` | 设备同步游标 | `(group_id, client_id)` 主键、`name`、`last_seq`、`updated_at` |
| `accounts` | 登录账号 | `id`、`username` 唯一、`password_hash`、`salt`、时间戳 |
| `account_sessions` | 账号登录会话 | `token` 主键、`account_id`、`created_at`、`last_seen_at` |
| `admin_sessions` | 管理员会话 | `token_hash`、`csrf_token`、`expires_at` 等 |
| `admin_login_attempts` | 管理后台登录限速 | 来源标识、失败次数、时间窗口、锁定截止时间 |
| `settings` | 键值配置 | `seed_done`：模板账号是否已初始化，后台删除模板账号后不会被重新创建 |

说明：

- 群组加入码明文只在创建群组时返回一次，数据库只保存其 SHA-256。
- 首次登录时会补齐 9 个模板账号（`临时账户1`～`临时账户9`，对应 `slot-1`～`slot-9`）。初始密码是公开的初始值，正式使用前请在后台修改或删除；后台删除后不会自动重建。
- D1 内存有限，默认保留 14 天 / 2000 行，且只清理已经安全送达的消息。不要把它当作永久备份。

## 本地开发

### 环境准备

- Node.js 与 npm（前端构建与 Wrangler 都需要）
- Cloudflare 账号，并已执行 `npx wrangler login`（仅本地运行可用本地 D1，不必登录，但部署需要）
- 打包 App 需要 HBuilderX；仅开发 H5 和后端不需要

以下命令以 Windows PowerShell 为例；其他终端把 `.\node_modules\.bin\wrangler.cmd` 换成 `npx wrangler` 即可。

### 1. 启动后端 Worker

```powershell
cd backend
npm install
.\node_modules\.bin\wrangler.cmd d1 execute pally-db --local --file=./migrations/0001_init.sql
.\node_modules\.bin\wrangler.cmd d1 execute pally-db --local --file=./migrations/0002_accounts.sql
.\node_modules\.bin\wrangler.cmd d1 execute pally-db --local --file=./migrations/0003_admin.sql
```

如需本地使用管理后台，在 `backend/` 下创建 `.dev.vars`（该文件已被 Git 忽略）：

```dotenv
ADMIN_PATH=dev-admin-panel
ADMIN_PASSWORD=dev-password-12345
```

启动开发服务器：

```powershell
.\node_modules\.bin\wrangler.cmd dev --port 8787
```

- 健康检查：<http://127.0.0.1:8787/api/health>
- 本地后台：`http://127.0.0.1:8787/app/pally/dev-admin-panel/`
- 本地 D1 状态保存在 `backend/.wrangler/`，不会上传。

### 2. 启动 H5 调试

```powershell
cd app
npm install
npm run dev:h5
```

按终端提示打开页面后，可在地址后加 `?server=http://127.0.0.1:8787` 指向本地 Worker；再加 `&profile=B` 可模拟第二台设备。H5 路由基址为 `/app/pally/`。

### 3. 构建并更新 H5 页面

```powershell
cd app
npm run build:h5
Remove-Item -Recurse -Force ..\backend\public\app\pally
Copy-Item -Recurse .\dist\build\h5 ..\backend\public\app\pally
```

`app/dist/build/h5` 是构建产物；必须同步到 `backend/public/app/pally/`，否则 `wrangler deploy` 上传的仍是旧页面。

### 4. 构建 App（Android）

App 端源码在 `app/src`，本机真实打包工程是 `HBuilderX_file/Pally`（未提交到 Git）：

1. 用 HBuilderX 打开或创建 `HBuilderX_file/Pally`。
2. 将 `app/src` 下的 `App.vue`、`main.js`、`pages.json`、`pages/`、`lib/`、`static/` 同步到工程根目录。
3. `manifest.json` 需要单独维护：保留 HBuilderX 工程的 AppID（`__UNI__90060D6`）、权限、图标等配置，并确保版本号一致。
4. 在 `manifest.json` 的“App 模块配置”中勾选 **SQLite**，对应源码即：

   ```json
   "app-plus": {
     "modules": {
       "SQLite": {}
     }
   }
   ```

   当前版本：`versionName = "0.1.4"`，`versionCode = "104"`。
5. 使用“运行到手机”调试，或使用“发行 → 原生 App-云打包”生成安装包。
6. 如果旧版本已经安装，直接安装更高 versionCode 的新包；若签名不一致导致覆盖失败，可先卸载旧包再安装。

> 旧版 0.1.3 的安装包在打包时缺少 SQLite 模块，会出现“该应用在打包时没有添加 SQLite 模块”的提示。仅更新服务器或 H5 不能修复，必须用已配置 SQLite 的 0.1.4 重新打包安装。

## 部署到 Cloudflare

当前项目对应 Worker `pally-api`、D1 `pally-db`，路由与绑定在 `backend/wrangler.toml` 中配置。如果部署到你自己的 Cloudflare 账号，请先将 `wrangler.toml` 中的 D1 `database_id` 替换为你的数据库 ID，并按需修改 `routes` 与 `zone_name`。

全新数据库按顺序执行三个迁移；已有数据库只需执行尚未应用的迁移：

```powershell
cd backend
npx wrangler login

# 全新环境：按顺序执行；已有环境只需补未执行的迁移
npx wrangler d1 execute pally-db --remote --file=./migrations/0001_init.sql
npx wrangler d1 execute pally-db --remote --file=./migrations/0002_accounts.sql
npx wrangler d1 execute pally-db --remote --file=./migrations/0003_admin.sql

# 管理后台的两个 Secret（值不会进入仓库）
npx wrangler secret put ADMIN_PATH
npx wrangler secret put ADMIN_PASSWORD

# 发布 Worker 和 backend/public 下的 H5 资源
npx wrangler deploy
```

- `ADMIN_PATH`：后台入口路径段，6～64 位，只能包含字母、数字、下划线和连字符；不能以 `api` 开头，也不能使用 `api`、`assets`、`static`、`index.html` 等保留名。
- `ADMIN_PASSWORD`：至少 10 位，建议使用 20 位以上的随机密码。
- 两者任一缺失或不合规时，管理后台整体关闭，普通页面和 API 不受影响。修改后重新部署；修改管理员密码会使所有已登录的管理后台会话失效。
- `backend/wrangler.toml` 中还配置了 `assets`（绑定 `ASSETS`，目录 `./public`，Worker 优先接管请求）、HTML 文本模块规则（用于把 `admin.html` 打进 Worker）、D1 绑定 `DB`、每小时 `cron` 和 observability。`admin.html` 不要放进 `public`，否则会被当作公开静态文件访问。

## 管理员后台

- 入口：`https://chuu.ccwu.cc/app/pally/<ADMIN_PATH>/`；`ADMIN_PATH` 不是默认值，只有配置并部署后才知道正确地址。
- 页面和接口都在 Worker 内部处理；后台接口不返回通配 CORS 头，页面带 CSP、`X-Frame-Options: DENY` 等安全响应头。
- 管理员会话有效期 12 小时，Cookie 为 `HttpOnly` + `SameSite=Strict`；写操作要求会话绑定的 CSRF token 并校验 `Origin`。
- 同一来源 IP 在 15 分钟内连续 5 次密码错误会锁定 15 分钟。
- 用户密码使用 `SHA-256(salt:password)` 存储，后台只能重置，不能查看明文。
- 删除消息、重置密码、强制下线、删除账号等操作不可撤销，请谨慎操作。

## API 一览

以下路径相对服务地址 `https://chuu.ccwu.cc/app/pally`（本地调试为 `http://127.0.0.1:8787`）。API 同时兼容无 `/app/pally` 前缀的路径。

| 方法 | 路径 | 鉴权 | 用途 |
| --- | --- | --- | --- |
| GET | `/api/health` | 无 | 健康检查 |
| POST | `/api/accounts/login` | 无（请求体账号密码） | 登录，返回账号会话 token |
| GET | `/api/accounts/me` | `Authorization: Bearer <account-token>` | 当前账号信息 |
| POST | `/api/accounts/update` | Bearer | 修改当前账号的用户名/密码 |
| POST | `/api/accounts/logout` | Bearer（可缺省） | 退出并删除当前账号会话 |
| POST | `/api/groups` | 当前实现为公开 | 创建群组，返回群组 ID、加入码和口令元数据 |
| POST | `/api/groups/lookup` | 请求体 `groupId` + 请求头 `x-group-token` | 查询群组信息、保留期和消息序号范围 |
| GET | `/api/messages?groupId=&since=&limit=` | `x-group-token` | 拉取 `seq > since` 的消息（`limit` 最大 500） |
| POST | `/api/messages` | `x-group-token` | 幂等提交消息 |
| POST | `/api/sync/ack` | `x-group-token` | 上报设备已同步到的 `lastSeq` |
| GET | `/api/stats?groupId=` | `x-group-token` | 查询群组序号范围、设备数和保留配置 |
| POST | `/api/prune` | 当前实现为公开 | 立即触发一次可安全清理消息的回收 |

- 普通 API 请求成功返回 JSON；错误格式通常为 `{"error":"错误码"}`，并使用对应 HTTP 状态码。
- 群组加入码只应通过请求头传递，不要写入 URL；登录会话 token 只通过 `Authorization` 请求头传递。
- `/api/groups` 与 `/api/prune` 目前未加管理员鉴权。如果部署在公开环境，请根据实际需要为它们增加访问控制或限流。
- 管理后台使用独立的 `<ADMIN_PATH>/api/*` 路由、Cookie 会话和 `x-admin-csrf` 写保护，不属于上面的公开 API。

## 配置与说明

- **服务器地址**：`app/src/lib/server.js` 的 `SERVER_BASE_URL` 默认为 `https://chuu.ccwu.cc/app/pally`；修改域名、路径后需要同时重新构建 H5、同步到 `backend/public/app/pally/`、并重新打包 App。
- **H5 刷新**：H5 使用前端路由，直接刷新子页面时 Worker 会回退到 `backend/public/app/pally/index.html`。
- **后台入口保密**：`ADMIN_PATH` 和 `ADMIN_PASSWORD` 只保存在 Worker Secret（本地为 `.dev.vars`）中，不要写进 README、代码或提交记录。
- **本地调试配置**：H5 的 `?server=` 只影响网页预览，App 打包后不生效；`?profile=` 仅用于 H5 模拟多设备。
- **D1 与本地副本**：后台删除 D1 消息后，已经同步到手机的本地记录仍然保留；清理浏览器站点数据或卸载 App 会丢失对应的本地记录。
- **修改群名**：后台修改的是 D1 中的群组显示名称；客户端进入群组时刷新名称，群组 ID、加入码、token 和本地消息都不变。
- **安全提醒**：模板账号的初始密码是公开初始值，部署后请及时修改或删除；群组加入码相当于群组访问凭证，请只分享给可信成员。若管理员密码或群组口令泄露，应尽快在后台重置密码或更换群组。
