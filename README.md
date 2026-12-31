# 顺手收了 · B 站与 GitHub AI 收藏助手

[![GitHub release](https://img.shields.io/github/v/release/zxbdzh/shunshou?color=fb7299)](https://github.com/zxbdzh/shunshou/releases/latest) [![MITNC-1.0](https://img.shields.io/badge/license-MITNC--1.0-fb7299)](LICENSE) [![GitHub stars](https://img.shields.io/github/stars/zxbdzh/shunshou?color=fb7299)](https://github.com/zxbdzh/shunshou/stargazers)

[安装](#安装) · [试用示例](#设置-ai-服务) · [整理旧收藏](#整理旧收藏) · [常见问题](#常见问题)

刷到一条香蕉松饼教程，想留着明早做？点视频下方的 **「AI 收藏」**，AI 会从你的收藏夹里挑出最多三个，告诉你为什么合适。点「早餐」就收好了，下次直接去「早餐」找。

![8 秒演示：点「AI 收藏」查看三个推荐和理由，选「早餐」后显示「已收藏到『早餐』」和撤销按钮](.github/assets/readme/usage-flow.gif)

图中使用示例视频和模拟推荐。**装好就能试示例**，不用填密钥，也不会改动你的收藏。在 B 站真正使用时，需要登录 B 站，接入自己的 AI 服务，服务商可能收费。

**直接收藏**用 B 站原来的星星。**拿不准放哪个文件夹**时点「AI 收藏」。[日常收藏](#日常收藏) · [隐私与权限](#隐私与权限) · [开发](#开发)

## 安装

- **Edge** 可以从 [Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/dkhlpbejnpdjbnfejfbjifnfedceegak) 安装。商店审核期间，版本可能比 GitHub 上的发行版旧。
- **Chrome 和 Edge** 都可以从 [GitHub Releases](https://github.com/zxbdzh/shunshou/releases/latest) 下载 `shunshou-<版本>.zip`。解压后，在 Chrome 打开 `chrome://extensions`，在 Edge 打开 `edge://extensions`。开启「开发者模式」，点「加载已解压的扩展程序」，选中包含 `manifest.json` 的文件夹。

这里介绍的是当前仓库的界面。如果装好后仍要悬停才能看到入口，请核对安装的版本。要试用尚未发布的改动，可以按上面的步骤直接加载本仓库根目录。安装或更新后，请刷新之前打开的 B 站视频页。

## 设置 AI 服务

1. 首次安装会打开设置。点「AI 收藏（示例）」，试着选「早餐」，也可以直接「跳过示例」。以后从浏览器工具栏点扩展图标 →「设置」就能回来。升级会沿用已有设置。
2. 选择 DeepSeek、OpenAI、Claude、Gemini 或「自定义」。按页面提示前往服务商网站申请密钥（API Key），填入密钥和模型名。可以点「加载列表」选模型，读不到列表时也能手填。
3. 点 **「测试并保存」**，按浏览器提示允许访问你选的服务。测试会发一条简短消息。看到「测试通过并已保存」就可以去 B 站了。连接失败会保留原设置。如果确定要存下未经测试的配置，点「只保存，不测试」。

<details>
<summary>查看设置截图和自定义服务的填法</summary>

![首次使用时可以先体验示例，再选择 AI 服务](.github/assets/readme/options.webp)

选择「自定义」后展开「查看或修改接口地址和协议」。按服务商文档填写地址，保留版本路径，省去最后的请求名称。比如用 OpenAI Chat Completions 时，填到 `/v1` 即可，扩展会接上 `/chat/completions`。

| 接口协议 | 地址示例 |
| --- | --- |
| OpenAI Chat Completions | `https://api.openai.com/v1` |
| OpenAI Responses | `https://api.openai.com/v1` |
| Anthropic Messages | `https://api.anthropic.com/v1` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta` |

只填你信任的服务地址，优先使用 HTTPS。改到其他域名、端口或从 HTTPS 改为 HTTP 后，需要重新填写密钥。请使用可以直接访问、无需跳转的接口地址。

</details>

## GitHub 收藏（开发版）

1. 在设置 → 支持的平台里启用 GitHub，允许访问 github.com。用同一浏览器窗口登录 GitHub，不需要个人令牌。休眠标签页不参与检测。如果全部休眠，只需打开一个已登录的 GitHub 页面，再回到设置页点「重新检测」。
2. 在公开仓库的 Star 旁点「AI 收藏」，也可从仓库搜索、首页推荐、Explore 和 Trending 的仓库卡片打开。顺手会向 GitHub 精确查询当前仓库并核对列表。若需要使用兼容路径，可能短暂出现后台标签页，请不要切换到该标签。
3. 手选已有列表，或填写新名称。新列表默认公开，可改私密；私密列表不会隐藏公开仓库的 Star。请看清按钮上的动作后再提交。使用 AI 推荐前，先在设置中同意[发送范围](PRIVACY.md)。
4. 结果不明时到 GitHub 操作历史核对，避免重复提交。移出仅针对本次新增的位置，保留 Star 和列表。

已 Star 仓库加入已有列表、从结果面板移出时，顺手优先使用 GitHub 的列表表单。首次 Star、新建和从历史页移出仍走后台仓库页。保存期间请避免在其他设备同时修改同一仓库的分类，GitHub 会接收整组选中的列表。

此处描述工作区开发版，不代表已发布扩展的功能。未对真实收藏完成回归前，请先用模拟数据验收。
## 日常收藏

在视频下方点原来的星星，仍然使用 B 站自带的收藏。点旁边的 **「AI 收藏」** 才会请 AI 帮忙选。

- **推荐合适**就点收藏夹名称。「推荐详情」里可以看 AI 有多大把握、参考了什么。
- **想存到别处**就点「换个收藏夹」，搜索已有收藏夹。输入新名称后，点「创建并收藏」会新建一个仅自己可见的收藏夹。关闭 AI 的新建建议后，仍可自己新建。
- **已经收藏过**，选新位置时会问你「再存一份」还是「移动」。前者保留全部原位置，后者只从你选的一个位置移出。选到已有这条视频的收藏夹时，不会重复添加。
- **选错了**可以在成功提示里点「撤销」，也可以从工具栏打开「操作历史」。撤销不会删除新建的收藏夹。未记下账号的旧记录只能查看。

等推荐时关掉面板或切换视频，插件会停止这次尚未提交的收藏。看到「已提交」后，关窗无法撤回已经发给 B 站的请求。若结果暂时不确定，请先到 B 站核对。新建请求已发出时，可能会留下空收藏夹。

<details>
<summary>自动收藏、全屏播放和三连后提醒</summary>

<img src=".github/assets/readme/popup.webp" width="312" alt="工具栏里的用法、自动收藏和三连后提醒开关">

**自动收藏**默认关闭。开启后仍需点「AI 收藏」。AI 把握达到设置值（默认 80%）且视频还没收藏过时，才会直接存入已有收藏夹。把握不足、已经收藏过或需要新建时，由你决定。

**播放器全屏和网页全屏**下，移动鼠标唤出控制栏就能找到「AI 收藏」。等推荐、自动收好或只收到三连提醒时，视频继续播放。默认在需要选择时暂停，成功或关窗后接着播。你自己暂停、调整进度或切换视频后，插件不会再替你播放。可以在「进阶设置」里关闭自动暂停。普通页面不会暂停视频。

**三连后提醒**默认关闭。开启后，长按点赞完成三连，如果这次新添了收藏位置、AI 又推荐了别的收藏夹，就会出现提醒。点「看看建议」再决定保留原位置还是移动，忽略提醒也不会改变三连结果。

![三连后收到早餐建议，点看看建议后选择移动，成功后可撤销](.github/assets/readme/usage-move.gif)

</details>

<details>
<summary>没看到入口，或者 AI 暂时用不了</summary>

- 确认扩展已启用，允许访问 B 站，并刷新普通的 `www.bilibili.com/video/` 视频页。
- 登录失效时，先登录 B 站再重试。AI 暂时连不上但收藏夹能读到时，可以直接搜索收藏夹，也可以点「重试」。
- 检查服务地址、模型名、密钥和可用额度。反馈问题时请遮住密钥和账号信息。

</details>

## 整理旧收藏

从工具栏打开「整理收藏夹」，选一个收藏夹，点「开始整理」。默认从最近的 50 条开始，也可以每批处理 20 或 100 条。每条视频会单独请求一次 AI 服务。整理过程中新增的收藏留到下一轮。

1. 先看「需要你来选」，可以「换个收藏夹」或「不移动」。想一起检查时，切到「全部」或「按收藏夹查看」。默认帮你勾选把握达到 80% 的建议，勾选标准可以单独调整。
2. 点「核对并移动」看清单，再点「确认移动」。两个收藏夹里都有的视频要单独勾选，才会从原来的收藏夹移出。其他位置保留。
3. 没决定的留到最后看。关页会保留已保存的进度，用同一账号选回原来的收藏夹就能继续。中断的移动会先核对，不自动重发。可以撤销单条操作或最近一批移动。

<details>
<summary>查看整理界面和新收藏夹建议</summary>

![整理示例中有两条需要你来选，另外四条等待核对](.github/assets/readme/manage.webp)

开启新建建议后，同一批里至少有 3 条没有合适位置，才会额外请 AI 分组一次。每组至少 3 条才会提议新建，逐组确认后才创建私密收藏夹。移动视频还要另行确认。整理时的改选不计入日常收藏习惯。

</details>

## 隐私与权限

示例完全在本机运行。B 站真实推荐会把视频资料、收藏夹名称和视频数量、改选示例发给所选 AI 服务。视频页默认参考最多 5 条评论，拿不准时会尝试 AI 服务自带的搜索。在「进阶设置」里可以分别关闭这两项。

同一账号读过列表后，换仓库时可以先搜索和预选，等核对完成再点「加入」或「Star 并加入」。目录缓存在本机有效 7 天，含私密列表名，可在「支持的平台」单独清除。预选后不自动请求 AI。读取失败时可原地重试。

GitHub 需要单独同意 AI 推荐。授权后会发送公开仓库资料、README 简介和所有列表名，包含私密及以后新增的列表。仅手动分类时不发送这些资料。

密钥保存在本机，调用时会发给对应服务。B 站登录信息和 Cookie 不会发给 AI 或搜索服务。详见[隐私说明](PRIVACY.md)和[权限清单](docs/permissions.md)。

## 常见问题

<details>
<summary>试示例会动到我的收藏吗？</summary>

不会。示例在本机模拟。真正推荐要登录 B 站并接入 AI 服务；整理旧收藏会逐条调用服务，想先小范围试用可选每批 20 条。

</details>

<details>
<summary>点了推荐就会自动移动视频吗？</summary>

默认不会。已有收藏选「再存一份」会保留原位置；选「移动」才会从指定位置移出。批量操作也要核对并确认。

</details>

<details>
<summary>提交后断网了，要再点一次吗？</summary>

先去 B 站核对收藏位置，再查看「操作历史」。整理任务可用同一账号打开原收藏夹继续，避免重复操作。

</details>

## 反馈与贡献

[反馈问题](https://github.com/zxbdzh/shunshou/issues/new?template=bug.yml) · [提出建议](https://github.com/zxbdzh/shunshou/issues/new?template=feature.yml) · [贡献指南](CONTRIBUTING.md) · [使用求助](https://github.com/zxbdzh/shunshou/issues/new?template=question.yml)

## 开发

扩展使用 Manifest V3，加载仓库根目录即可，无需构建。`src/content/` 负责视频页和播放器，`src/pages/` 包含工具栏、设置和整理页，`src/background/` 转发 AI 与搜索请求，`src/lib/` 放共用逻辑。

在本机有 Node.js 的环境下运行 `npm test` 可执行离线测试。浏览器场景和真实账号验证见[验收清单](docs/acceptance.md)。

可先在 [Issues](https://github.com/zxbdzh/shunshou/issues) 搜索相同问题。请勿附上密钥或登录信息。

本项目按 [MITNC-1.0 许可](LICENSE) 开源，与哔哩哔哩无隶属关系。
