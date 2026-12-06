# 权限清单

对照 `manifest.json` 逐项说明，确保只申请实际用到的权限。

## permissions

| 权限 | 用途 | 位置 |
| --- | --- | --- |
| `storage` | 保存模型设置、偏好、操作历史 | `src/lib/storage.js`、`src/lib/history.js` |

没有申请 `tabs`、`activeTab`、`scripting`、`cookies`：管理页通过 `chrome.tabs.query` 的 URL 过滤复用已打开的 B 站页面，URL 过滤由下面的 host 权限覆盖；Cookie 由页面上下文自己携带，扩展代码不读取。

## host_permissions

| 域名 | 用途 |
| --- | --- |
| `https://www.bilibili.com/*` | 视频页注入收藏按钮和管理面板；全站注入接口桥接，供管理页转发读写请求 |
| `https://api.bilibili.com/*` | 调用收藏夹列表、收藏/移动、新建收藏夹等 Web 接口 |

## optional_host_permissions

| 域名 | 用途 |
| --- | --- |
| `https://*/*` | 模型接口地址由用户填写，保存和测试连接时才按具体域名申请权限 |

只申请用户实际填写的接口域名，不在安装时索要全部网络访问。

## 内容安全

- 不加载远程代码：所有脚本都在扩展包内，`service-worker.js` 的 `importScripts` 只加载本地 `src/lib/ai-protocols.js`。
- 面板和报告里的外部文本（视频标题、模型理由等）统一转义或以 `textContent` 写入，不拼接未转义的 HTML。
- 写接口（收藏、移动、新建收藏夹）只在 B 站页面上下文执行，沿用页面自己的 Cookie 和 referer。
