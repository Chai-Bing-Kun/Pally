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
