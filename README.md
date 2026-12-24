# mdread

本地 Markdown 阅读器：macOS 原生窗口 App、浏览器界面和 Android 应用共享同一套阅读界面。文件从本机读取，默认只在本机回环地址提供页面；支持阅读主题、文档大纲、源码编辑、PDF 导出，以及 KaTeX 公式和 Mermaid 图表。

当前版本：**1.6.13**（macOS / 浏览器），**1.0.8**（Android）。

![mdread 阅读界面](docs/screenshots/reading.png)

> mdread is a local Markdown reader for macOS, the browser, and Android. It renders Markdown with KaTeX and Mermaid, supports editing and PDF export, and keeps documents on the local machine.

## 功能

- **Markdown**：GFM 表格、任务列表、脚注、GitHub 提示框、YAML front matter、代码高亮和复制、KaTeX 公式、Mermaid 图表（ELK 布局）、文档大纲和查找。
- **阅读**：浅色和深色各六套阅读主题，可分别设置外观模式；字号、行高、阅读宽度、标题和行内代码颜色可调；支持扩图、Mermaid 预览缩放、最近阅读和滚动同步。
- **编辑**：`e` 进入源码模式，停止输入约 0.7 秒后自动写回，`⌘S` 立即保存；保留原文件编码、BOM、换行和权限；磁盘冲突时保留草稿；外部修改可热重载。
- **Mac App**：原生标题栏与菜单、文件 / 文件夹选择器、拖放打开、窗口位置记忆、全屏和原生 PDFKit 预览。
- **Android**：Android 8.0 及以上，只读打开单个文件或整个文件夹；支持大纲、查找、公式、图表、主题和打印为 PDF。
- **本地优先**：只监听 `127.0.0.1`，不依赖 CDN，不使用云服务或遥测。

## 快速开始

### 下载应用

发布包在 [Releases](https://github.com/yuchengpersonal/mdread/releases) 页面：

- macOS：`mdread-apple-silicon-<版本>.zip`
- Android：`mdread-android-<版本>.apk`

macOS App 为 Apple Silicon 构建，使用 ad-hoc 签名，未做 Developer ID 签名或 Apple 公证；如果系统阻止首次打开，可在 Finder 中右键点击并选择「打开」。Android 安装包使用项目自建签名，源码仓库不包含签名材料。

### 从源码运行（macOS）

需要 Python 3，只使用标准库，无额外 pip 依赖。

```bash
python3 mdread.py ~/notes          # 阅读目录
python3 mdread.py README.md        # 直接打开单篇文档
./start.sh ~/notes                 # 选择可用的 python3 后启动
./start.sh ~/notes --no-open       # 不自动打开浏览器
```

启动后默认打开 `http://127.0.0.1:7321`。常用参数：

```text
--port 8080        # 指定端口；被占用时自动顺延
--host 0.0.0.0     # 允许局域网访问（默认仅本机）
--no-open          # 不自动打开浏览器
--no-index         # 不建全量索引
--text             # 把 .txt / .rst / .org 也作为可阅读文件
```

可选的开机自启：

```bash
./install-autostart.sh ~/notes
./uninstall-autostart.sh
```

### 构建 macOS App

需要 Apple Silicon Mac、Xcode Command Line Tools、clang、codesign、curl、python3。首次构建会从 python-build-standalone 下载固定版本并校验 SHA-256 的 Python 运行时，缓存到 `build/cache/`。

```bash
./build/build-app.sh              # 生成 mdread.app
```

生成物 `mdread.app` 自带 arm64 Python 运行时、`mdread.py` 和 `view/`，可单独移到「应用程序」。如果已有下载的运行时，可通过 `MDREAD_PYTHON_ARCHIVE` 指向本地归档。

### 构建 Android APK

在 macOS 上运行：

```bash
./android/build.sh
```

需要 JDK 17+、Python 3、Android SDK Platform 35 和 Build Tools 35.0.1。可用 `MDREAD_ANDROID_SDK` 指定 SDK 根目录，用 `MDREAD_ANDROID_JAVA_HOME` 指定 JDK。脚本会在被 `.gitignore` 排除的 `android/.signing/` 中生成签名密钥；**签名密钥和口令不要提交到仓库**。详见 [android/README.md](android/README.md)。

## 安全模型

- 只监听回环地址；`--host 0.0.0.0` 会明确警告。
- 读取与静态资源都限制在启动时指定的根目录内，拒绝 `..`、越界路径和指向根目录外的符号链接。
- 文件扩展名白名单；隐藏目录、隐藏文件不列出，也读不到。
- 写回使用同源校验、`Content-Type: application/json`、`X-Mdread` 请求头和原子替换。
- 页面带严格 CSP、`nosniff`、`DENY`、`no-referrer`；Markdown 和 Mermaid 输出经过 DOMPurify。
- 回环访问校验 `Host` 头，避免 DNS rebinding 攻击。

## 快捷键

| 按键 | 作用 |
| --- | --- |
| `⌘F` / `⌘G` / `⇧⌘G` | 查找 / 下一个 / 上一个结果 |
| `⌘,` | 打开阅读设置 |
| `/` | 聚焦文件筛选 |
| `e` | 编辑当前文件源码 |
| `⌘S` / `Ctrl+S` | 保存当前文件 |
| `b` / `o` | 显示或隐藏左侧文件 / 右侧大纲 |
| `n` / `p` | 下一个 / 上一个文件 |
| `j` / `k` / `g` / `G` | 上下滚动 / 到顶部 / 到底部 |
| `t` | 循环主题 |
| `w` | 切换阅读宽度与页面适宽 |
| `⌘+` / `⌘−` / `⌘0` | 调整阅读宽度 |
| `?` | 快捷键帮助 |
| `Esc` | 关闭弹层或退出编辑 |

## 项目结构

```text
mdread.py              服务器 + CLI（Python 标准库）
start.sh               命令行启动脚本
bin/mdread-open.sh     已在运行则复用，否则启动后再打开
install-autostart.sh   登录自启（launchd）
view/                  前端页面、样式和离线渲染依赖
build/                 macOS 原生启动器和打包脚本
android/               Android 工程、构建脚本和说明
tests/                 安全、可靠性、前端、布局回归测试
examples/              功能演示文档
docs/screenshots/      README 截图
```

## 测试

```bash
python3 tests/security_test.py
python3 -m unittest discover -s tests -p '*_test.py'
node --test tests/frontend_test.cjs
```

部分界面测试需要 macOS 图形会话、辅助功能或屏幕录制权限。Android 构建与使用细节见 [android/README.md](android/README.md)。

## 第三方组件

前端离线资源位于 `view/vendor/`，包括 Mermaid、Mermaid ELK、KaTeX、marked、highlight.js、DOMPurify 及 KaTeX 字体。各组件的许可证和版权声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，原有许可证文本保留在 `view/vendor/`。

## 许可证

项目自身代码采用 [MIT](LICENSE) 许可证，© 2026 yuchengpersonal。第三方组件的版权归各自作者所有。

欢迎通过 Issue 或 Pull Request 反馈问题和改进。
