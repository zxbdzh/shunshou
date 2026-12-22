# 权限清单

对照 `manifest.json` 逐项说明，确保只申请实际用到的权限。

## permissions

| 权限 | 用途 | 位置 |
| --- | --- | --- |
| `storage` | 保存模型设置、偏好、操作历史及按账号和来源夹隔离的本机草稿 | `src/lib/storage.js`、`src/lib/history.js`、`src/lib/organizer.js` |

没有申请 `tabs`、`activeTab`、`scripting`、`cookies`：整理页通过 `chrome.tabs.query` 的 URL 过滤复用 B 站页面，没有可用页面时会临时打开后台标签页。登录 Cookie 由浏览器携带，内容脚本读取 `bili_jct` 用于 B 站写请求校验。

## host_permissions

| 域名 | 用途 |
| --- | --- |
| `https://www.bilibili.com/*` | 视频页注入收藏按钮和管理面板；全站注入接口桥接，供管理页转发读写请求 |
| `https://api.bilibili.com/*` | 调用收藏夹列表、收藏/移动、新建收藏夹等 Web 接口 |
| `https://api.tavily.com/*`、`https://api.anysearch.com/*` | 视频页启用相应外部搜索时查询资料，批量整理不调用 |

## optional_host_permissions

| 域名 | 用途 |
| --- | --- |
| `https://*/*`、`http://*/*` | 模型接口地址由用户填写，保存和测试连接时才按具体域名申请权限 |

只申请用户实际填写的接口域名，不在安装时索要全部网络访问。

## 内容安全

- 不加载远程代码：`service-worker.js` 的 `importScripts` 只加载扩展包内的 `src/lib/ai-protocols.js` 和 `src/lib/websearch.js`。
- 面板和整理页里的外部文本（视频标题、模型理由等）统一转义或以 `textContent` 写入，不拼接未转义的 HTML。
- 写接口（收藏、移动、新建收藏夹）只在 B 站页面上下文执行，沿用页面自己的 Cookie 和 referer。
