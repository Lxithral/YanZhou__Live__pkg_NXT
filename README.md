<div align="center">

<img src="assets/A12.png" alt="烟洲校徽" width="80" height="80">

# 烟洲直播包装

[![GitHub Stars](https://img.shields.io/github/stars/Lxithral/YanZhou__Live__pkg_NXT?style=flat-square&logo=github&label=Stars&color=C4A66A)](https://github.com/Lxithral/YanZhou__Live__pkg_NXT/stargazers) [![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

**校园活动的 OBS 直播包装：浏览器播控，透明实时输出。**

[![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/) [![JavaScript ES Modules](https://img.shields.io/badge/JavaScript-ES_Modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black)](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Modules) [![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/HTML) [![CSS](https://img.shields.io/badge/CSS-663399?style=flat-square&logo=css&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/CSS) [![WebSocket](https://img.shields.io/badge/WebSocket-Realtime-4D6BFE?style=flat-square)](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket) [![OBS 1920×1080](https://img.shields.io/badge/OBS-1920%C3%971080-302E31?style=flat-square&logo=obsstudio&logoColor=white)](https://obsproject.com/)

[![License: MIT + NO CLAUDE](https://img.shields.io/badge/License-MIT%20%2B%20NO%20CLAUDE-C4A66A?style=flat-square)](LICENSE)

[功能模块](#features) · [快速开始](#quick-start) · [现场播控](#live-control) · [使用指南](docs/usage.md) · [开发检查](#development)

</div>

![主控台](docs/screenshots/control-panel.png)

面向艺术节、歌唱比赛和校园晚会，将人物、节目、歌词与活动标识集中到一个控制台。主控台、歌词台和 OBS 输出共享状态，支持实时预览、自动保存，以及多页面同步控制。

<a id="features"></a>

## 功能模块

| 模块 | 主要功能 |
| --- | --- |
| **Logo** | 校徽标题与节拍线挂角两种样式；校徽样式可调整文字、字重与颜色。 |
| **人物信息条** | 红金飘带、校徽与楷体姓名；四个人物槽位快速切换，当前只显示一位，附带金色粒子效果。 |
| **节目单** | 演出票根样式，管理节目资料、播放顺序与关联歌词；切换节目自动预载关联歌词到 `00:00` 待命（播歌中不打断），支持撕票动画和撕票后隐藏。 |
| **歌词** | LRC 导入、双语歌词、时间轴推送与走表；曲库保存与播放顺序。 |
| **语音字幕** | 选择麦克风或浏览器标签页音源，通过百炼实时识别生成主持人字幕。 |
| **活动角标** | 校徽图标 + 自定义两行文字（小标与活动主标题），可自由改字、配色、开关图标，并自动限制底部字幕与公告条右边界。 |
| **倒计时** | 设置活动标签和目标时间，以分钟、秒显示剩余时间，到点归零；通过服务端校时与主控台、停靠面板、OBS 保持整秒同步。 |
| **公告条** | 烟洲红金斜切标签 + 鎏金底栏通知横幅，支持单条右进左出全清循环滚动或静态显示、滚速调节与常用公告库一键上屏。 |
| **评分卡** | 烟洲校色风格，内置「实时打分榜」（单人直接输总分亮分 + 自动降序并列排名）与独立「获奖名单」（支持按年级一键生成班级、批量粘贴、自定义奖项、点击快捷分配、展开宽屏双栏大看板拖拽排序与边缘自动滚动、多班级自适应多列同屏及单项大字揭晓）。 |

模块支持显隐、定位、缩放和出入场动画。自动避让会根据实际内容调整显示位置，优先保护歌词与语音字幕；预览背景和选择框不会进入 OBS 输出。

<details>
<summary><strong>展开歌词台预览</strong> · 时间轴推送与走表</summary>

![歌词台](docs/screenshots/lyrics-desk.png)

</details>

<details>
<summary><strong>展开 OBS 停靠面板预览</strong> · 双标签单手播控、3×3 图层大键与参数调校</summary>

<p align="center"><img src="docs/screenshots/obs-dock.png" alt="OBS 停靠面板" width="380"></p>

</details>

[查看 OBS 透明输出示例 →](docs/screenshots/overlay-modules.png)

<a id="quick-start"></a>

## 快速开始

**1 · 启动服务**

Windows 双击 [start.cmd](start.cmd)，保留启动窗口。也可在 **Node.js 22+** 环境中运行：

```sh
npm ci
npm start
```

**2 · 打开播控页面**

| 页面 | 本机地址 | 用途 |
| --- | --- | --- |
| 主控台 | `http://localhost:3000/control.html` | 调整包装、管理人物与节目、实时预览。 |
| 歌词台 | `http://localhost:3000/lyrics.html` | 导入歌曲、控制时间轴与推送。 |
| OBS 停靠面板 | `http://localhost:3000/dock.html` | 嵌入 OBS 自定义浏览器停靠窗口，单手切图层/节目/主持/公告/评分/倒计时，并支持场景联动。 |
| OBS 输出 | `http://localhost:3000/overlay.html` | 透明浏览器来源，叠加到直播画面。 |

**3 · 接入 OBS**

添加「浏览器」来源，填入输出页地址，设置 **1920 × 1080、60 fps**，关闭「不可见时关闭来源」和「场景激活时刷新浏览器」。控制台与 OBS 使用相同的渲染逻辑，刷新或重连后会重新取得最新状态。

如需在 OBS 内直接播控，可在「停靠窗口 → 自定义浏览器停靠窗口」中添加停靠面板地址（或点击主控台顶栏「复制 OBS 面板」），面板在 OBS 内可自动读取当前场景并按规则联动各图层显隐。

默认允许局域网控制，无登录鉴权，请在可信网络使用。仅本机使用可运行 `start.cmd local`；局域网设备将地址中的 `localhost` 换成直播机 IP 即可控制。

<a id="live-control"></a>

## 现场播控

- **人物与节目**：提前录入资料，点击人物卡片切换当前主持人，通过节目网格或左右按钮换节目；节目支持关联曲库歌词并一键按歌名匹配，顺序支持拖动调整。
- **左栏定时上屏、自定义场景与导播辅助**：主控台左侧除 Logo 挂角与活动角标外的 7 个图层支持「定时上屏」小按钮（单击默认 10s 自动下屏、定时中单击续期；长按不松手向右滑出磁吸档位胶囊轨，可选 `取消 / 5s / 10s / 15s / 20s / 30s / 60s / 常驻`）；下方提供 2 个自定义场景空位（与 OBS 停靠面板实时互通）及「节目流 / 状态 / 便签」三合一视图。
- **底部现场导播条**：主控台与歌词台底部常驻九图层 Tally 开关（顺序与左栏一致：`1 Logo · 2 角标 · 3 人物 · 4 节目 · 5 歌词 · 6 语音 · 7 倒计时 · 8 公告 · 9 评分`）、节目上下项、撕票、换主持、歌词播控、清字幕与带 3D 透明机载保险盖的应急清屏；导播热键为纯粹的显隐开关（点击激活、再次点击或按 `Esc` / 切走窗口关闭，仅响应 `1–9` 控制 9 个图层显隐，聚焦输入框或独立热键区自动让路）。
- **歌词推送**：导入 LRC 并保存到曲库，输出源可选时间轴或手动。时间轴支持进度跳转与微调；手动源由底部导播条逐句切换。主控台与歌词台切换自带胶囊滑动与方向性过渡动画。
- **画面调整与精调交互**：在预览中拖动模块，支持「锁定布局」防误拖，使用坐标或四角定位微调；方向键可移动 1 px，按住 `Shift` 移动 10 px。参数滑块支持垂直拉离轨道进入 `0.5× / 0.25× / 0.1×` 游标精调，数字框支持按住左右拖拽调值，已修改参数旁自动出现恢复默认小圆点（点击平滑回弹回默认）。
- **紧急清屏**：首击掀开透明保护盖进入确认态，2.5 秒内再点一键隐藏人物、节目、歌词、语音字幕、公告条和评分卡，保留 Logo、活动角标与倒计时。

常规包装与歌词可以离线工作。**语音字幕需要百炼 API Key 与网络**；在直播机的 `localhost` 页面配置和采集音频，远程普通 HTTP 页面只用于播控。

操作步骤、全部热键、识别配置和现场限制见 [使用指南](docs/usage.md)。

<a id="development"></a>

## 技术与开发

前端使用原生 **HTML、CSS、JavaScript ES Modules**，无需构建即可加载；服务端由 **Node.js HTTP + WebSocket** 提供页面与状态同步。人物和节目保存在 [settings.json](settings.json)，歌曲保存在 [config/lyrics/](config/lyrics/) 独立 JSON 文件中，无需数据库。

```sh
npm test              # 服务、歌词、资料管理、停靠面板与识别协议等测试
npm run check:ui      # 四个页面（主控台、歌词台、停靠面板、OBS 输出）与主要播控行为
npm run check:layout  # 7 个尺寸、深浅主题、九个面板与歌词台，共 140 个场景
npm run screenshots   # 更新四张文档实机截图
```

浏览器命令自动查找 Chrome／Edge，可用 `BROWSER_PATH` 指定浏览器；使用临时配置、临时曲库、独立浏览器资料和随机回环端口，不接触现场设置与凭证。报告和失败截图输出到 `tools/.tmp/`。

换电脑或备份现场时，请同时保留设置与歌词曲库，百炼凭证单独保管。配置结构、备份规则与目录说明见 [使用指南](docs/usage.md#settings)。

## 界面设计致谢

主控台、歌词台与 OBS 停靠面板的黑白纸感 / 深黑曜石视觉语言与精调微交互（日夜变形开关、滚轮数字、游标精调滑块、数值拖拽、参数重置小圆点与机载保险盖开关）改编自非商业开源设计库 [DawnUI](https://github.com/csuyincs-creator/dawnui)（PolyForm Noncommercial License 1.0.0），仅用于校园非商业直播场景。

## 许可

本项目采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) 授权：在 MIT 条款基础上，排除 Anthropic 及其关联方对作品的任何使用，包括 Claude、Claude Code、ClaudeBot 等模型、产品与自动化系统的访问、抓取、训练、评估和调用。完整条款以 [LICENSE](LICENSE) 为准。

## Star 趋势

[![Star History Chart](https://api.star-history.com/svg?repos=Lxithral/YanZhou__Live__pkg_NXT&type=Date)](https://www.star-history.com/#Lxithral/YanZhou__Live__pkg_NXT&Date)
