<div align="center">

<img src="assets/A12.png" alt="烟洲校徽" width="72" height="72">

# 烟洲直播包装

[![GitHub Stars](https://img.shields.io/github/stars/Lxithral/YanZhou__Live__pkg_NXT?style=flat-square&logo=github&label=Stars&color=C4A66A)](https://github.com/Lxithral/YanZhou__Live__pkg_NXT/stargazers) [![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

校园活动的 OBS 直播包装：浏览器播控，透明实时输出。

[快速开始](#quick-start) · [使用指南](docs/usage.md) · [歌词台预览](docs/screenshots/lyrics-desk.png)

</div>

![主控台](docs/screenshots/control-panel.png)

支持 **Logo、人物信息条、节目单、歌词、语音字幕、活动角标、倒计时**，可调整位置、大小与动画，自动避让并同步至 OBS。

<a id="quick-start"></a>

## 快速开始

Windows 双击 [start.cmd](start.cmd)，保留启动窗口；或在 **Node.js 22+** 环境中运行：

```sh
npm ci
npm start
```

| 页面 | 地址 |
| --- | --- |
| 主控台 | `http://localhost:3000/control.html` |
| 歌词台 | `http://localhost:3000/lyrics.html` |
| OBS 输出 | `http://localhost:3000/overlay.html` |

OBS 添加「浏览器」来源，使用输出页地址，设置 **1920 × 1080、60 fps**，关闭「不可见时关闭来源」和「场景激活时刷新浏览器」。

默认允许局域网控制，无登录鉴权，请在可信网络使用；仅本机使用可运行 `start.cmd local`。常规包装和歌词可离线工作，语音识别需要百炼 API Key 与网络，音频采集请在本机 `localhost` 页面操作。

操作、热键、识别配置与备份说明见 [使用指南](docs/usage.md)。

## 开发

```sh
npm test              # Node 测试
npm run check:ui      # 界面联动
npm run check:layout  # 响应式布局
npm run screenshots   # 更新截图
```

浏览器检查使用临时配置，自动查找 Chrome／Edge；可用 `BROWSER_PATH` 指定浏览器。

## Star 趋势

[![Star History Chart](https://api.star-history.com/svg?repos=Lxithral/YanZhou__Live__pkg_NXT&type=Date)](https://www.star-history.com/#Lxithral/YanZhou__Live__pkg_NXT&Date)
