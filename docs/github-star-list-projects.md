# GitHub 原生收藏列表项目对照

2026-12-30 · 关注用户选定一个仓库后，能否利用已有网页登录，把它加入 GitHub 原生 Lists，保留其他归属并核实结果。

**优先参考 restore-github-starlist 的网页交互和 Stard 的归属保护。** 前者有作者的 Safari 真机报告，后者展示如何防止相邻写入互相覆盖。在本次核对的材料里，未找到与顺手相同的桌面请求返回 422 后已得到明确修复的证据，也未找到从点击到独立确认稳定在 1～2 秒内的公开测量。

## 复用 GitHub 网页的项目

| 项目与一手资料 | 确认的实现 | 适用边界 |
| --- | --- | --- |
| [otnc/restore-github-starlist](https://github.com/otnc/restore-github-starlist/blob/2724cad66151f1a0388336b9b4a4f1efb7e61b02/restore-github-starlist.user.js#L99-L177) · [已合并 PR #2](https://github.com/otnc/restore-github-starlist/pull/2) | 用户脚本给移动端仓库页补列表入口，读取 GitHub 返回的菜单片段。作者报告在 iPhone Safari 验证过加入和移出。 | [保存逻辑](https://github.com/otnc/restore-github-starlist/blob/2724cad66151f1a0388336b9b4a4f1efb7e61b02/restore-github-starlist.user.js#L287-L331)会尝试多个提交途径，收到成功响应就显示已保存。[随后刷新](https://github.com/otnc/restore-github-starlist/blob/2724cad66151f1a0388336b9b4a4f1efb7e61b02/restore-github-starlist.user.js#L266-L285)更新表单信息，未见对最终成员集合的独立比对。不能把相同重试策略带入顺手。 |
| [Fldicoahkiin/GithubStarListsPlus](https://github.com/Fldicoahkiin/GithubStarListsPlus/blob/a342e87e0b32b30c19d4232d018324e9a202733a/README.md#L26-L43) | 浏览器扩展及用户脚本。在 Stars 卡片上[批量添加或移出](https://github.com/Fldicoahkiin/GithubStarListsPlus/blob/a342e87e0b32b30c19d4232d018324e9a202733a/src/content.js#L1881-L1956)，从[原生表单](https://github.com/Fldicoahkiin/GithubStarListsPlus/blob/a342e87e0b32b30c19d4232d018324e9a202733a/src/content.js#L2446-L2474)提取可用操作，[提交并检查 HTTP 结果](https://github.com/Fldicoahkiin/GithubStarListsPlus/blob/a342e87e0b32b30c19d4232d018324e9a202733a/src/content.js#L2576-L2616)。 | 入口发现后固定等 320 毫秒，不是保存总耗时。批量卡片流程不能证明新版仓库页的下拉菜单有同样结构。 |
| [luoling8192/github-star-organizer](https://github.com/luoling8192/github-star-organizer/blob/1edc1ae51460af3855d6f807ce1e57beb5ebfbfc/README.md#L1-L32) | LLM 分类工具，需要在浏览器外配置会话资料。[提交前](https://github.com/luoling8192/github-star-organizer/blob/1edc1ae51460af3855d6f807ce1e57beb5ebfbfc/src/star_organizer/github_web.py#L366-L379)把原有列表和新增列表取并集。 | [保存方法](https://github.com/luoling8192/github-star-organizer/blob/1edc1ae51460af3855d6f807ce1e57beb5ebfbfc/src/star_organizer/github_web.py#L287-L323)按响应码判定。作者仓库的[未合并 PR #2](https://github.com/luoling8192/github-star-organizer/pull/2)报告网页从复选框改为按钮后读取失效。[另一个衍生实现](https://github.com/nishal21/github-stars-organizer/blob/bcc5cac0fb00c37f0dfaafe0421840e046328f91/src/stars_organizer/github_web.py#L1-L4)注明沿用此项目，不能算独立实测。 |
| [Inupedia/Github-Tag-Organizer](https://github.com/Inupedia/Github-Tag-Organizer/blob/ee55b69e2665f87986e648cc1829a76ffc1f5c81/src/github-star-lists-client.ts#L106-L142) | 用 AI 分类后写回 GitHub，合并已有列表和目标列表。 | [解析已有归属](https://github.com/Inupedia/Github-Tag-Organizer/blob/ee55b69e2665f87986e648cc1829a76ffc1f5c81/src/github-star-lists-client.ts#L329-L346)依赖选中的复选框。[合并 PR #1](https://github.com/Inupedia/Github-Tag-Organizer/pull/1)只列出构建测试，没有真实归属核验。 |

**为什么这些项目不能直接解释 422**　网页菜单片段、Stars 卡片表单和仓库页 React 菜单是不同的交互路径。顺手[同一仓库的真实对照](github-web-lists-research.md#真实写入验证)中，原生菜单加入和移出各成功一次，直接追加 B 返回 422，独立回读仍仅有 A。操作目标也不同，不能据此认定出错的是某个参数、某种权限或汉化插件。仅凭其他项目存在写入代码也不能判断其在当前 Edge 上可用。

## 用官方 GraphQL 写回的项目

GitHub [官方 GraphQL 架构](https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/src/graphql/data/fpt/schema.docs.graphql)和本次只读架构查询均可核对 `createUserList`、`updateUserListsForItem`、`addStar`。列表更新接收最终应归属的列表集合。具体授权能否调用需要另行核实，不能从接口存在推断权限。

| 项目 | 可直接借鉴的行为 | 限制 |
| --- | --- | --- |
| [armanckeser/stard](https://github.com/armanckeser/stard/blob/ada751a345f5f012a972339823924c02a48a041e/server/github.ts#L245-L286) | 将写操作串行化。写前重新查所有列表，只增删用户指定的一项。目标状态已满足时跳过写入。 | 代码返回计算出的目标集合，不能替代写后独立回读。[部署说明](https://github.com/armanckeser/stard/blob/ada751a345f5f012a972339823924c02a48a041e/README.md#L90-L99)要求额外授权。 |
| [boffti/stardash · PR #118](https://github.com/boffti/stardash/pull/118) | 作者报告用经典令牌的 `user` 权限分两轮写入 471 个仓库，12 个列表逐一比对零差异。[同步代码](https://github.com/boffti/stardash/blob/f3dfe5cee3f407a95a05a73a01eafb28d4909ac1/lib/github-lists.ts#L332-L365)保留未纳入管理的列表，拒绝写入时降为只读。 | 该 PR 还报告 GitHub App 用户令牌和细粒度令牌写入受限。属于该项目测试结果，不能外推为所有权限组合的统一规则。批量写入间隔未衡量单仓库确认延迟。 |
| [AmintaCCCP/GithubStarsManager](https://github.com/AmintaCCCP/GithubStarsManager/blob/2f5ffaea0c26728f2e0389d0841cc8b3e3c5ad13/src/services/githubListsApi.ts#L757-L765) | 已有写回实现。[提交计划](https://github.com/AmintaCCCP/GithubStarsManager/blob/2f5ffaea0c26728f2e0389d0841cc8b3e3c5ad13/src/store/slices/repositorySlice.ts#L638-L705)保留未管理的列表，跳过归属未变的仓库。 | [性能测试](https://github.com/AmintaCCCP/GithubStarsManager/blob/2f5ffaea0c26728f2e0389d0841cc8b3e3c5ad13/src/store/slices/repositorySlice.listsPush.bench.test.ts#L63-L77)模拟网络请求，不是 GitHub 线上计时。 |
| [starcat-app/Starcat](https://github.com/starcat-app/Starcat/blob/cf0e82fba85f2740e1ea9e68bb1e0b0e2aa9664e/Starcat/Core/Network/GitHubAPI/GitHubStarListsAPI.swift#L165-L201) | 更新时传完整列表集合，读取接口返回的列表，适合作为第一道核对。 | 同一次写操作的返回值和再次从服务端读取的证据强度不同。 |
| [eggplants/gh-starlist](https://github.com/eggplants/gh-starlist/blob/a5732c2cc70af1b62cfc37751e1247d65836f4fa/internal/starlist/item.go#L119-L159) | 把设置列表归属和 Star 作为独立操作。 | 不能将网页首次加入时的 Star 联动直接套到 GraphQL 上。 |

## 仅改善界面或另存分类

- [Nested star lists for GitHub](https://github.com/injaeryou/Nested-star-lists-for-GitHub/blob/6fd546de3b31af35f6583c9d42494fa2e5311e46/README.md#L9-L15)在原生列表上显示层级，适合参考界面交互。
- [Better Github Star](https://github.com/lexmin0412/better-github-star/blob/38991583abf57622bc7b85d349e380cfb226d63f/README.md#L3-L16)使用 Gist 保存自定义标签。它解决的是标签检索和同步，不能证明原生列表写入可行。

## 顺手下一步怎么验证

1. **核实写入路径。** [桌面只读对照](github-web-lists-research.md#桌面网页表单兼容性验证)确认独立网页片段内有列表表单。后续[真实写入验证](github-web-lists-research.md#桌面原生表单真实写入验证)已验证一次保留原分类的追加和定向移出，未证明原先 422 的根因。若比较两种路径速度，仍需使用相同初始归属、目标和核验条件。
2. **保留原归属。** 写前确认账号、仓库编号、完整归属和目标列表编号。待核对记录落盘后才允许一次提交，结果不明时只重新读取，不用备用路径重复写入。优先评估短时复用扩展自己的已就绪仓库页，不接管用户标签。
3. **分开计时。** 报告点击到网页答复、点击到独立回读完成两段时间。分别统计首次 Star、已 Star 追加、移出和新建；同时报告失败及未知结果。顺手的 1.109 秒与 1.080 秒样本从菜单已打开开始，不含完整独立核验。

本轮仅查阅公开项目源码、说明、PR 和官方架构，未安装运行第三方项目，未读写真实收藏。链接尽量固定到核对时的提交，以免默认分支更新后行号漂移。
