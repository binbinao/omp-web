# Omp Web 新手入门

面向第一次接触的人。读完这一篇，你就能把 Omp Web 跑起来，并完成「第一次对话」。

- [这是什么](#这是什么)
- [准备：装两样东西](#准备装两样东西)
- [启动](#启动)
- [第一次使用：五步](#第一次使用五步)
- [日常会用到的概念](#日常会用到的概念)
- [常见问题](#常见问题)
- [进阶](#进阶)

---

## 这是什么

一句话：**Omp Web 是给 [omp](https://omp.sh/)（一个命令行 AI 编程助手）做的网页界面**。

omp 本来活在终端里，你用命令行和它对话。Omp Web 把它搬进浏览器：对话列表、聊天窗口、文件浏览、终端、各种设置，都能点着用。它和 omp 共用同一份数据——在网页里聊的内容，用 omp 命令行也能接着看、接着聊。

不用怕搞坏：它是个本地网页（只在你自己的电脑上跑），数据都存在你电脑里。

## 准备：装两样东西

1. **omp（必需）**：终端里输入 `omp --version` 能看到版本号（19.x）就说明装好了。没有就按 [omp 的安装说明](https://omp.sh/docs/install) 装。
2. **Node.js（用 `npx` 或源码启动时需要）**：22.19.0 或更高版本。打开终端，输入 `node --version` 能看到版本号就说明装好了。没有就去 [nodejs.org](https://nodejs.org/) 下载安装。（如果下载桌面版压缩包，已内置 Node.js，无需单独安装。）

## 启动

### 方式一：桌面版压缩包（推荐，已内置 Node.js，仍需先装 `omp`）

从 [GitHub Releases](https://github.com/binbinao/omp-web/releases/latest) 直接下载对应系统的压缩包并解压：

- macOS（Apple Silicon）：[`Omp-Web-macos-arm64.zip`](https://github.com/binbinao/omp-web/releases/latest/download/Omp-Web-macos-arm64.zip)
- macOS（Intel）：[`Omp-Web-macos-x64.zip`](https://github.com/binbinao/omp-web/releases/latest/download/Omp-Web-macos-x64.zip)
- Windows（x64）：[`Omp-Web-windows-x64.zip`](https://github.com/binbinao/omp-web/releases/latest/download/Omp-Web-windows-x64.zip)

首次打开（未签名构建）：
- **macOS**：右键点击 `Omp Web.app` → **打开**
- **Windows**：弹出保护提示时点 **更多信息** → **仍要运行**

### 方式二：从源码启动（需要 Node.js 22.19.0+）

```bash
git clone https://github.com/binbinao/omp-web.git
cd omp-web
npm install        # 第一次要先装依赖，之后不用再跑
npm run dev
```

### 方式三：通过 Release 压缩包 / `npx` 启动（需要 Node.js 22.19.0+）

可以直接运行 [GitHub Releases](https://github.com/binbinao/omp-web/releases/latest) 中的预构建 `.tgz` 包：

```bash
npx https://github.com/binbinao/omp-web/releases/download/v0.28.0/binbinao-omp-web-0.28.0.tgz
```

> 若仓库已配置 `NPM_TOKEN` 发布到 npm 后，也可直接使用 `npx @binbinao/omp-web`。

启动后浏览器会自动打开 **http://127.0.0.1:30141**。如果没自动打开，手动在浏览器地址栏输入这个地址。

> omp 是默认的对话引擎，不用额外设置。想改用 pi，启动时加 `PI_WEB_AGENT_RUNTIME=pi`。

不想用了：回到终端按 `Ctrl+C`（或关闭桌面应用），服务就停了。数据不会丢，下次启动接着用。

## 第一次使用：五步

打开页面后，从左到右有三块：**左边**是对话列表和项目分组，**中间**是聊天区，**右边**是文件树（没有时可以点右上角「展开文件面板」）。

**第一步：选项目。** 左边列表中，找到你要工作的项目分组，点它的名字。项目分组就是电脑上的文件夹——Omp Web 只显示它认识的文件夹，不会乱翻你的硬盘。

**第二步：新建对话。** 点项目分组旁的「新建对话」（或顶部的 **New**）。一次对话就是一个会话，专注一件事。

**第三步：发消息。** 在底部输入框里打字（比如「你好」），按 **Enter** 发送。模型开始回复时会逐字显示，右上角能看到正在用的模型。

**第四步：看回复。** 回复里可能包含代码块、表格、工具调用等。点消息右下角的 **Copy** 可以复制。

**第五步：换个模型试试。** 顶栏「模型」按钮点开，选一个不同的模型，下一轮对话就会用它。

## 日常会用到的概念

**会话**：一次连续的对话。左侧列表按项目分组，支持搜索（点放大镜）、置顶、归档、删除。会话会按第一条消息自动起名。归档不等于删除，归档的会话随时能找回来。

**文件树**：右边显示当前项目的文件。点文件可以预览；文本文件可以直接在页面里编辑保存；Git 改动（diff）也能看。

**终端**：点顶栏的终端按钮，会在项目目录里开一个 shell，和你在终端里用命令行一样。

**模型**：对话背后的 AI。顶栏选模型、推理深度（reasoning level）和工具配置（tool preset）。每个会话独立记忆，换会话不用重选。

**MCP / 技能 / 插件 / 子代理**：进阶玩法，都在「设置」（右上角齿轮）里：

| 面板 | 是干什么的 | 什么时候用 |
| --- | --- | --- |
| MCP | 给 omp 接入外部工具服务器（数据库、浏览器、搜索……） | 想让 omp 操作别的软件时 |
| 技能 | 教 omp 特定工作流的指令集 | 想让 omp 按固定套路干活时 |
| 插件 | 扩展 omp 的能力模块 | 装第三方能力时 |
| 子代理 | 可派出去干专项活的小代理 | 想把任务拆给多个角色时 |

新手阶段可以先不管这四个面板，默认配置就能正常用。

**设置 › 常规**：主题、字体、字号、语言、通知都在这里。字体可以选下拉里的常用字体，也可以选「自定义…」自己输入。

**设置 › 模型**：在 omp 运行时这里是只读列表——omp 的模型由它自己管理（配置文件或 omp 命令行）。选模型请用顶栏选择器。

## 常见问题

**页面打不开 / 一片空白？** 先确认 Omp Web（桌面应用或 `npm run dev`）还在跑；再按 `Cmd+Shift+R`（Windows：`Ctrl+Shift+R`）强制刷新。改了代码之后个别控件没反应，多半也是这个原因。

**端口被占了（提示端口 30141 被占用）？** 换个端口启动：`PORT=30142 npm run dev`。

**页面提示「没有找到 omp」？** 说明终端里找不到 `omp` 命令。先按 [omp 的安装说明](https://omp.sh/docs/install) 安装，再点页面上的「重新检测」。如果装在了非常规位置，启动时指定路径：`PI_WEB_OMP_BINARY=/path/to/omp npm run dev`。

**提示 Node 版本太低？** 需要 22.19.0 或更高。用 `node --version` 查看，到 [nodejs.org](https://nodejs.org/) 升级后重新运行 `npm install`。

**模型列表是空的？** omp 运行时下模型来自 omp 自己的配置。先确认 `omp` 命令本身能正常用（终端里跑一下 `omp`），再回来刷新页面。

**消息发出去报错「Agent is already processing」？** 上一轮还没完全结束。等一两秒再发。现在已经做了排队处理，正常使用不会再遇到。

**对话列表里找不到新会话？** 刷新页面（`Cmd+Shift+R`）。会话按项目分组，确认你点的是那个项目的「新建对话」。

**害怕点坏东西？** 不会。删会话前有确认；文件编辑会先读后改；MCP、插件这类设置改的是你自己的配置，随时能改回来。

## 进阶

- 想了解 omp 运行时和 pi 运行时的区别、哪些面板为什么不一样：[docs/agents/omp-runtime.md](./agents/omp-runtime.md)
- 各面板的设计细节和坑：[docs/agents/](./agents/)（sessions、chat-transcript、files-and-access、settings-ui 等，一篇一个主题）
- 架构决策记录：[docs/adr/](./adr/)
- 开发者注意事项：[AGENTS.md](../AGENTS.md)
