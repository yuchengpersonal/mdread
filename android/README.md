# mdread Android

mdread Android 1.0.8 是 Android 8.0 及以上的本地 Markdown 阅读器。建议使用设备可安装的最新版 Android System WebView。

从 [Releases](https://github.com/yuchengpersonal/mdread/releases) 下载 `mdread-android-1.0.8.apk` 及对应的 SHA-256 校验文件。

1.0.8 稳定了顶部按钮按下时的触控范围，并增加了窄屏顶部按钮之间的间距。可覆盖安装在同签名的旧版上。

## 使用

在 Android 文件管理器中点 Markdown 文件，然后在「打开方式」中选 mdread。文件管理器把 Markdown 标为通用文件时也可以打开。系统按文件类型提供候选项，其他标为通用类型的文件也可能列出 mdread。mdread 使用系统授予的单文件权限读取，并检查实际文件名。

在应用内点「打开文件或文件夹」可选单个文件或整个文件夹。选择文件夹后，可在侧栏筛选文档，并打开同目录下的相对链接和图片。

文件以只读方式打开。正文支持大纲、查找、代码高亮、KaTeX 公式、表格和 Mermaid 图表。展开图表后可缩放和滚动，切换横竖屏时保留当前预览和缩放倍率。图片预览可用右上角按钮或系统返回键关闭。应用内包含渲染依赖，可离线阅读本地文件。标题栏的导出按钮调用 Android 的打印面板，可选择「另存为 PDF」。

「Aa」可调整字号、外观模式和浅色或深色主题。较宽窗口还可选择阅读宽度。外观与阅读位置记录在应用内。支持长期授权的文件来源可以在下次启动时恢复。

## 验证

1.0.8 使用 APK 内置资源，在移动 Chromium 上验证了四种视口下的按钮边缘、相邻按钮间距和按压时的命中范围。

1.0.7 在 Android 15 模拟器从 1.0.6 覆盖安装验证。先用键盘打开大纲，再切到触屏打开，关闭按钮的焦点框仅在键盘操作时显示。

在 Android 15 模拟器验证了从 1.0.5 覆盖安装、打开通用类型的 Markdown 文件、取消慢文件打开、文件夹授权及恢复、跨目录链接、文档查找、图片预览和旋转后的流程图预览。实际保存并检查了两页 PDF，覆盖宽表末列、本地图片和 Mermaid 流程图。

[当前图标（SVG）](../view/icon.svg)

## 构建

在 macOS 上运行 `./android/build.sh`。依赖 JDK 17 或更新版本、Python 3、Android SDK Platform 35 和 Build Tools 35.0.1。脚本默认使用 `android/.toolchain`，也可通过 `MDREAD_ANDROID_SDK` 指定现有 SDK 根目录。可用 `MDREAD_ANDROID_JAVA_HOME` 指定 JDK。

构建时把项目的 `view/` 复制到 Android 资产目录，再加入 Android 的样式和系统桥接。APK 输出在 `android/dist/`。首次构建在 `android/.signing/` 创建签名密钥，后续更新使用同一密钥。签名材料和本地构建产物由 Android 目录的忽略规则管理。
