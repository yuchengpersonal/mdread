package app.mdread.reader;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.OperationCanceledException;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.Toast;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import static app.mdread.reader.Workspace.object;

public final class ReaderActivity extends Activity {
    private static final String ORIGIN = "https://mdread.invalid";
    private static final int OPEN_FILE = 10;
    private static final int OPEN_FOLDER = 11;
    private static final int CREATE_FILE = 12;
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private static final String STATE_URI = "active_document_uri";
    private static final String STATE_FOLDER = "active_document_folder";

    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private volatile Workspace workspace;
    private SharedPreferences preferences;
    private String versionLabel;
    private FrameLayout root;
    private WebView web;
    private boolean clearHistory;
    private boolean printPanelOpen;
    private byte[] pendingCreation;
    private boolean writingCreation;
    private int selectionVersion;
    private CancellationSignal selection;
    private CancellationSignal folderRefresh;
    private Runnable showLoading;
    private AlertDialog loadingDialog;

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        preferences = getSharedPreferences("last_selection", MODE_PRIVATE);
        try {
            versionLabel = "Android " + getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException missing) {
            versionLabel = "Android";
        }
        root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        useSystemInsets();

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        if (Build.VERSION.SDK_INT >= 33) settings.setAlgorithmicDarkeningAllowed(false);

        web.addJavascriptInterface(new Controls(), "MdreadAndroid");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return serve(request);
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!request.isForMainFrame()) return true;
                if (local(uri)) return !"/".equals(uri.getPath());
                if (request.hasGesture()) openExternal(uri);
                return true;
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (clearHistory) {
                    clearHistory = false;
                    view.clearHistory();
                }
            }
        });
        if (savedInstanceState == null) {
            if (handleIntent(getIntent())) return;
        } else {
            String uri = savedInstanceState.getString(STATE_URI);
            if (uri != null && !uri.equals(preferences.getString("uri", ""))) {
                select(Uri.parse(uri), savedInstanceState.getBoolean(STATE_FOLDER), false, false);
                return;
            }
        }
        restoreSelection();
    }

    private void restoreSelection() {
        String uri = preferences.getString("uri", "");
        if (uri.isEmpty()) loadPage(false);
        else select(Uri.parse(uri), preferences.getBoolean("folder", false), false, true);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        Workspace active = workspace;
        if (active != null) {
            state.putString(STATE_URI, active.selection.toString());
            state.putBoolean(STATE_FOLDER, active.folder);
        }
    }

    private void useSystemInsets() {
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES;
        applyBars(night, night ? 0xff1e2024 : 0xfff8f9fa);
        if (Build.VERSION.SDK_INT < 30) return;
        getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsets.CONSUMED;
        });
        root.requestApplyInsets();
    }

    private void applyBars(boolean dark, int color) {
        root.setBackgroundColor(color);
        web.setBackgroundColor(color);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarContrastEnforced(true);
            WindowInsetsController controls = getWindow().getInsetsController();
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (controls != null) controls.setSystemBarsAppearance(dark ? 0 : mask, mask);
        } else {
            int flags = dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            getWindow().getDecorView().setSystemUiVisibility(flags);
            getWindow().setStatusBarColor(color);
            getWindow().setNavigationBarColor(color);
        }
    }

    private void loadPage(boolean browse) {
        clearHistory = true;
        web.loadUrl(ORIGIN + "/?workspace=" + selectionVersion + (browse ? "&browse=1" : ""));
    }

    private static boolean local(Uri uri) {
        return "https".equals(uri.getScheme()) && "mdread.invalid".equals(uri.getHost()) &&
            uri.getUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    private WebResourceResponse serve(WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!local(uri)) return Responses.error(403, "仅载入本地阅读内容");
        if (!"GET".equals(request.getMethod())) return Responses.error(405, "文档以只读方式打开");
        String route = uri.getPath();
        try {
            if (route == null) return Responses.error(404, "页面不存在");
            if (!route.startsWith("/api/")) return Responses.asset(getAssets(), route);
            if (request.isForMainFrame()) return Responses.error(403, "此内容只在阅读器内使用");
            Workspace current = workspace;
            String path = uri.getQueryParameter("path");
            if (path == null) path = "";

            switch (route) {
                case "/api/config":
                    return Responses.json(current == null ?
                        object("app", "mdread", "version", versionLabel, "root", "", "empty", true, "singleFile", "", "canCreate", false) :
                        current.config(versionLabel));
                case "/api/dir":
                    return Responses.json(current == null ?
                        object("path", "", "entries", new JSONArray()) : current.dir(path));
                case "/api/index":
                    return Responses.json(current == null ?
                        object("ready", true, "files", new JSONArray(), "count", 0) : current.index());
                case "/api/doc":
                    if (current == null) throw new FileNotFoundException();
                    return Responses.json(current.doc(getContentResolver(), path));
                case "/api/watch":
                    return Responses.json(current == null ? object("exists", false) : current.watch(getContentResolver(), path));
                case "/api/link-targets":
                    return Responses.json(current == null ? object() : current.linkTargets(uri.getQueryParameters("path")));
                case "/api/asset":
                    Workspace.Entry image = current == null ? null : current.image(path);
                    if (image == null) throw new FileNotFoundException();
                    InputStream content = getContentResolver().openInputStream(image.uri);
                    if (content == null) throw new FileNotFoundException();
                    return Responses.image(Workspace.imageType(path), content);
                default:
                    return Responses.error(404, "页面不存在");
            }
        } catch (Workspace.TooLarge error) {
            return Responses.error(413, error.getMessage());
        } catch (FileNotFoundException | SecurityException error) {
            return Responses.error(404, "找不到文件或文件权限已失效");
        } catch (Exception error) {
            return Responses.error(500, "读取失败，请重新打开文件");
        }
    }

    private void showPicker() {
        if (isFinishing() || isDestroyed() || pendingCreation != null || writingCreation) return;
        new AlertDialog.Builder(this).setTitle("打开文档")
            .setItems(new String[] {"打开文件", "打开文件夹"}, (dialog, position) -> launchPicker(position == 1))
            .setNegativeButton("取消", null)
            .show();
    }

    private void launchPicker(boolean folder) {
        Intent intent = new Intent(folder ? Intent.ACTION_OPEN_DOCUMENT_TREE : Intent.ACTION_OPEN_DOCUMENT);
        intent.addFlags(READ | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        if (!folder) {
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            // Markdown providers also commonly advertise application/octet-stream.
            intent.setType("*/*");
        }
        try { startActivityForResult(intent, folder ? OPEN_FOLDER : OPEN_FILE); }
        catch (ActivityNotFoundException error) { notifyUser("系统文件选择器不可用"); }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == CREATE_FILE) {
            finishCreating(result, data);
            return;
        }
        if (result != RESULT_OK || data == null || (request != OPEN_FILE && request != OPEN_FOLDER)) return;
        select(data.getData(), request == OPEN_FOLDER, true, false);
    }

    private void beginCreating(String name, byte[] data) {
        if (isFinishing() || isDestroyed()) return;
        if (pendingCreation != null || writingCreation || selection != null) {
            creationResult(object("error", "正在处理文件，请稍后重试"), null);
            return;
        }
        pendingCreation = data;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("text/markdown");
        intent.putExtra(Intent.EXTRA_TITLE, name);
        intent.addFlags(READ | Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try { startActivityForResult(intent, CREATE_FILE); }
        catch (ActivityNotFoundException | SecurityException error) {
            pendingCreation = null;
            creationResult(object("error", "系统保存面板不可用"), null);
        }
    }

    private void finishCreating(int result, Intent data) {
        byte[] text = pendingCreation;
        pendingCreation = null;
        // After process recreation the WebView draft survives. Do not write
        // anything without the in-memory bytes associated with this picker.
        if (text == null) {
            if (result == RESULT_OK) notifyUser("请重新打开草稿并保存");
            return;
        }
        Uri uri = data == null ? null : data.getData();
        if (result != RESULT_OK || uri == null) {
            creationResult(object("canceled", true), null);
            return;
        }
        if (!"content".equals(uri.getScheme())) {
            creationResult(object("error", "不支持此保存位置"), null);
            return;
        }
        writingCreation = true;
        files.execute(() -> {
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException("无法写入所选文件");
                out.write(text);
            } catch (IOException | RuntimeException error) {
                runOnUiThread(() -> {
                    writingCreation = false;
                    creationResult(object("error", "写入失败，草稿已保留，请重试"), null);
                });
                return;
            }
            runOnUiThread(() -> {
                writingCreation = false;
                creationResult(object("saved", true), uri);
            });
        });
    }

    private void creationResult(org.json.JSONObject result, Uri saved) {
        if (isFinishing() || isDestroyed() || web == null) return;
        web.evaluateJavascript("window.mdreadNewFileResult && window.mdreadNewFileResult(" + result + ")", ignored -> {
            if (saved != null && !isFinishing() && !isDestroyed()) {
                notifyUser("已保存 Markdown");
                // New files, like any opened file, return to the existing read-only reader.
                select(saved, false, true, false);
            }
        });
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private boolean handleIntent(Intent intent) {
        if (!Intent.ACTION_VIEW.equals(intent.getAction())) return false;
        if (pendingCreation != null || writingCreation) { notifyUser("请先完成当前保存"); return true; }
        Uri uri = intent.getData();
        if (uri == null || !"content".equals(uri.getScheme())) return false;
        select(uri, false, (intent.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0, false);
        return true;
    }

    private void select(Uri uri, boolean folder, boolean persist, boolean restoring) {
        cancelSelection();
        cancelFolderRefresh();
        ++selectionVersion;
        CancellationSignal signal = new CancellationSignal();
        selection = signal;
        showLoading = () -> showLoadingDialog(folder);
        root.postDelayed(showLoading, 250);
        files.execute(() -> {
            try {
                Workspace opened = Workspace.open(getContentResolver(), uri, folder, signal);
                runOnUiThread(() -> {
                    if (!finishSelection(signal)) return;
                    workspace = opened;
                    if (persist) remember(opened);
                    loadPage(folder);
                });
            } catch (OperationCanceledException ignored) {
            } catch (IOException | RuntimeException error) {
                runOnUiThread(() -> {
                    if (!finishSelection(signal)) return;
                    if (restoring) preferences.edit().clear().apply();
                    if (workspace == null) restoreSelection();
                    if (error instanceof IOException) notifyUser(error.getMessage());
                    else if (error instanceof SecurityException) notifyUser("文件权限已失效，请重新选择");
                    else notifyUser("无法读取所选来源，请重新选择");
                });
            }
        });
    }

    private void showLoadingDialog(boolean folder) {
        if (isFinishing() || isDestroyed()) return;
        FrameLayout body = new FrameLayout(this);
        int size = Math.round(40 * getResources().getDisplayMetrics().density);
        FrameLayout.LayoutParams indicator = new FrameLayout.LayoutParams(size, size, android.view.Gravity.CENTER);
        indicator.setMargins(0, size / 3, 0, size / 3);
        body.addView(new ProgressBar(this), indicator);
        loadingDialog = new AlertDialog.Builder(this)
            .setTitle(folder ? "正在读取文件夹…" : "正在打开文档…")
            .setView(body)
            .setNegativeButton("取消", (dialog, which) -> cancelOpening())
            .setOnCancelListener(dialog -> cancelOpening())
            .show();
    }

    private boolean finishSelection(CancellationSignal signal) {
        if (selection != signal || isDestroyed()) return false;
        selection = null;
        root.removeCallbacks(showLoading);
        showLoading = null;
        if (loadingDialog != null) loadingDialog.dismiss();
        loadingDialog = null;
        return true;
    }

    private void cancelSelection() {
        CancellationSignal pending = selection;
        if (pending == null) return;
        finishSelection(pending);
        pending.cancel();
    }

    private void cancelOpening() {
        cancelSelection();
        if (workspace == null && !isFinishing()) loadPage(false);
    }

    private void remember(Workspace opened) {
        String before = preferences.getString("uri", "");
        try {
            getContentResolver().takePersistableUriPermission(opened.selection, READ);
        } catch (SecurityException error) {
            notifyUser("此来源只授权本次阅读");
            return;
        }
        String next = opened.selection.toString();
        preferences.edit().putString("uri", next).putBoolean("folder", opened.folder).apply();
        if (!before.isEmpty() && !before.equals(next)) {
            try { getContentResolver().releasePersistableUriPermission(Uri.parse(before), READ); }
            catch (SecurityException ignored) { }
        }
    }

    @Override protected void onResume() {
        super.onResume();
        printPanelOpen = false;
        Workspace active = workspace;
        if (active == null || !active.folder || selection != null) return;
        cancelFolderRefresh();
        CancellationSignal signal = new CancellationSignal();
        folderRefresh = signal;
        files.execute(() -> {
            try {
                Workspace updated = Workspace.open(getContentResolver(), active.selection, true, signal);
                runOnUiThread(() -> {
                    if (!isDestroyed() && folderRefresh == signal && workspace == active) workspace = updated;
                });
            } catch (IOException | RuntimeException ignored) { }
        });
    }

    @Override protected void onPause() {
        cancelFolderRefresh();
        super.onPause();
    }

    private void cancelFolderRefresh() {
        if (folderRefresh == null) return;
        folderRefresh.cancel();
        folderRefresh = null;
    }

    @Override public void onBackPressed() {
        if (writingCreation || pendingCreation != null) { notifyUser("请先完成当前保存"); return; }
        if (selection != null) {
            cancelOpening();
            return;
        }
        web.evaluateJavascript("Boolean(window.mdreadAndroidBack && window.mdreadAndroidBack())", handled -> {
            if (isFinishing() || isDestroyed() || "true".equals(handled)) return;
            if (web.canGoBack()) web.goBack();
            else ReaderActivity.super.onBackPressed();
        });
    }

    private void openExternal(Uri uri) {
        String scheme = uri.getScheme();
        if (!("https".equals(scheme) || "http".equals(scheme) || "mailto".equals(scheme) || "tel".equals(scheme))) return;
        if (local(uri) || "mdread.invalid".equalsIgnoreCase(uri.getHost())) return;
        Intent intent = new Intent("tel".equals(scheme) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, uri);
        try { startActivity(intent); }
        catch (ActivityNotFoundException error) { notifyUser("没有可打开此链接的应用"); }
    }

    private void notifyUser(String text) {
        Toast.makeText(this, text == null ? "无法打开文档" : text, Toast.LENGTH_SHORT).show();
    }

    @Override protected void onDestroy() {
        cancelSelection();
        cancelFolderRefresh();
        files.shutdownNow();
        if (web != null) {
            web.removeJavascriptInterface("MdreadAndroid");
            root.removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }

    private final class Controls {
        @JavascriptInterface public void pick() { runOnUiThread(ReaderActivity.this::showPicker); }

        @JavascriptInterface public void createDocument(String name, String value) {
            if (name == null || !name.endsWith(".md") || name.length() > 124 ||
                name.startsWith(".") || name.indexOf('/') >= 0 || name.indexOf('\\') >= 0 ||
                value == null || value.length() > Workspace.MAX_DOCUMENT_BYTES) {
                runOnUiThread(() -> creationResult(object("error", "文件名称或大小不符合要求"), null));
                return;
            }
            byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
            if (bytes.length > Workspace.MAX_DOCUMENT_BYTES) {
                runOnUiThread(() -> creationResult(object("error", "文件超过 16 MB"), null));
                return;
            }
            runOnUiThread(() -> beginCreating(name, bytes));
        }

        @JavascriptInterface public void openLink(String value) {
            if (value != null && value.length() < 8192) runOnUiThread(() -> openExternal(Uri.parse(value)));
        }

        @JavascriptInterface public void bars(boolean dark, String hex) {
            if (hex == null || !hex.matches("#[0-9a-fA-F]{6}")) return;
            runOnUiThread(() -> applyBars(dark, Color.parseColor(hex)));
        }

        @JavascriptInterface public void printStillLoading() {
            runOnUiThread(() -> {
                if (!isFinishing() && !isDestroyed()) notifyUser("文档内容仍在加载，请稍后重试导出");
            });
        }

        @JavascriptInterface public void print(String title) {
            runOnUiThread(() -> {
                if (workspace == null || selection != null || isFinishing() || isDestroyed() || printPanelOpen) return;
                String name = title == null || title.isEmpty() ? "mdread" : title.substring(0, Math.min(120, title.length()));
                PrintManager printer = (PrintManager) getSystemService(PRINT_SERVICE);
                if (printer == null) notifyUser("系统打印服务不可用");
                else {
                    try {
                        printPanelOpen = true;
                        printer.print(name, web.createPrintDocumentAdapter(name),
                            new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
                    } catch (IllegalStateException error) {
                        printPanelOpen = false;
                        notifyUser("暂时无法打开系统打印面板，请重试");
                    }
                }
            });
        }
    }
}
