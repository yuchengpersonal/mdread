# mdread

[English](README.md) · [简体中文](README.zh-CN.md)

A local-first Markdown reader and editor for macOS, your browser, and Android. Read comfortably, write directly into a local file, and export documents to PDF. Math and diagrams render offline.

**Current versions:** macOS / browser **1.7.6** · Android **1.0.10**

[**Open mdread Web**](https://yuchengpersonal.github.io/mdread/) · [Download the latest release](https://github.com/yuchengpersonal/mdread/releases/latest) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/yuchengpersonal/mdread/issues)

![mdread reading and outline view](docs/screenshots/reading.png)

## Features

- Markdown rendering: GFM tables, task lists, footnotes, callouts, syntax highlighting, KaTeX formulas, Mermaid diagrams and ELK layout; outline and search.
- Reading: light/dark appearance, six themes per appearance, adjustable typography, fit-width, zoom, and reading-position restoration.
- Writing on Mac/browser: start with a blank document, toggle source and preview, rename the file independently of the first heading, save existing files atomically, and preserve unsaved drafts on conflicts.
- Native macOS: drag-and-drop, file/folder selection, consistent compact toolbar in fullscreen, and PDFKit preview/export.
- Android: view existing files read-only, create and save a new Markdown document using the Android system picker, browse authorized folders, and print to PDF.
- Local and offline: bundled rendering dependencies, no sign-in or telemetry. The local server binds to loopback by default.

## Use in your browser

[Launch mdread Web](https://yuchengpersonal.github.io/mdread/) directly on GitHub Pages. Open local Markdown files or an entire folder, drag files into the reader, or start writing a blank document. The same rendering engine supports tables, math, diagrams, outlines, search, source editing, fit-width and print-to-PDF. Use the open dialog to try a bundled synthetic example.

The hosted edition is fully client-side: document data and filenames are kept in the current tab, not uploaded or persisted in browser storage. External image URLs are not loaded automatically. Select a local folder containing the referenced images instead. Changes are held in the tab; **download a copy before refreshing or closing**. The hosted edition does not overwrite the original file or monitor disk changes. It loads its own static assets from GitHub Pages; no account, Python server or API is needed.

On supported browsers the web edition uses the system read-only file/folder picker. The compatible picker is always available; its browser-controlled “Upload” wording only grants local read access. No handles are persisted.

To reproduce the static site, run `python3 scripts/build-pages.py` and `python3 scripts/build-pages.py --check`. The generated `docs/` directory is the Pages publishing source (`main`, `/docs`). To exercise the actual static path locally, run `python3 tests/pages_e2e.py --engine chromium` (or `--engine webkit` with Playwright WebKit installed).

## Download

| Platform | Package | Requirements |
| --- | --- | --- |
| macOS | `mdread-apple-silicon-1.7.6.zip` | Apple Silicon Mac, macOS 11 or later |
| Android | `mdread-android-1.0.10.apk` | Android 8.0 or later |
| Browser | [Web app](https://yuchengpersonal.github.io/mdread/) | Modern browser; Python only for optional local server |

Download from [Releases](https://github.com/yuchengpersonal/mdread/releases/latest). Verify the files with the provided SHA-256 checksums before opening them. The Mac app uses an ad-hoc signature and is not Developer ID notarized; Apple Gatekeeper may require explicit approval. Android upgrades require the same signing certificate; builds you sign yourself cannot replace an official install without uninstalling it. Back up data before any uninstall.

On macOS, unzip the archive and drag `mdread.app` into Applications. On Android, open the APK and follow the system installation prompt. No other installation is needed for the macOS app.

## Run from source

The optional local-server edition uses only the Python standard library and bundled web assets:

```sh
python3 mdread.py examples
python3 mdread.py README.md --no-open
```

The default address is `http://127.0.0.1:7321`. `--port` selects a port, `--text` includes `.txt`, `.rst`, and `.org`, and `--no-open` prevents automatic browser launch. Keep the server on loopback unless you deliberately need access from other machines. The server has no authentication; do not expose it to the internet or untrusted networks.

Build the native app on Apple Silicon with the Xcode Command Line Tools and Python 3:

```sh
./build/build-app.sh
```

The script downloads a pinned, SHA-256-verified standalone Python runtime on the first build. `MDREAD_PYTHON_ARCHIVE` can point to an existing copy. It creates `mdread.app` with the runtime and resources bundled. For Android, see the [Android guide](android/README.md).

## Shortcuts (Mac)

| Shortcut | Action |
| --- | --- |
| `⌘N` / `⌘O` / `⌘S` | New / open / save |
| `⌘R` | Toggle source and reading preview |
| `⌘F` | Find in document |
| `W` | Toggle fit width |
| `B` / `O` | File sidebar / outline |
| `⌃⌘F` | Toggle fullscreen |
| `?` | Shortcut help |

## Tests

```sh
node --test tests/frontend_test.cjs
python3 -m unittest discover -s tests -p '*_test.py' -v
```

Browser layout/focus tests use Playwright (`python3 -m pip install playwright`, `python3 -m playwright install chromium webkit`); run `python3 tests/table_layout_check.py` with an output directory and `python3 tests/focus_interaction_check.py`. Native window checks require a macOS graphical session; their sources are in `tests/`. Android tests and manual checks are described in the Android guide. See [Contributing](CONTRIBUTING.md) and [Security](SECURITY.md) before reporting issues.

## Privacy and licensing

Documents stay on your device. The loopback server restricts allowed paths to the chosen root, rejects directory traversal, and protects writes with same-origin checks. A browser or Android system picker controls file access as appropriate. Treat links to external websites as external requests; local Markdown rendering does not require them.

mdread is [MIT licensed](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled dependencies, licenses and Python runtime redistribution. The repository uses synthetic examples; please do not attach private documents, credentials, personal data or company records to public reports.
