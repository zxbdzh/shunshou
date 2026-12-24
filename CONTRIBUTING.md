# 参与顺手的开发

[README.md](README.md) · [Pull Requests](https://github.com/zxbdzh/shunshou/pulls)

从 `master` 新建分支。直接加载含 `manifest.json` 的根目录，不需要打包。先用设置页示例复现；示例不会验证真实账号写入。

| 改动 | 建议核对 |
| --- | --- |
| 视频页或全屏入口 | 不影响原收藏星，关面板后播放状态符合预期 |
| 整理与撤销 | 区分再存一份、移动、重试和中断恢复 |
| AI 协议或权限 | 对照[权限清单](docs/permissions.md)和[隐私说明](PRIVACY.md)，说明会发送哪些新字段 |

提交前运行 `npm test`，参考[验收清单](docs/acceptance.md)记录已验和未验的场景。不要用他人的真实收藏测试。截图请遮住账号、收藏夹名、密钥和 Cookie。

[反馈故障](https://github.com/zxbdzh/shunshou/issues/new?template=bug.yml) · [建议功能](https://github.com/zxbdzh/shunshou/issues/new?template=feature.yml) · [使用求助](https://github.com/zxbdzh/shunshou/issues/new?template=question.yml)
