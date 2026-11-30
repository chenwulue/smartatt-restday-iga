# 非工作日打卡记录

一个单页考勤查询工具：查询周末、法定节假日等非工作日的打卡记录，统计内勤工时，并跨设备同步调休标记。

项目使用原生 HTML / CSS / JavaScript，无需前端框架。考勤数据来自云之家，节假日数据来自 Timor API，调休标记存储使用火山引擎 IGA Pages Data SDK，不再依赖 Supabase。

## 功能

- 查询本月、近 2 个月、近 3 个月或近 180 天的记录。
- 自动识别周末、法定节假日和调休工作日。
- 展示最早 / 最晚内勤时间、内勤工时及非工作日打卡天数。
- 支持待处理、已调休、三倍工资分组。
- 调休标记通过 IGA Pages 云端跨设备同步。
- 桌面表格与手机卡片自适应布局，支持深色模式。
- 请求超时、重复查询防护、空状态和错误提示。

## 项目结构

```text
.
├── index.html               # 单页应用
├── api/
│   └── marks.js             # IGA Pages Function：身份校验和标记同步
├── public/
│   └── favicon.svg
├── scripts/
│   └── build.mjs            # 生成 dist 静态产物
├── iga.json                 # IGA Pages 构建配置
├── package.json
└── package-lock.json
```

`dist/` 是构建产物；部署时使用 `iga.json` 中配置的 `npm run build` 和 `dist` 即可，不需要把本地产物提交到 Git。

## 本地开发

要求 Node.js 20 或更高版本。

```bash
npm ci
npm run dev
```

Vite 默认监听 `http://localhost:5173`。这个命令只启动前端页面；`/api/marks` 需要 IGA Pages 的 Functions 和 Data SDK 运行环境。要完整验证云端标记同步，请使用下面的 IGA 本地开发命令。

### 使用 IGA Pages 本地环境

```bash
npm install -g @iga-pages/cli
iga login
iga pages dev
```

按终端提示打开本地地址。首次运行需要登录火山引擎账号，并关联或创建一个 Pages 项目。`.iga/` 保存本机的项目关联信息，已被 `.gitignore` 排除。

## 部署到 IGA Pages

### 方式一：CLI 部署

```bash
npm ci
iga login
iga pages deploy
```

如果当前目录还没有关联 Pages 项目，CLI 会引导创建并关联项目。已有项目可执行：

```bash
iga pages link
iga pages deploy
```

查看构建日志：

```bash
iga pages deploy --logs
```

部署成功后可查看预览地址：

```bash
iga pages preview
```

### 方式二：从 GitHub 导入

1. 将本仓库导入火山引擎 IGA Pages。
2. 选择默认分支 `main`。
3. 使用仓库中的 `iga.json`，或确认以下配置：
   - 安装命令：`npm ci --registry=https://registry.npmjs.org/`
   - 构建命令：`npm run build`
   - 输出目录：`dist`
4. 创建部署并等待构建完成。

`@iga-pages/data` 使用官方 npm 源安装；如果构建环境访问官方源不稳定，需要先调整构建环境的网络配置，不建议把依赖或密钥打包进仓库。

### 自定义域名

IGA Pages 默认生成的 `*.preview.iga-pages.com` 地址有访问期限和校验限制，不适合作为长期分享入口。正式使用请在 Pages 项目设置中绑定自定义域名并配置 HTTPS。中国大陆加速区域要求域名已完成 ICP 备案。

参考：[设置 Pages 项目](https://docs.volcengine.com/docs/station-wide-acceleration/configure-iga-pages-project?lang=zh) · [自定义域名教程](https://docs.volcengine.com/docs/station-wide-acceleration/iga-pages-custom-domain-tutorial?lang=zh)

## 考勤 ticket 接入

页面支持以下两种传参方式：

```text
https://your-domain.example/?ticket=APPURLWITHTICKET...
https://your-domain.example/#ticket=APPURLWITHTICKET...
```

推荐使用 URL fragment（`#ticket=...`），因为 fragment 不会发送给页面服务器，可减少 ticket 进入访问日志和 Referer 的机会。支持查询参数是为了兼容已有链接。

示例：

```js
const baseUrl = 'https://your-domain.example/';
window.location.replace(`${baseUrl}#ticket=${encodeURIComponent(ticket)}`);
```

不要在代码仓库、README、聊天记录或公开日志中保存真实 ticket。ticket 失效后需要重新获取。

## 数据与安全

- 浏览器使用 `Authorization: Bearer <ticket>` 调用 `/api/marks`。
- 服务端重新向云之家验证 ticket，并从返回记录中取得用户 `oid`。
- Data SDK 查询和写入都按 `{ kind, userId }` 隔离，不信任浏览器传入的用户 ID。
- ticket 不会写入 localStorage，也不会保存到同步记录。
- 标记记录结构为：

```js
{
  kind: 'attendance-mark-v1',
  userId: '由服务端验证后获得',
  markDate: '2026-09-27',
  marked: true,
  updatedAt: '2026-09-27T10:00:00.000Z'
}
```

- 单次查询范围最多 180 天。
- 身份校验结果只在函数实例内缓存 5 分钟，用于减少重复验证。
- 函数返回 `Cache-Control: no-store`，错误信息不暴露内部凭证。

**注意：** 页面和云之家 API 使用浏览器跨域请求，依赖对方允许当前部署域名访问。更换域名后，需要确认云之家接口的跨域策略；如遇 CORS 错误，应通过服务端代理考勤请求，而不是关闭浏览器安全限制。

## 常见问题

### 页面提示“链接中缺少 ticket 参数”

确认最终跳转地址包含 `?ticket=...` 或 `#ticket=...`，并对 ticket 做 URL 编码。某些平台在首次重定向时会移除查询参数，这种情况优先使用 fragment。

### 考勤记录能查看，但调休标记无法同步

检查 `/api/marks` 是否由 IGA Pages Function 正常部署，以及 Data SDK 是否在运行时可访问。仅部署 `dist` 中的静态文件不会包含 `api/marks.js`。

### 构建时找不到 `@iga-pages/data`

确认使用 `npm ci` 和仓库中的 `.npmrc` / `iga.json`。不要切换到缺少该包的第三方镜像源。

### 默认预览链接过期

预览链接不是永久生产地址。请绑定自定义域名，或在分享前重新生成有效的预览访问凭证。

## 参考文档

- [IGA Pages CLI](https://docs.volcengine.com/docs/station-wide-acceleration/iga-pages-cli-guide?lang=zh)
- [IGA Pages Functions](https://docs.volcengine.com/docs/station-wide-acceleration/iga-pages-functions?lang=zh)
- [IGA Pages Data SDK](https://docs.volcengine.com/docs/station-wide-acceleration/iga-pages-data-sdk-reference?lang=zh)
