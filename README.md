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
- 群组 / 消息 / 设备同步 / 登录会话：只读查看数据库内容，支持分页、搜索和按群组筛选。群组 token 与登录 token 不返回。

安全措施：管理会话 12 小时过期，Cookie 为 HttpOnly + SameSite=Strict，写操作校验 CSRF 与来源，登录按 IP 限速（15 分钟内 5 次失败锁定 15 分钟）。后台接口不返回 CORS 头，页面带 CSP。
