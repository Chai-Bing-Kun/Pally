# Pally
是一个小群体内的通用软件

## 服务地址

- 网页版：https://chuu.ccwu.cc/app/pally/
- API：https://chuu.ccwu.cc/app/pally/api/
- 后端与网页版共用 `pally-api` Worker（绑定 D1 `pally-db`）；Worker 只接管 `chuu.ccwu.cc/app/pally` 和 `chuu.ccwu.cc/app/pally/*`，不会影响同域名下的其他站点或应用。

## 重新部署

```powershell
cd backend
.\node_modules\.bin\wrangler.cmd deploy
```

H5 页面资源位于 `backend/public/app/pally/`，会随 `wrangler deploy` 一起上传。修改 `app/src` 后需重新构建 H5 并复制到该目录。

Android App 的服务器地址来自 `app/src/lib/server.js`（HBuilderX 工程为 `HBuilderX_file/Pally/lib/server.js`）；已打包的 APK 内仍写死旧地址，必须用 HBuilderX 重新打包安装。

## 管理员后台

后台入口由 Worker secret `ADMIN_PATH` 决定，只有输入正确路径才能看到登录页（其他路径不会暴露后台存在）：

`https://chuu.ccwu.cc/app/pally/<ADMIN_PATH>/`

首次部署或更换环境时，先执行数据库迁移并设置两个 secret：

```powershell
cd backend
.\node_modules\.bin\wrangler.cmd d1 execute pally-db --remote --file=./migrations/0003_admin.sql
.\node_modules\.bin\wrangler.cmd secret put ADMIN_PATH      # 6-64 位，仅字母/数字/下划线/连字符
.\node_modules\.bin\wrangler.cmd secret put ADMIN_PASSWORD  # 至少 10 位，建议 20 位以上随机密码
.\node_modules\.bin\wrangler.cmd deploy
```

修改 `ADMIN_PATH` 或 `ADMIN_PASSWORD` 后重新 `wrangler deploy` 即可生效；改密码会使所有已登录的管理员会话失效。`ADMIN_PATH` 或 `ADMIN_PASSWORD` 未设置/不合规时后台整体关闭。

后台功能：

- 概览：账号、群组、消息、设备、登录会话数量以及最近消息。
- 用户账号：搜索、新建、重命名、重置密码、强制下线、删除。密码以加盐 SHA-256 哈希存储，后台**不能查看明文密码**，只能重置；重置后该账号的所有登录会话立即失效。
- 群组：查看群组及消息/设备数量；可修改群组显示名称（群组 ID、加入码和已有消息均不变）。
- 消息：按群组或关键词筛选，支持删除单条或勾选批量删除（一次最多 100 条）。删除会永久移除服务器 D1 中的消息记录，后续新设备不会同步到这些消息；**设备本地已保存的历史副本不会被远程清除**。
- 设备同步 / 登录会话：只读查看数据库内容，支持分页、搜索和按群组筛选。群组 token 与登录 token 不返回。

安全措施：管理会话 12 小时过期，Cookie 为 HttpOnly + SameSite=Strict，写操作校验 CSRF 与来源，登录按 IP 限速（15 分钟内 5 次失败锁定 15 分钟）。后台接口不返回 CORS 头，页面带 CSP。

## 多群组与群组口令

Hosted H5 与 App 共用同一套前端逻辑，当前版本为 `0.1.4`，HBuilderX 工程 `HBuilderX_file/Pally` 与之保持同步。App 端使用 `plus.sqlite`，因此 `manifest.json` 的 `app-plus.modules` 必须保留 `SQLite` 模块配置，否则打包后会提示缺少 SQLite 模块。

- 设置页支持“我的群组”：一台设备可保存多个群组，可切换“进入”、复制各自的群组口令或从本机列表移除。
- 群组口令格式为 `PALLY1:<base64url(群组 ID:加入码)>`；复制后可在设置页点“从剪贴板载入”自动解析并加入，也可以在聊天页群组选择器中直接切换。
- 新用户首次会预填默认群组口令，但只有点击保存/进入后才会写入本机；已有群组或主动重置过的用户不会再次被预填覆盖。
- 旧版本的单群组本地数据首次读取时会自动迁移到多群组列表，不会丢失原配置。
- 聊天页进入时会向服务器刷新群组显示名；管理员在后台改名后，客户端下次进入群组即可看到新名称。
- “移除”只删除本机保存的群组入口，不删除服务器数据，也不会清除该群已经同步到本机的消息记录。
- 从本机移除全部群组后，聊天页若停留在旧群组，会在下次启动时自动回到设置页重新加入。
