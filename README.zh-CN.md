# mdread

[English](README.md) · [简体中文](README.zh-CN.md)

本地优先的 Markdown 阅读与编辑工具，支持 macOS、浏览器和 Android。舒适阅读、直接编辑本地文件、导出 PDF；数学公式和流程图可离线渲染。

**当前版本：** macOS / 浏览器 **1.7.6** · Android **1.0.10**

[**在线使用 mdread 网页版**](https://yuchengpersonal.github.io/mdread/) · [下载最新版](https://github.com/yuchengpersonal/mdread/releases/latest) · [更新记录](CHANGELOG.md) · [问题反馈](https://github.com/yuchengpersonal/mdread/issues)

![mdread 阅读界面与文档大纲](docs/screenshots/reading.png)

## 功能

- Markdown：GFM 表格、任务列表、脚注、提示框、代码高亮、KaTeX 公式、Mermaid 图表及 ELK 布局、文档大纲与查找。
- 阅读：浅色/深色模式各六套主题、字号和行高调整、页面适宽、缩放与阅读位置恢复。
- Mac / 浏览器编辑：空白文档、源码与预览切换、文件名与一级标题独立、原子写回已有文件，冲突时保留未保存草稿。
- macOS 原生：拖放、文件/文件夹选择、全屏紧凑统一顶栏，原生 PDFKit 预览与导出。
- Android：只读打开已有文件、通过系统文件选择器新建并保存 Markdown、阅读授权文件夹和打印 PDF。
- 本地离线：渲染依赖随包提供，无需登录，无遥测；本地服务默认仅监听回环地址。

## 直接在浏览器使用

打开 [mdread 网页版](https://yuchengpersonal.github.io/mdread/)，即可选择本地 Markdown 文件或整个文件夹、拖入文档或直接开始新建。与原版共享渲染引擎，支持表格、公式、图表、大纲、查找、源码编辑、适宽及浏览器 PDF 打印；打开对话框内还可以体验虚构示例。

纯前端模式只在当前标签页内处理文件内容与文件名，不上传、不向浏览器存储写入文档数据，也不自动加载外部图片；本地相对图片可通过选择包含图片的文件夹读取。**刷新或关闭前请先下载修改后的副本**。网页版不覆盖原文件，也不监控磁盘变更。网站静态资源由 GitHub Pages 提供，无需登录、Python 或后端 API。

支持时优先使用系统只读文件／文件夹选择器，始终保留兼容选择器；浏览器的“上传”字样仅是本地读取授权提示，不会保存文件访问句柄。

运行 `python3 scripts/build-pages.py` 可重新生成静态站点，`python3 scripts/build-pages.py --check` 校验生成内容。GitHub Pages 使用 `main` 分支的 `/docs`。本地端到端测试：`python3 tests/pages_e2e.py --engine chromium`（安装 WebKit 后也可指定 `--engine webkit`）。

## 下载

| 平台 | 安装包 | 要求 |
| --- | --- | --- |
| macOS | `mdread-apple-silicon-1.7.6.zip` | Apple Silicon Mac，macOS 11 或更新版本 |
| Android | `mdread-android-1.0.10.apk` | Android 8.0 或更新版本 |
| 浏览器 | [直接打开网页](https://yuchengpersonal.github.io/mdread/) | 现代浏览器；可选本地服务需 Python 3 |

从 [Releases](https://github.com/yuchengpersonal/mdread/releases/latest) 下载，先验证附带的 SHA-256。Mac 应用为 ad-hoc 签名，未经 Developer ID 公证，Gatekeeper 可能要求明确批准。Android 覆盖安装需要同一签名证书；自行签名的构建无法覆盖官方包，卸载前请备份数据。

Mac 解压后将 `mdread.app` 拖入「应用程序」即可；Android 打开 APK 并按系统提示安装，不需要额外运行服务。

## 从源码运行

可选的本地服务版仅依赖 Python 标准库和随源码提供的网页资源：

```sh
python3 mdread.py examples
python3 mdread.py README.md --no-open
```

默认访问 `http://127.0.0.1:7321`。`--port` 指定端口，`--text` 将 `.txt`、`.rst`、`.org` 纳入阅读范围，`--no-open` 不自动启动浏览器。默认绑定回环地址；服务没有身份验证，请勿暴露至互联网或不可信网络。

使用 Apple Silicon Mac、Xcode Command Line Tools 和 Python 3 构建原生应用：

```sh
./build/build-app.sh
```

首次构建下载固定版本的独立 Python 运行时并校验 SHA-256，也可通过 `MDREAD_PYTHON_ARCHIVE` 指定已有归档。生成的 `mdread.app` 已内置 Python 和前端资源。Android 构建见 [Android 使用指南](android/README.md)。

## 常用快捷键（Mac）

| 按键 | 功能 |
| --- | --- |
| `⌘N` / `⌘O` / `⌘S` | 新建 / 打开 / 保存 |
| `⌘R` | 切换源码和阅读预览 |
| `⌘F` | 文档内查找 |
| `W` | 切换适宽 |
| `B` / `O` | 文件侧栏 / 文档大纲 |
| `⌃⌘F` | 切换全屏 |
| `?` | 快捷键帮助 |

## 测试

```sh
node --test tests/frontend_test.cjs
python3 -m unittest discover -s tests -p '*_test.py' -v
```

浏览器布局、焦点测试需要 Playwright（`python3 -m pip install playwright`、`python3 -m playwright install chromium webkit`）；实际运行 `python3 tests/table_layout_check.py` 并传入输出目录，以及 `python3 tests/focus_interaction_check.py`。原生窗口测试需要 macOS 图形会话，源码在 `tests/`。Android 测试与人工验收见 Android 指南。反馈前请参考 [贡献指南](CONTRIBUTING.md) 和 [安全策略](SECURITY.md)。

## 隐私与许可证

文档保留在本机。回环服务仅访问指定根目录内的允许文件，拒绝路径越界并通过同源校验保护写回；浏览器及 Android 文件选择器根据各自权限控制访问。点击外部链接会访问相应网站，但本地 Markdown 渲染不依赖网络。

项目采用 [MIT 许可证](LICENSE)，第三方组件及 Python 运行时声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。公开示例均为虚构数据，请勿在 Issue 或 PR 中附带私人文档、凭据、个人信息或公司资料。
