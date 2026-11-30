# 非工作日打卡记录

一个单页考勤查询工具：查询周末、法定节假日等非工作日的打卡记录，统计内勤工时，并跨设备同步调休标记。

项目使用原生 HTML / CSS / JavaScript，无需前端框架。考勤数据来自云之家，节假日数据来自 Timor API，调休标记通过 **Cloudflare Pages Functions + D1** 同步，不依赖 Supabase 或 IGA。

## 功能

- 查询本月、近 2 个月、近 3 个月或近 180 天的记录。
- 自动识别周末、法定节假日和调休工作日。
- 展示最早 / 最晚内勤时间、内勤工时及非工作日打卡天数。
- 支持待处理、已调休、三倍工资分组。
- 调休标记通过 Cloudflare D1 跨设备同步。
- 桌面表格与手机卡片自适应布局，支持深色模式。
- 请求超时、重复查询防护、空状态和错误提示。

## 项目结构

```text
.
├── index.html                         # 单页应用
├── functions/
│   └── api/
│       └── marks.js                   # Pages Function：身份校验和标记同步
├── migrations/
│   └── 0001_create_attendance_marks.sql
├── public/
│   └── favicon.svg
├── scripts/
│   └── build.mjs                      # 生成 dist 静态产物
├── wrangler.toml                      # Cloudflare 项目与 D1 配置
├── package.json
└── package-lock.json
```

`dist/` 是静态构建产物，`functions/` 由 Cloudflare Pages 自动识别并部署，不需要复制进 `dist/`。

## 本地开发

要求 Node.js **22.12 或更高版本**。

### 仅查看页面

```bash
npm ci
npm run dev
```

Vite 默认监听 `http://localhost:5173`。这个模式只启动前端页面，`/api/marks` 需要 Cloudflare Functions 运行环境。

### 完整本地验证

```bash
npm ci
npm run build
npm run db:migrate
npm run preview
```

打开 `http://localhost:8788`。本地 D1 数据保存在 `.wrangler/` 中，该目录已被 Git 忽略。标记接口仍会真实调用云之家验证 ticket，因此需要有效 ticket 才能测试同步成功流程。

## 部署到 Cloudflare

Cloudflare Pages 默认提供长期的 `*.pages.dev` 地址，不需要购买域名或服务器。小团队使用免费版通常即可。

### 方式一：从 GitHub 导入（推荐）

1. 将本仓库推送到 GitHub。
2. 登录 Cloudflare 控制台，进入 **Workers & Pages → Create → Pages → Import an existing Git repository**。
3. 选择仓库，并使用以下构建配置：
   - 构建命令：`npm run build`
   - 输出目录：`dist`
4. 在 Cloudflare 的 **Storage & Databases → D1** 中创建数据库，名称填写 `smartatt-restday`。
5. 创建数据库后，将生成的数据库 ID 填入 `wrangler.toml` 的 `database_id`。
6. 在本机执行远程数据库迁移：

   ```bash
   npx wrangler login
   npx wrangler d1 migrations apply MARKS_DB --remote
   ```

7. 在 Pages 项目的 **Settings → Bindings** 中确认存在 D1 绑定：
   - Variable name：`MARKS_DB`
   - D1 database：刚创建的 `smartatt-restday`
8. 重新部署项目。以后向 `main` 推送代码会自动构建部署。

### 方式二：CLI 部署

```bash
npm ci
npx wrangler login
npx wrangler d1 create smartatt-restday
```

将命令输出的数据库 ID 填入 `wrangler.toml`，然后执行：

```bash
npx wrangler d1 migrations apply MARKS_DB --remote
npm run build
npm run deploy
```

首次部署按提示创建 Pages 项目。CLI 部署适合验证；后续自动部署建议使用 GitHub 导入方式。

### 自定义域名

`*.pages.dev` 可以直接用于正式分享，自定义域名不是必需的。以后在 Pages 项目的 **Custom domains** 中绑定自己的域名即可。

## 考勤 ticket 接入

页面支持以下两种传参方式：

```text
https://your-project.pages.dev/?ticket=APPURLWITHTICKET...
https://your-project.pages.dev/#ticket=APPURLWITHTICKET...
```

推荐使用 URL fragment（`#ticket=...`），因为 fragment 不会发送给页面服务器，可减少 ticket 进入访问日志和 Referer 的机会。支持查询参数是为了兼容已有链接。

示例：

```js
const baseUrl = 'https://your-project.pages.dev/';
window.location.replace(`${baseUrl}#ticket=${encodeURIComponent(ticket)}`);
```

不要在代码仓库、README、聊天记录或公开日志中保存真实 ticket。ticket 失效后需要重新获取。

## 数据与安全

- 浏览器使用 `Authorization: Bearer <ticket>` 调用 `/api/marks`。
- 服务端重新向云之家验证 ticket，并从返回记录中取得用户 `oid`。
- D1 查询和写入都按 `user_id` 隔离，不信任浏览器传入的用户 ID。
- ticket 不会写入 localStorage，也不会保存到同步记录。
- 标记记录结构为：

```js
{
  id: '服务端生成的 UUID',
  userId: '由服务端验证后获得',
  markDate: '2026-09-27',
  marked: true,
  updatedAt: '2026-09-27T10:00:00.000Z'
}
```

D1 表中的字段使用下划线命名：`user_id`、`mark_date`、`updated_at`，并对 `(user_id, mark_date)` 建立唯一约束。

- 单次查询范围最多 180 天。
- 身份校验结果只在函数实例内缓存 5 分钟，用于减少重复验证。
- 函数返回 `Cache-Control: no-store`，错误信息不暴露内部凭证。
- 原有 IGA 中的标记不会自动迁移到 D1；切换后从新的 Cloudflare 数据库读写。

**注意：** 页面和云之家 API 使用浏览器跨域请求，依赖对方允许当前部署域名访问。更换域名后，需要确认云之家接口的跨域策略；如遇 CORS 错误，应通过服务端代理考勤请求，而不是关闭浏览器安全限制。

## 常见问题

### 页面提示“链接中缺少 ticket 参数”

确认最终跳转地址包含 `?ticket=...` 或 `#ticket=...`，并对 ticket 做 URL 编码。某些平台在首次重定向时会移除查询参数，这种情况优先使用 fragment。

### 考勤记录能查看，但调休标记无法同步

依次检查：

1. `functions/api/marks.js` 是否随 Pages 项目一起部署。
2. Pages 项目是否绑定了名为 `MARKS_DB` 的 D1 数据库。
3. 是否已执行远程迁移：`npx wrangler d1 migrations apply MARKS_DB --remote`。
4. 浏览器 `/api/marks` 响应是否包含 `sync_unavailable`。

### 提示 `invalid_ticket`

确认 ticket 未过期、链接带有正确的 `start` / `end` 参数，并且考勤接口返回了当前用户的 `oid`。页面重新查询或更换日期范围后会重新验证 ticket。

### 本地执行 `npm run preview` 报错

确认 Node.js 版本不低于 22.12，并且已经执行 `npm run build` 和 `npm run db:migrate`。

## 参考文档

- [Cloudflare Pages Functions](https://developers.cloudflare.com/pages/functions/)
- [Cloudflare D1](https://developers.cloudflare.com/d1/)
- [Wrangler D1 命令](https://developers.cloudflare.com/workers/wrangler/commands/#d1)
- [Cloudflare Pages 构建配置](https://developers.cloudflare.com/pages/configuration/build-configuration/)
