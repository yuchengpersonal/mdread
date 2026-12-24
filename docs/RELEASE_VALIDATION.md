# Release validation / 发行验收

## mdread 1.7.6 · Android 1.0.10

- 34 frontend Node tests and 41 Python tests passed against the public source snapshot.
- Chromium and WebKit each passed eight document/table layout cases, fit-width shortcut, resize, outline, preference persistence and fixed-width restoration. Native toolbar geometry, focus and fullscreen navigation/reload checks passed.
- Native AppKit + WKWebView: seven steps (initial window, enter fullscreen, reload, new navigation, exit, re-enter, exit) passed; the toolbar remained 29pt throughout.
- Six checks passed against the rebuilt Android release APK. Official Android 15 ARM64 isolated emulator: same-signature in-place installation and app launch succeeded, version 1.0.10 / 11 verified. No physical-device test is claimed.
- The Apple Silicon archive was extracted and matched the built app. Code signing verified. Android APK v2/v3 signatures and alignment verified; certificate SHA-256 matches the previous public APK. Third-party license texts are included in both packages. The release includes `SHA256SUMS.txt` for the downloadable assets.

All examples and screenshots use synthetic documents. Raw QA logs, test devices, signing material and local paths are excluded from the repository.
