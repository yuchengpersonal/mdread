# mdread for Android / 安卓版

[Project README](../README.md) · [中文主页](../README.zh-CN.md)

Android **1.0.10** requires Android 8.0+ (API 26). Download the APK and checksums from [Releases](https://github.com/yuchengpersonal/mdread/releases/latest). New documents can be created and saved through Android's native document picker, while existing documents remain read-only. The app renders formulas, diagrams and Markdown locally, supports authorized folders and printing to PDF.

支持 Android 8.0 及以上；通过系统文件选择器读取单个文档或授权目录。已有文档只读，新建文档可预览、改名和保存；取消保存保留草稿。公式、图表、大纲、查找、主题及 PDF 打印均可离线使用。1.0.10 修复平板适宽正文和表格换行，窄屏保留宽表横向滚动。

## Build / 构建

Run on macOS with JDK 17+, Python 3, Android SDK Platform 35 and Build Tools 35.0.1:

```sh
MDREAD_ANDROID_SDK=/path/to/android-sdk ./android/build.sh
```

`MDREAD_ANDROID_JAVA_HOME` may point to a JDK. The default SDK directory is `android/.toolchain`; output is `android/dist/`. An independent local signing key is generated under ignored `android/.signing/`. To reuse an existing key without copying it into the checkout, set `MDREAD_ANDROID_SIGNING_DIR` to its directory containing `mdread.p12` and `password`. Never commit either file. APK upgrades must use the same certificate; don't uninstall without preserving your data.

构建脚本自动打包共享离线资源。可通过上述环境变量指定 Android SDK、JDK 和既有签名目录；签名文件、口令及 APK 均不提交 Git。不同签名无法覆盖安装。

## Verify / 验收

```sh
python3 android/tests/apk_regression.py --apk android/dist/mdread-android-1.0.10.apk
```

Requires Playwright with Chromium. [Native acceptance checklist](tests/NATIVE_QA.md) covers upgrading, authorized document restoration, read-only integrity, draft/save cancellation, folder navigation, touch, tablet fit-width and native PDF export. Native emulator validation is not physical-device certification.
