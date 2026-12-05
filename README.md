<a id="top"></a>

<div align="center">

<img src="assets/A12.png" alt="烟洲校徽" width="88" height="88">

# 烟洲直播包装

**面向校园活动的 OBS 直播包装与现场播控**

七个包装模块 · 一个控制台 · 透明实时输出

![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-417E38?style=flat-square&logo=nodedotjs&logoColor=white) ![OBS 透明输出](https://img.shields.io/badge/OBS-1920_%C3%97_1080-772B2C?style=flat-square&logo=obsstudio&logoColor=white) ![WebSocket 实时同步](https://img.shields.io/badge/WebSocket-%E5%AE%9E%E6%97%B6%E5%90%8C%E6%AD%A5-C4A66A?style=flat-square)

[界面预览](#preview) · [快速开始](#quick-start) · [功能一览](#features) · [操作指南](#control-panel) · [直播歌词台](#lyrics-desk) · [设置备份](#settings) · [开发与检查](#development)

</div>

---

本地 Node.js 服务连接控制面板、直播歌词台与 OBS 浏览器来源。浏览器内修改，画面实时同步；原生 HTML／CSS／JavaScript，无需前端构建、数据库或 obs-websocket。

<a id="preview"></a>

## 界面预览

<p align="center">
  <a href="docs/screenshots/control-panel.png">
    <img src="docs/screenshots/control-panel.png" alt="主控台：模块切换、实时画面预览和人物资料管理" width="100%">
  </a>
  <br>
  <sub>主控台 · 模块显隐、画面预览与内容管理，在一页内完成</sub>
</p>

<details>
<summary><strong>查看直播歌词台</strong> · 时间轴、手动推送与语音纠偏</summary>

![直播歌词台](docs/screenshots/lyrics-desk.png)

</details>

<p align="center">
  <a href="docs/screenshots/control-panel.png">主控台原图</a> ·
  <a href="docs/screenshots/lyrics-desk.png">歌词台原图</a> ·
  <a href="docs/screenshots/overlay-modules.png">OBS 透明输出示例</a>
</p>

<a id="features"></a>

## 功能一览

| 模块 | 现场操作与画面效果 |
| --- | --- |
| **Logo 挂角** | 「校徽与标题」和「YZBTVS 节拍线」两种样式，支持主副标题、校徽显隐、文字颜色与字重。 |
| **人物信息条** | 四个备选槽位，一次显示一位。红金飘带、楷体姓名与身份信息，换人及退场带金色粒子效果。 |
| **节目单** | 独立节目资料库，快选、前后切换与排序；「票根 · 艺术节」卡片支持撕票和撕票后自动隐藏。 |
| **歌词字幕** | LRC 时间轴或手动逐句推送，支持中英对照，语音识别可用于时间轴纠偏。 |
| **主持人语音字幕** | 浏览器采集音源，经百炼云端识别后上屏，支持清屏与字幕外观调整。 |
| **活动角标** | 歌手大赛角标图，支持显隐、大小、透明度与位置调整。 |
| **倒计时** | 设置标签与目标时间，以「分／秒」显示剩余时间，到点停在零。 |

所有模块都支持整体显隐、缩放、透明度、位置与独立出入场动画，并共用自动避让与实时同步。

> [!NOTE]
> 常规包装、节目单、倒计时和歌词手动／时间轴在依赖安装后可离线运行。主持人语音识别与歌词语音纠偏依赖阿里云百炼和网络连接，无需本地模型、WSL 或 Python。

<a id="quick-start"></a>

## 快速开始

**1 · 启动本地服务**

Windows 双击 [start.cmd](start.cmd)，保留启动窗口。也可在 **Node.js 22 及以上**的环境中执行：

```sh
npm ci
npm start
```

**2 · 打开工作页面**

| 页面 | 本机地址 | 用途 |
| --- | --- | --- |
| 主控台 | `http://localhost:3000/control.html` | 调整模块、管理人物与节目、预览画面。 |
| 歌词台 | `http://localhost:3000/lyrics.html` | 导入 LRC、手动推送、时间轴与语音纠偏。 |
| OBS 输出 | `http://localhost:3000/overlay.html` | 透明浏览器来源，直接叠加在直播画面上。 |

**3 · 接入 OBS**

添加「浏览器」来源，填入输出页地址，宽度设为 **1920**、高度设为 **1080**。浏览器来源与 OBS 输出帧率均建议设为 **60 fps**，并关闭「不可见时关闭来源」与「场景激活时刷新浏览器」。

包装输出页透明，控制面板的背景、安全区与选择框不会进入 OBS。主控台、歌词台和输出页共用 WebSocket 状态，刷新或重连会重新取得最新设置。

<details>
<summary><strong>局域网控制、端口与音频采集限制</strong></summary>

[start.cmd](start.cmd) 与 `npm start` 默认监听 **`0.0.0.0:3000`**，同一局域网设备可通过 `http://直播机的局域网IP:3000/control.html` 控制。服务**没有登录或身份鉴权**；能访问该服务的设备可以修改直播内容和配置，应在可信网络使用。

仅在直播机本机操作时，使用 `start.cmd local` 或 `node server/server.js --local`，监听地址为 `127.0.0.1:3000`。`HOST` 可指定其他监听地址，`PORT` 可更换端口，修改后须同步更新浏览器及 OBS 地址。Windows 首次开放局域网访问时可能需要允许防火墙访问。

**音频采集请在直播机的 `localhost` 或 `127.0.0.1` 页面操作。** 远程设备通过普通局域网 HTTP 地址可以控制包装，但浏览器不把它视为安全上下文，不能进行本项目的麦克风／浏览器音源采集。远程控制不会绕过这项浏览器限制。

</details>

<a id="control-panel"></a>

## 控制面板

「模块」栏可切换七个模块，模块卡片上的按钮直接控制显隐。设置区通常分为四段：

- **显示内容**：Logo 样式、标题与校徽；人物槽位和资料库；节目库；歌词播放顺序；倒计时标签与目标时间等。
- **外观**：整体大小和透明度，以及适用模块的文字颜色。校徽保留原图颜色；Logo 的校徽样式支持 MiSans 可变字体字重 150–700。当前人物飘带与节目票根采用固定配色。
- **位置**：输入坐标、使用滑条或四角快捷定位，也可直接拖动预览。位置范围会按模块实际尺寸约束；人物条的水平坐标同时影响居中区域的边距。
- **出场／退场**：无、淡入淡出、上浮、下沉、左滑、右滑、缩放。界面时长范围为 **200–2000 ms**，以 50 ms 为步长。

拖动时约每秒 30 次同步位置，松手后写盘。界面显示自动保存与连接状态。主题可跟随系统或选择深／浅色；预览背景可选实色灰底、浅色底或中性灰棋盘格，主预览与局部放大共用选择，并保存在当前浏览器，不影响输出画面。

顶部「歌词台」在同一标签页切换，「打开输出页」另开标签页。现场彩排时，先确认七个模块的实际位置与可见状态，再测试歌词走表和现场音源。

### 实际热键

热键按焦点所属区域生效，输入资料时不会作为全局播控键执行。

| 聚焦位置 | 按键 | 操作 |
| --- | --- | --- |
| 人物「热键」提示框 | `0` | 切换人物模块整体显隐。 |
| 节目「热键」提示框 | `←` / `→`、`0` | 上一节目／下一节目、节目模块显隐。 |
| 节目排序手柄（已解锁排序） | `↑` / `↓` | 将该节目移动一位。 |
| 主预览画布 | 方向键，或 `Shift` + 方向键 | 移动当前可见模块 1 px，或 10 px。 |
| 模块标签 | 方向键、`Home` / `End` | 切换模块，或跳到首个／末个模块。 |
| 歌词台手动热键框或歌词行按钮 | `Enter`、`→`、空格；`←`；`Esc` | 下一句；上一句；清屏。 |

人物热键当前只有整体显隐，数字 `1–4` 不切槽位。切换当前主持人请点击人物卡片。

## 人物与节目管理

在相应模块的「显示内容」区维护人物库、四个人物框与节目库。资料编辑支持新增、修改和删除；断线时保留编辑草稿，写盘成功后同步到其他控制页。

人物库与槽位分开保存。四个框各关联一位人物，点击已有人的卡片，将其设为当前主持人；「选择人物／更换人物」可按姓名或班级搜索，选人后切到该框。当前框由 `modules.hosts.activeSlot` 表示，范围为 **0–3**。当前界面始终保留四个框，一次仅渲染 `activeSlot` 指向的一位；选择第 3／4 框时会自动提高兼容字段 `slotCount`，并解除目标槽位的旧隐藏状态。

人物条使用红金飘带与校徽，姓名优先使用系统楷体（KaiTi／STKaiti／Kaiti SC，缺失时回退衬线字体），上方显示班级或身份。切换人物和隐藏时有金色粒子效果；系统启用「减少动态效果」时会跳过这些效果。位置、大小、透明度与出入场动画作用于当前人物条。

H/G/I 多条人物外观及自定义配色已退出当前界面。服务端仍读取旧设置中的相关兼容字段，保留原配置时无需手动删字段；这些字段不再提供当前人物条的样式切换功能。

节目通过当前节目卡左右按钮或「快速切换」网格选择，资料在「节目资料库」编辑。当前编辑字段为编号、类型、标题、演出者和描述。服务端保留 `cover` 兼容字段，但**当前界面不提供封面地址输入，票根也不显示封面**。

首次补齐管理数据时载入默认的四位主持人与十三项节目；初始化后即使删成空库也会保留。人物和节目使用稳定 ID。删除被使用的人物会清空并隐藏相关槽位；删除当前节目时先选后继，没有后继则选前一项。

**调整节目顺序**：点击「解锁排序」，拖动六点手柄，或聚焦手柄后按 `↑` / `↓`。每次移动都会保存、同步，并按新顺序生成编号，同时保持当前节目的 ID。「撤销排序」可撤销本次连接内最近一次有效移动；列表被其他操作改变后不再提供旧撤销。准备播出时可重新「锁定排序」。

资料位于 [settings.json](settings.json) 的 `modules.hosts.people`、`slots` 和 `modules.program.items`、`selectedId`。管理操作经同一 `/ws` 的 `hosts:manage`／`program:manage` 命令执行，成功返回 `management:result`。每库最多 200 项、80 KiB，普通消息限制为 16 KiB。

## 节目卡片（票根 · 艺术节）

节目单显示为一张演出票：左侧绛红主票排内容，右侧米色存根放序号与校徽，中间是齿孔撕票线，半圆缺口透出舞台画面。大小 100% 时宽 510 px，高度随介绍、演出者和「接下来」内容变化。字体和素材来自本地文件。

- **标签与类型**：顶部两枚标签；主标签默认「正在演出」，下一项标签默认「接下来」。
- **标题**：过长时从 37.5 px 逐步缩小，最小 25.5 px，仍放不下时显示省略号。
- **演出者**：最多两行；超出后竖向无缝循环滚动，默认速度 24 px／秒。
- **介绍**：最多三行；超出后按每秒约 3.5 个汉字的阅读速度换算上滚速度。滚到文末停留 2.5 秒，淡出回到开头，再停留 1.5 秒继续。右侧细竖条显示可视比例与滚动位置。
- **序号**：显示在存根上；没有序号时使用放大的校徽。
- **接下来**：显示资料库下一项的标题；最后一项时隐藏，卡片自动变短。类型、演出者或介绍留空也会隐藏对应区域。

只有内容溢出时才滚动。上屏后先等待入场动画，再停 1.5 秒；切节目或修改内容时从头开始，拖动和缩放不会重置，退场结束后停止。旧配置没有节目库时仍兼容 `current`／`next` 文字。

节目设置顶部有「撕开票根」。撕开时米色存根沿齿孔拉开，主票保持原位；按钮变为「恢复票根」。勾选 **「撕票后隐藏」** 后，服务端在撕票动画结束（约 1080 ms）时将节目单隐藏，再按配置的退场动画退场。恢复票根、切换节目、隐藏节目或关闭自动隐藏会取消待执行的隐藏。

切节目或重新上屏时恢复完整票根。撕票状态同步至预览与 OBS；刷新页面取得当前状态，不重播动画；服务重启后恢复完整票根。「撕票后隐藏」偏好保存在 `modules.program.autoHideAfterTear`。

默认 Logo 在 X 112、Y 70，节目卡在 X 1280、Y 770，可在预览中调整。若需修改滚动参数，参见 [perf-scroll.js](public/js/motion/perf-scroll.js) 的 `PERF_SCROLL` 与 [intro-scroll.js](public/js/motion/intro-scroll.js) 的 `INTRO_SCROLL`。

[查看 OBS 透明输出示例 →](docs/screenshots/overlay-modules.png)

## 倒计时

在「倒计时」中填写标签与目标时间，再打开显示开关。目标时间可写为 `19:30`、`19:30:00`（按当天计算），或 `2026-12-05T19:30` 这类日期时间。标签留空时只显示数字；目标为空或无法解析时显示 `-- 分 -- 秒`。

倒计时显示总分钟数和秒数，每 250 ms 更新一次，剩余秒数向上取整，达到或超过目标后保持 `00 分 00 秒`。只填钟点时，已经过去的时间不会自动改到明天。计算使用**每个浏览器的本地时钟**；无时区日期时间按该设备本地时区解析，跨设备使用时应先校准系统时间和时区。

<a id="lyrics-desk"></a>

## 直播歌词台

点击主控台顶部「歌词台」，或访问 `http://localhost:3000/lyrics.html`。主控台负责歌词外观、位置、动画和曲库播放顺序，歌词台负责现场内容、走表与输出源。两页共享主题偏好。

OBS 和主预览只显示当前一句歌词，整句一次点亮。带中英对照的 LRC 可合成主行和较小的译文行；没有译文时只占一行。

导入时可读取 `[ti:]` 歌名与 `[ar:]` 歌手，也可手动填写。点击「保存并载入」，歌曲写入配置目录下的 [config/lyrics/](config/lyrics/) 独立 JSON，之后可从曲库再次载入。同名歌曲默认另存新版本，也可明确选择替换已有版本。曲库随项目一起复制后可在另一台电脑使用。

- **A 列时间轴**：粘贴或导入 UTF-8 LRC。相邻两行时间相同且只有一行含汉字时可合并主行和译文；三行以上共用时间戳会提示重复。`[offset:+500]` 将行和字时间提前 500 ms，负值延后。歌曲结束时间可手填或读取 `[length:分:秒]`；均未提供时依据末段换行间隔和末句长度估算。载入后选择时间轴推送，根据独立播放的现场伴奏起表，可点歌词跳转、拖动进度或用 ±0.5 秒微调。
- **B 列手动**：选择并推送歌词句子；可设置每 5 秒或 10 秒自动切句，到末句或清屏时停止。热键见上表。
- **C 列时间轴纠偏**：采集音源并匹配已载入歌词，校准 A 列进度。「匹配参考」的转写用于核对，输出仍是导入的歌词。
- **D 列下一首**：默认收起。A 列进入结束前 15 秒且有下一首时展开，可预览并手动载入下一首，不会自动换歌。

输出源可选时间轴或手动。停止推送后保持「待推送」。输出源与会话进度随设置保存；Node 重启后恢复上次推送源，时间轴暂停在保存位置，手动字幕恢复保存内容。若已停止推送，重启后仍保持停止。OBS 短时断线时，时间轴会依最后收到的速率走到文档末尾，手动字幕保留最后一条画面；浏览器音频采集需要重新启动。

### 百炼实时识别配置

主持人字幕与歌词纠偏共用一路百炼实时识别，同一时间只开启一路采集。可选择「千问 3 实时」「千问音频 3.0 流式」，或填自定义模型 ID；名称带 `streaming` 的使用流式任务接口，其余使用实时会话接口。两个用途共用现有 OBS 输出页。

1. 在 [阿里云百炼](https://bailian.console.aliyun.com/) 的华北 2（北京）业务空间创建 API Key。
2. 在本机主控台「主持人语音字幕」展开「API Key」，填写 Key；使用业务空间专属域名时填写对应工作空间 ID（通常以 `llm-` 开头），否则可留空。点击「保存 API Key」，写入本机 [.env](.env) 并立即用于当前服务。保存前先停止采集或连接测试。
3. 点击「测试连接」。测试验证会话配置，不传音频。通过后选择麦克风、VB-CABLE 或浏览器标签页音源；主持人字幕点「启动识别」，歌词纠偏在歌词台点「启动采集」。浏览器能采集的设备和共享音频取决于系统及浏览器授权。

也可将 [.env.example](.env.example) 复制为 [.env](.env)，手工配置 `DASHSCOPE_API_KEY` 和可选的 `DASHSCOPE_WORKSPACE_ID`，再启动服务。启动时同名环境变量优先；主控台保存后立即使用新配置。已保存的密钥不回显，不进入 [settings.json](settings.json) 或浏览器 `localStorage`；不要把本机 [.env](.env) 放进共享部署包。

主持人字幕默认「千问音频 3.0 流式」，歌词纠偏默认「千问 3 实时」，模型选择在当前浏览器中由两页各自保存。流式模型支持主持人「临时热词」：一行一个或逗号分隔，最多 50 项；可补入活动词表。修改热词后需重新启动识别。[流式热词参数说明](https://help.aliyun.com/zh/model-studio/qwen-audio-asr-streaming-client-events)

**启动识别后音频会传给百炼并按云端服务规则计费。** 项目不将识别音频或临时转写写入磁盘。无密钥、断网或云端不可用时，其余包装和歌词手动／时间轴仍正常工作。[实时接口](https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-interaction-process) · [百炼定价](https://help.aliyun.com/zh/model-studio/model-pricing)

### 主持人语音字幕

在主控台直接选择音源并启动识别，打开模块显示即可上屏。设备列表提供实时电平条；首次使用需授权麦克风，拒绝后页面会提示放行步骤。可停止采集、清屏，或调整字幕颜色、位置、大小和动画。

字幕按纯文本显示，长句取末尾最多 120 字并自动缩放换行。停顿不会自动清屏，最后一句保留到手动清屏、断开音源或退出采集页面；刷新 OBS 会恢复当前字幕，Node 重启不恢复主持人旧话语。切换到歌词纠偏前先停止主持人采集，再在歌词台选音源启动。

### 歌词时间轴纠偏

C 列启动采集，A 列推送时间轴并播放后，勾选「时间轴自动纠偏」。百炼返回草稿与定稿，纠偏依据定稿对应的音频位置估算，界面标记「时间估算」，并显示偏移、对齐置信度与修正记录。过时、缺少有效结束位置、低置信度或无法区分的重复歌词会跳过。

请用现场伴奏和人声彩排：间奏、重复段落、网络抖动都会影响识别与匹配。断网、额度不足或音频积压时可停止采集，处理后手动重新启动；已推送的普通歌词仍可继续操作。

<a id="settings"></a>

## 设置保存与备份

日常设置保存在 [settings.json](settings.json)，歌词曲库保存在 [config/lyrics/](config/lyrics/)。画面先实时更新，连续输入在停止约 120 ms 后合并写盘；「已保存」表示对应版本已写入，正常退出会保存最后修改。手工编辑前先退出服务，损坏或不合规的配置会导致启动报错，原文件保留。

迁移沿用 `version: 5`：v1 Logo 单模块改为模块结构，v2→v3 补 `showMark`，v3→v4 补 `weight`，v4→v5 补人物槽位数量并处理旧默认文字色。缺少的较新模块使用默认值；部分新增可选字段在读取时补默认值。

备份由相应迁移触发，生成在**设置文件旁**，已有同名备份不会被覆盖：

| 文件后缀 | 触发情况 |
| --- | --- |
| `.pre-management.bak` | 补齐人物或节目资料库之前。 |
| `.pre-library.bak` | 将旧内嵌歌词迁入曲库，或更新所引用歌曲版本时。 |
| `.pre-lyrics.bak` | 其余需要写回的旧设置迁移，包括首次补入歌词模块。 |

默认设置路径下名称如 `settings.json.pre-management.bak`。迁移可能同时生成管理备份与另一种备份，均直接留在设置文件旁；服务不会自动将它们移动到其他目录。如需集中归档，可自行建立备份目录。换电脑或恢复现场时请同时保留设置与歌词曲库；百炼凭证单独保管。

当前歌曲引用在曲库找不到时，服务会跳过该歌曲并显示提示，其他设置仍可使用；不会仅因此立即改写设置文件，可从曲库重选或重新导入。

### 设置结构要点

<details>
<summary><strong>展开 JSON 示例与字段范围</strong></summary>

以下仅展示关键字段，**不是可直接覆盖完整设置的配置文件**；各模块还包含自己的内容、位置、动画和兼容字段。

```json
{
  "version": 5,
  "canvas": { "width": 1920, "height": 1080 },
  "layout": { "autoAvoid": true },
  "modules": {
    "logo": {
      "variant": "school", "showMark": true,
      "title": "中山市烟洲中学", "subtitle": "YANZHOU · LIVE",
      "textColor": "#772B2C", "weight": 500,
      "x": 112, "y": 70, "scale": 1, "opacity": 100,
      "animation": { "enter": "fade-up", "exit": "fade-down", "duration": 600 }
    },
    "hosts": {
      "activeSlot": 0, "slotCount": 4,
      "people": [{ "id": "person-1", "name": "张三", "title": "高二（1）班", "bio": "" }],
      "slots": [
        { "personId": "person-1", "hidden": false },
        { "personId": null, "hidden": true },
        { "personId": null, "hidden": true },
        { "personId": null, "hidden": true }
      ]
    },
    "program": {
      "autoHideAfterTear": false, "selectedId": "program-1",
      "items": [{ "id": "program-1", "number": "01", "type": "舞蹈", "title": "开场舞", "performer": "舞蹈社", "desc": "", "cover": "" }]
    },
    "lyrics": { "visible": true, "textColor": "#F4F0E8" },
    "speech": { "visible": false, "textColor": "#F4F0E8" },
    "eventMark": { "visible": true },
    "countdown": { "visible": false, "label": "距离开始", "target": "19:30", "textColor": "#F4F0E8" }
  }
}
```

Logo 的 `variant` 为 `school` 或 `rhythm`，标题、校徽显隐、颜色与字重只用于校徽样式。人物 `slots` 必须始终保留四项；旧样式与颜色字段由服务端兼容处理，节选中省略。未提供 `layout.autoAvoid` 时默认开启避让。

服务端字段范围：颜色为六位 HEX，坐标 X 0–1920／Y 0–1080，`scale` 0.25–3，`opacity` 0–100。**服务端接受动画时长 100–3000 ms；当前界面只提供 200–2000 ms**，不要把界面滑条范围误认为配置校验的完整范围。实际拖动位置还受模块尺寸与安全区约束。

</details>

## 自动避让

- 实际重叠时才触发。Logo 与活动角标固定；歌词和语音字幕按可见文字优先占位，透明留白可重叠，节目卡、人物条和倒计时随后避让，人物条优先靠中。
- 优先在下半屏同高度寻找左右空位，再考虑上下或斜向移动，尽量留出 16 px 间距；空间不足时优先保护字幕。过高模块保留尺寸并贴近底边。
- 偏移只用于画面，不改保存坐标。原位空出后滑回，正在退场的模块占位到动画结束。输出与预览共用算法，移动缓动约 0.35 秒。
- 主预览拖动期间冻结避让，松手后重算；OBS 在拖动时实时避让。工具栏开关保存在 `layout.autoAvoid`。

## 文件结构

<details>
<summary><strong>展开项目目录</strong> · 服务端、前端与维护工具</summary>

```text
server/                 Node HTTP、WebSocket、资料库与字幕会话
  server.js               静态文件、/api/state、/health、/ws、/asr
  stage-management.js     人物／节目资料校验与管理
  lyrics-session.js       歌词会话、时间轴与手动推送
  lyrics-library.js       曲库原子读写
  asr-capture.js          百炼云端识别与单路采集
  asr-match.js            歌词匹配纠偏
  speech-session.js       主持人字幕会话
public/                 浏览器直接加载的前端，无打包步骤
  control.html            主控台
  lyrics.html             歌词台
  overlay.html            OBS 透明输出
  css/                    页面样式
  js/core/                模块层、主题、自定义下拉等公共逻辑
  js/render/              七个模块渲染器
  js/lyrics/              LRC 模型与客户端时钟
  js/asr/                 识别控件、参数、设备电平与音频 worklet
  js/stage/               资料管理和自动避让
  js/motion/              节目卡文字滚动参数
config/                 默认人物／节目资料和歌词曲库
assets/                 本地字体与图像
  A12.png                 Logo 校徽
  mark-emblem.png         人物飘带校徽
  yanzhou-rhythm.png       YZBTVS 节拍线挂角
  yanzhou-watermark.png    节目票根校徽
test/                   node --test 测试
tools/                  启动、浏览器检查与截图脚本
  browser-fixture.cjs      浏览器脚本共享的临时服务／配置入口
  .tmp/                   检查报告与诊断截图（不入库）
docs/screenshots/       当前三张界面／输出截图
```

静态服务将 `/xxx` 映射至 `public/xxx`，将 `/assets/xxx` 映射至 `assets/xxx`。模块定位、缩放、透明度与动画共用 [module-layer.js](public/js/core/module-layer.js)，自动避让位于 [stage-avoidance.js](public/js/stage/stage-avoidance.js)。

</details>

<a id="development"></a>

## 开发与检查

```sh
npm ci
npm test
npm run check:ui
npm run check:layout
npm run screenshots
```

- `npm test`：运行 Node 测试，覆盖服务、资料管理、歌词、识别协议、避让和滚动等行为。
- `npm run check:ui`：检查三个页面、七个模块与主要控制行为。
- `npm run check:layout`：检查 7 个尺寸、深／浅主题，以及七个主控台面板和歌词台，共 112 个场景。
- `npm run screenshots`：生成 [control-panel.png](docs/screenshots/control-panel.png)、[lyrics-desk.png](docs/screenshots/lyrics-desk.png) 和 [overlay-modules.png](docs/screenshots/overlay-modules.png)，均为 1920 × 1080。

三个浏览器命令共用 [browser-fixture.cjs](tools/browser-fixture.cjs)：自动创建临时演示配置、临时曲库与浏览器资料，服务和浏览器调试端口均随机分配并只监听回环地址；不接触现场设置、曲库、凭证或现有浏览器资料，也不建立云端 ASR 连接。自动查找 Chrome 或 Edge，找不到时用环境变量 `BROWSER_PATH` 指向浏览器可执行文件。报告与失败截图输出到 [tools/.tmp/](tools/.tmp/)，临时服务与浏览器在完成后关闭。

当前验证结果：

| Node 测试 | 界面联动 | 响应式布局 | 文档截图 |
| :---: | :---: | :---: | :---: |
| **122 / 122** | **24 / 24** | **112 / 112** | **3 张已核对** |

以上检查不涵盖 OBS 实际出画延迟或真实云端识别效果，现场仍需彩排。

---

<div align="center">

[返回顶部 ↑](#top)

**烟洲直播包装 · YanZhou Live**

如果这套工具帮到了你的直播，欢迎点一颗 Star。

[![GitHub Stars](https://img.shields.io/github/stars/Lxithral/YanZhou__Live__pkg_NXT?style=flat-square&logo=github&label=Stars&color=C4A66A)](https://github.com/Lxithral/YanZhou__Live__pkg_NXT/stargazers) [![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

</div>
