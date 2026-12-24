# Native Android acceptance checklist

Use an isolated official Android emulator or a dedicated test device. Use only synthetic Markdown documents and an image you can redistribute.

1. Install the previous release and open a synthetic local document. Upgrade with the same signing certificate; confirm previous permission, theme and reading position survive.
2. Attempt source edits, keyboard shortcuts and task checkbox changes in an existing file; verify its bytes are unchanged.
3. Create a blank document, type a heading and content, rename the file without changing the body, switch preview/source, cancel the system save picker, save again, and reopen the result. Verify the output bytes and a duplicate-name save.
4. Open a folder through Android's picker. Navigate relative links and images, restart and check authorized-document restoration.
5. Verify KaTeX, Mermaid expansion, search, theme, rotation, touch targets, tablet fit-width and narrow-screen wide-table horizontal scrolling.
6. Export a synthetic document with the native system print panel and inspect the PDF.

Run the packaged-asset regression in the Android README as well. Record system/API, architecture, app version, actual native checks, and limits. Do not commit emulator state, APKs, device identifiers, logs, keys, or private documents.
