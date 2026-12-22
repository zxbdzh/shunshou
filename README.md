<div align="center">

<img src=".github/assets/readme/banner.png" width="100%" alt="顺手收了：看完顺手收，不用再纠结放哪。" />

# 顺手收了

**看完顺手收，不用再纠结放哪。**

在 B 站视频页的收藏按钮旁接上你自己的大模型，按视频内容推荐收藏夹。<br />
确认后收藏；长按三连也是顺手分类，不合适的地方可以直接改过去。

[安装](#安装) · [快速开始](#快速开始) · [功能](#功能) · [配置模型](#配置模型) · [隐私与权限](#隐私与权限) · [开发](#开发)

[![GitHub 下载](https://img.shields.io/github/v/release/zxbdzh/shunshou?style=flat-square&color=00aeec&label=GitHub%20下载)](https://github.com/zxbdzh/shunshou/releases/latest)
[![Chrome](https://img.shields.io/badge/Chrome-Manifest%20V3-242428?style=flat-square&logo=googlechrome&logoColor=white)](#安装)
[![Edge 商店](https://img.shields.io/badge/Edge%20商店-安装-0c59a4?style=flat-square&logo=microsoftedge&logoColor=white)](https://microsoftedge.microsoft.com/addons/detail/dkhlpbejnpdjbnfejfbjifnfedceegak)
[![License](https://img.shields.io/badge/license-MIT-242428?style=flat-square)](LICENSE)

</div>

## 界面

下面是扩展在 Chrome 里的实拍，按场景分组：先是视频页里的入口、判断、候选和三连分类，然后是弹窗、设置页和管理页。截图中的接口地址、收藏夹与记录均为演示数据。

<p align="center">
  <img src=".github/assets/readme/usage-flow.gif" width="100%" alt="完整流程演示：悬停收藏按钮，点「顺手收了」，看完判断过程，从候选收藏夹里点一条收进去。"><br>
  <sub><b>完整流程</b>：悬停收藏按钮 → 点「顺手收了」→ 跑完判断 → 点一条候选收进去。</sub>
</p>

<p align="center">
  <img src=".github/assets/readme/usage-move.gif" width="100%" alt="长按点赞三连后，扩展判断别的收藏夹更合适并提示一键改过去。"><br>
  <sub><b>三连分类</b>：长按三连收进夹子后顺手判断，别处更合适就一键改过去。</sub>
</p>

<table>
  <tr>
    <td colspan="3" align="center">
      <img src=".github/assets/readme/usage-page.webp" width="100%" alt="B 站视频页收藏按钮旁弹出的候选收藏夹。"><br>
      <sub><b>视频页</b>：在收藏按钮旁点「顺手收了」，按内容给出候选收藏夹和把握程度，点哪条收进哪条。</sub>
    </td>
  </tr>
  <tr valign="top">
    <td width="48%" align="center">
      <img src=".github/assets/readme/usage-menu.webp" width="100%" alt="悬停收藏按钮出现的入口菜单。"><br>
      <sub><b>入口菜单</b>：悬停收藏按钮，多一项「顺手收了」，原按钮行为不变。</sub>
    </td>
    <td width="4%">&nbsp;</td>
    <td width="48%" align="center">
      <img src=".github/assets/readme/usage-progress.webp" width="100%" alt="判断过程的步骤清单。"><br>
      <sub><b>判断过程</b>：读收藏夹、抓评论、模型初判、联网复判，当前步高亮。</sub>
    </td>
  </tr>
  <tr>
    <td colspan="3" align="center">
      <img src=".github/assets/readme/usage-candidates.webp" width="100%" alt="候选收藏夹列表。"><br>
      <sub><b>候选收藏夹</b>：最多三条，点哪条收进哪条，不点就关掉。</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src=".github/assets/readme/popup.webp" width="312" alt="弹窗：直接收藏开关、联网方式和记录入口。"><br>
  <sub><b>弹窗</b>：开关直接收藏、选择联网方式，进设置和管理。</sub>
</p>

<p align="center">
  <img src=".github/assets/readme/options.webp" width="100%" alt="设置页：模型接入、收藏行为和联网方式。"><br>
  <sub><b>设置页</b>：填模型接口，调收藏门槛，管联网方式。</sub>
</p>

<p align="center">
  <img src=".github/assets/readme/manage.webp" width="100%" alt="管理页：批量整理和操作历史。"><br>
  <sub><b>管理页（旧版截图）</b>：新版支持分批审阅、恢复草稿和撤销最近一批移动。</sub>
</p>

<p align="center"><sub>以上截图来自登录态的真实 B 站视频页；收藏夹名称、推荐理由、把握程度和接口信息均为演示数据。</sub></p>

## 功能

- **看完就收，不用翻收藏夹。** 在视频页的收藏按钮旁点「顺手收了」，模型读取标题、简介、标签、UP 主、分区和评论摘要，给出最多 3 个收藏夹建议，附把握程度和理由。
- **三连也是顺手分类。** 长按点赞三连把视频收进夹子后，顺手判断它该放哪；如果模型觉得别处更合适，就在收藏按钮旁提示一句，点一下直接改过去，不打断 B 站原本的操作。
- **拿不准就自己定。** 视频页可按把握程度直接收藏（默认关闭）。整理旧收藏时，即使建议已勾选，也要你确认后才移动。
- **分几次整理一个夹。** 从最近收藏的 50 条开始，也可选 20 或 100 条。先看「待判断」，或按目标夹查看全部。可以搜夹改投、留在原夹，没决定的最后再看。
- **该新建就新建。** 现有收藏夹都不合适时，模型会给出新建建议，显示名称和当前数量，你确认后才会创建。
- **越用越合手。** 你手动改选别的收藏夹后，后续建议会跟着你的习惯调整。
- **需要时再联网。** 可选接入 Tavily 或 AnySearch，用公开网页信息辅助判断；不开启就只用视频本身的信息。

## 安装

### 从商店安装（推荐）

- **Edge**：打开 [Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/dkhlpbejnpdjbnfejfbjifnfedceegak)，点「获取」。
- **Chrome**：打开上面的商店地址点「获取」；Chrome 拦截时，按提示到 `chrome://extensions` 打开「允许来自其他商店的扩展」再重试。扩展使用 Manifest V3，Chrome 可直接安装。

商店版本要等审核通过才会更新；想立刻用上新版，走下面的 GitHub 下载。

### 从 GitHub 下载（最新版本）

[Releases](https://github.com/zxbdzh/shunshou/releases/latest) 里的包和商店版本内容一致，发布后即可下载，不用等审核：

1. 打开 [Releases](https://github.com/zxbdzh/shunshou/releases/latest)，在 Assets 里下载 `shunshou-<版本>.zip` 并解压。
2. 打开 Chrome 或 Edge 的扩展管理页（`chrome://extensions`），开启「开发者模式」。
3. 点「加载已解压的扩展程序」，选择解压后的目录。
4. 点工具栏里的扩展图标打开设置，填写模型接口。

也可以直接克隆仓库，加载仓库根目录。

## 快速开始

1. **填好模型。** 在设置页选择接口协议，填写接口地址、API Key 和模型名，点「测试连接」确认能通。
2. **收藏一支视频。** 打开任意 B 站视频页，把鼠标移到收藏按钮上，点「顺手收了」。面板会先显示判断步骤，再列出候选收藏夹。
3. **确认结果。** 点哪个候选就收进哪个，也可以直接关掉面板不收藏。工具栏弹窗 →「整理收藏夹」→「操作历史」可以撤销。
4. **按需打开三连分类。** 首次打开扩展时会问一次；之后可以在设置里的「收藏行为」中随时开关。

### 整理旧收藏

1. 在工具栏弹窗点「整理收藏夹」，选一个来源夹，点「开始整理」。先固定本轮清单，之后新增的收藏留到下一轮。每条视频请求一次你配置的模型，结果逐条显示。
2. 默认预选把握达到 80% 的已有目标夹，可单独调整门槛。批量改投不改变日常推荐偏好。开启新夹建议时，同批至少 3 条没有合适去向才额外归组一次。每组至少 3 条，逐组确认后才建私密夹。
3. 点「核对并移动」检查去向，确认后执行。两边已有的视频需要单独勾选才从原夹移出，保留其他夹的收藏。操作历史支持单条撤销和撤销最近一批，不会自动删夹。
4. 固定清单后，关页会保留已保存的进度。用同一账号选回原夹可继续。上次移动中断时先核对结果，不自动重发；剩下的要重新确认。

旧版记录如果没有保存账号信息，会标为「旧记录 · 账号未知」。为避免误改其他账号，这些记录只能查看，不能直接撤销。

## 配置模型

支持四种接口协议，按你的服务选择即可：

| 协议 | 适用 |
| --- | --- |
| OpenAI Chat Completions | 大多数兼容 OpenAI 的中转服务和自建服务 |
| OpenAI Responses | 支持 Responses API 的服务 |
| Anthropic Messages | Claude 系列 |
| Google Gemini | Gemini 系列 |

只要服务兼容上表中的任意一种协议就能接入，模型名填服务商文档里给的那个。OpenAI、Claude、Gemini、DeepSeek 等主流模型都有人这么用。

<details>
<summary><strong>接口地址怎么填</strong></summary>

填到服务根路径即可，扩展会自己拼接后续路径。例如：

- OpenAI 兼容服务：`https://api.example.com/v1`
- Anthropic：`https://api.anthropic.com`
- Gemini：`https://generativelanguage.googleapis.com`

保存时浏览器会询问该域名的访问权限，这是为了发模型请求。API Key 只保存在本机浏览器里。

</details>

## 隐私与权限

- 整理页会复用 B 站标签页读取收藏；没有可用页面时会在后台临时打开 B 站首页。草稿按账号和来源夹保存在本机。
- 分类会把视频信息、收藏夹名称和数量、近期改选偏好发给你配置的模型，不向模型发送 B 站账号或 Cookie。
- 模型和搜索服务的 Key 保存在本机，只在请求对应服务时使用。
- 权限逐项说明见 [docs/permissions.md](docs/permissions.md)，数据范围见 [PRIVACY.md](PRIVACY.md)。

## 开发

```sh
npm test
```

测试覆盖解析、限流、批量参数、存储和接口请求格式，不发起真实网络请求。

<details>
<summary><strong>目录结构</strong></summary>

```text
src/
  background/   service worker：模型请求、搜索请求
  content/      视频页内容脚本：入口菜单、建议面板、三连分类
  lib/          协议适配、提示词、分类解析、收藏夹接口、历史记录
  pages/        popup、设置页、批量管理页
  assets/       图标
tests/          纯逻辑单元测试
```

</details>

## 反馈

遇到问题或有想法，欢迎在 [Issues](https://github.com/zxbdzh/shunshou/issues) 里说。反馈时附上扩展版本、浏览器版本和复现步骤，会更容易定位。

如果它帮你省了几次纠结，点个 **Star** 就好。

## 许可

本项目基于 **MIT** 协议开源，详见 [LICENSE](LICENSE)。

---

顺手收了不是哔哩哔哩官方产品，与哔哩哔哩无隶属关系。
