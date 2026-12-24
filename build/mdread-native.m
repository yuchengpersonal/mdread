#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <PDFKit/PDFKit.h>

@interface MdreadPDFOverlayView : NSView
@property(nonatomic, weak) NSView *panel;
@end

@implementation MdreadPDFOverlayView
- (void)layout {
    [super layout];
    CGFloat width = MIN(980, floor(self.bounds.size.width * 0.88));
    CGFloat height = MIN(920, floor(self.bounds.size.height * 0.88));
    self.panel.frame = NSMakeRect((self.bounds.size.width - width) / 2,
                                  (self.bounds.size.height - height) / 2,
                                  width, height);
}
@end

@interface MdreadApp : NSObject <NSApplicationDelegate, NSWindowDelegate, NSOpenSavePanelDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, strong) NSView *rootView;
@property(nonatomic, strong) NSTask *server;
@property(nonatomic, strong) NSPipe *serverPipe;
@property(nonatomic, strong) NSURL *pendingTarget;
@property(nonatomic, copy) NSString *pendingInitialDocument;
@property(nonatomic, copy) NSArray<NSNumber *> *pendingInitialSelection;
@property(nonatomic, strong) NSURL *serverURL;
@property(nonatomic) NSUInteger generation;
@property(nonatomic, strong) WKWebView *exportWebView;
@property(nonatomic, strong) NSMutableArray<NSData *> *exportChunks;
@property(nonatomic) NSInteger exportHeight;
@property(nonatomic) NSInteger exportOffset;
@property(nonatomic, strong) NSArray<NSNumber *> *exportPageEnds;
@property(nonatomic) NSInteger exportExpectedTextLength;
@property(nonatomic, copy) NSString *exportName;
@property(nonatomic, strong) NSURL *previewPDFURL;
@property(nonatomic, strong) PDFDocument *previewDocument;
@property(nonatomic, strong) NSView *pdfOverlay;
@property(nonatomic, strong) PDFView *previewPDFView;
@property(nonatomic, strong) NSProgressIndicator *pdfSpinner;
@property(nonatomic, strong) NSTextField *pdfStatus;
@property(nonatomic, strong) NSButton *pdfSaveButton;
@property(nonatomic, strong) id escapeMonitor;
@property(nonatomic, strong) id magnifyMonitor;
@property(nonatomic) NSUInteger exportGeneration;
@property(nonatomic) BOOL hasUnsavedChanges;
@property(nonatomic) BOOL closeAwaiting;
@property(nonatomic) BOOL closeIsQuit;
@property(nonatomic) BOOL allowClose;
@property(nonatomic, strong) NSURL *pendingSwitchURL;
@property(nonatomic) BOOL switchAwaiting;
@end

@implementation MdreadApp

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    [self installApplicationIcon];
    [self installMenu];
    [self makeWindow];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.12 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        if (!self.server) [self startServerForTarget:self.pendingTarget];
    });
}

- (void)installApplicationIcon {
    NSURL *iconURL = [NSBundle.mainBundle URLForResource:@"mdread" withExtension:@"icns"];
    NSImage *icon = iconURL ? [[NSImage alloc] initWithContentsOfURL:iconURL] : nil;
    if (icon) NSApp.applicationIconImage = icon;
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return YES; }

- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)sender {
    if (self.allowClose) return NSTerminateNow;
    [self requestSafeClose:YES];
    // Cancel this attempt and start a fresh termination after the asynchronous
    // WebKit save check; keeping AppKit's termination pending can block its UI.
    return NSTerminateCancel;
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
    if (self.allowClose) return YES;
    [self requestSafeClose:NO];
    return NO;
}

- (void)requestSafeClose:(BOOL)quit {
    if (self.closeAwaiting) { if (quit) self.closeIsQuit = YES; return; }
    self.closeAwaiting = YES;
    self.closeIsQuit = quit;
    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:@"window.mdreadPrepareClose ? (window.mdreadPrepareClose(), true) : false"
                       completionHandler:^(id result, NSError *error) {
        MdreadApp *owner = weakSelf;
        if (!owner || !owner.closeAwaiting) return;
        if (error || ![result respondsToSelector:@selector(boolValue)] || ![result boolValue]) {
            owner.closeAwaiting = NO;
            [owner finishCloseCheck:!owner.hasUnsavedChanges reason:@"无法确认最后一次更改是否已保存。"];
        }
    }];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 12 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        MdreadApp *owner = weakSelf;
        if (!owner || !owner.closeAwaiting) return;
        owner.closeAwaiting = NO;
        [owner finishCloseCheck:NO reason:@"保存等待超时。可以重试保存，或取消关闭后检查文档。"];
    });
}

- (void)finishCloseCheck:(BOOL)safe reason:(NSString *)reason {
    if (safe) {
        self.hasUnsavedChanges = NO;
        self.allowClose = YES;
        if (self.closeIsQuit) [NSApp terminate:nil];
        else [self.window performClose:nil];
        return;
    }
    NSAlert *alert = [NSAlert new];
    alert.messageText = @"更改尚未保存";
    alert.informativeText = reason.length ? reason : @"自动保存没有完成。";
    [alert addButtonWithTitle:@"重试保存"];
    [alert addButtonWithTitle:@"放弃更改并退出"];
    [alert addButtonWithTitle:@"取消"];
    __weak typeof(self) weakSelf = self;
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
        MdreadApp *owner = weakSelf;
        if (!owner) return;
        if (response == NSAlertFirstButtonReturn) {
            [owner requestSafeClose:owner.closeIsQuit];
        } else if (response == NSAlertSecondButtonReturn) {
            owner.allowClose = YES;
            if (owner.closeIsQuit) [NSApp terminate:nil];
            else [owner.window performClose:nil];
        } else {
            owner.closeIsQuit = NO;
        }
    }];
}

- (void)applicationWillTerminate:(NSNotification *)notification {
    [self stopServer];
    [[NSNotificationCenter defaultCenter] removeObserver:self];
    if (self.escapeMonitor) [NSEvent removeMonitor:self.escapeMonitor];
    if (self.magnifyMonitor) [NSEvent removeMonitor:self.magnifyMonitor];
    if (self.previewPDFURL) [[NSFileManager defaultManager] removeItemAtURL:self.previewPDFURL error:nil];
    [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"mdreadOpen"];
    [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"mdreadExport"];
    [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"mdreadDirty"];
    [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"mdreadClose"];
    [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"mdreadSwitch"];
    [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"mdreadTitle"];
    [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"mdreadTheme"];
    [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"mdreadSaveNew"];
}

- (void)application:(NSApplication *)sender openURLs:(NSArray<NSURL *> *)urls {
    if (urls.count) {
        self.pendingInitialDocument = nil;
        [self openTarget:urls.firstObject];
    }
}

- (BOOL)application:(NSApplication *)sender openFile:(NSString *)filename {
    self.pendingInitialDocument = nil;
    [self openTarget:[NSURL fileURLWithPath:filename]];
    return YES;
}

- (void)makeWindow {
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    BOOL isolatedTest = [NSProcessInfo.processInfo.environment[@"MDREAD_ISOLATED_TEST"] isEqualToString:@"1"];
    if (isolatedTest) config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
    [config.userContentController addScriptMessageHandler:self name:@"mdreadOpen"];
    [config.userContentController addScriptMessageHandler:self name:@"mdreadExport"];
    [config.userContentController addScriptMessageHandler:self name:@"mdreadDirty"];
    [config.userContentController addScriptMessageHandler:self name:@"mdreadClose"];
    [config.userContentController addScriptMessageHandler:self name:@"mdreadSwitch"];
    [config.userContentController addScriptMessageHandler:self name:@"mdreadTitle"];
    [config.userContentController addScriptMessageHandler:self name:@"mdreadTheme"];
    [config.userContentController addScriptMessageHandler:self name:@"mdreadSaveNew"];
    self.webView = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:config];
    self.webView.UIDelegate = self;
    self.webView.navigationDelegate = self;
    self.webView.allowsMagnification = NO;
    NSMagnificationGestureRecognizer *pinch = [[NSMagnificationGestureRecognizer alloc] initWithTarget:self action:@selector(handleMagnify:)];
    [self.webView addGestureRecognizer:pinch];
    [self.webView setValue:@NO forKey:@"drawsBackground"];
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 1320, 860)
                                              styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                                                        NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable |
                                                        NSWindowStyleMaskFullSizeContentView
                                                backing:NSBackingStoreBuffered defer:NO];
    self.window.minSize = NSMakeSize(760, 500);
    self.window.title = @"mdread";
    self.window.titleVisibility = NSWindowTitleHidden;
    // AppKit owns the standard buttons and their title-bar hit and tracking regions.
    self.window.titlebarAppearsTransparent = YES;
    if (@available(macOS 11.0, *)) {
        self.window.titlebarSeparatorStyle = NSTitlebarSeparatorStyleNone;
    }
    self.window.tabbingMode = NSWindowTabbingModeDisallowed;
    self.window.backgroundColor = NSColor.windowBackgroundColor;
    BOOL restoredFrame = !isolatedTest && [self.window setFrameUsingName:@"mdread.main"];
    NSRect frame = self.window.frame;
    if (!restoredFrame || frame.size.width < 760 || frame.size.height < 500 ||
        !NSIntersectsRect(frame, self.window.screen.visibleFrame)) {
        [self.window setContentSize:NSMakeSize(1320, 860)];
        [self.window center];
    }
    if (!isolatedTest) [self.window setFrameAutosaveName:@"mdread.main"];
    self.window.delegate = self;
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(windowDidEnterFullScreen:)
                                                 name:NSWindowDidEnterFullScreenNotification
                                               object:self.window];
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(windowDidExitFullScreen:)
                                                 name:NSWindowDidExitFullScreenNotification
                                               object:self.window];
    self.rootView = [[NSView alloc] initWithFrame:self.window.contentView.bounds];
    self.window.contentView = self.rootView;
    self.webView.translatesAutoresizingMaskIntoConstraints = NO;
    [self.rootView addSubview:self.webView];
    [NSLayoutConstraint activateConstraints:@[
        [self.webView.leadingAnchor constraintEqualToAnchor:self.rootView.leadingAnchor],
        [self.webView.trailingAnchor constraintEqualToAnchor:self.rootView.trailingAnchor],
        [self.webView.topAnchor constraintEqualToAnchor:self.rootView.topAnchor],
        [self.webView.bottomAnchor constraintEqualToAnchor:self.rootView.bottomAnchor]
    ]];
    __weak typeof(self) weakSelf = self;
    self.magnifyMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskMagnify handler:^NSEvent *(NSEvent *event) {
        MdreadApp *owner = weakSelf;
        if (!owner || event.window != owner.window || owner.pdfOverlay) return event;
        NSPoint point = [owner.webView convertPoint:event.locationInWindow fromView:nil];
        if (!NSPointInRect(point, owner.webView.bounds)) return event;
        [owner applyMagnification:1.0 + event.magnification atPoint:point];
        return nil;
    }];
    [self synchronizeFullscreenState];
    [self showWaitingPage];
}

- (void)showWaitingPage {
    NSString *page =
        @"<!doctype html><html lang='zh'><meta charset='utf-8'><style>"
         @"html,body{margin:0;height:100%;font:13px -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;"
         @"color:#687180;background:#f7f8fa}body{display:grid;place-items:center}"
         @".wrap{display:flex;flex-direction:column;align-items:center;gap:14px}"
         @".mark{width:56px;height:56px;border-radius:14px;background:linear-gradient(160deg,#223552,#101a2b);"
         @"display:grid;place-items:center;box-shadow:0 10px 26px rgba(15,24,40,.18)}"
         @".mark svg{width:28px;height:28px;stroke:#f5efe2;fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}"
         @".label{font-size:13px;font-weight:600;color:#3d4654;letter-spacing:-.01em}"
         @".hint{font-size:11px;color:#98a1ad}"
         @"@media(prefers-color-scheme:dark){html,body{color:#9aa4b2;background:#11151a}"
         @".label{color:#d9dee6}.hint{color:#707b89}.mark{background:linear-gradient(160deg,#233650,#101a2b)}}"
         @"</style><body><div class='wrap'><div class='mark'>"
         @"<svg viewBox='0 0 24 24'><path d='M6.5 3.5h7.2L19 8.8v11.7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20.5v-15A1.5 1.5 0 0 1 6.5 3.5Z'/>"
         @"<path d='M13.5 3.8V9h5.1M8.5 13h7M8.5 16.5h5'/></svg></div>"
         @"<div class='label'>正在打开 mdread…</div><div class='hint'>只读取你刚刚选择的文件</div></div></body></html>";
    [self.webView loadHTMLString:page baseURL:nil];
}

- (void)installMenu {
    NSMenu *main = [NSMenu new];

    // 应用菜单
    NSMenuItem *appItem = [NSMenuItem new];
    NSMenu *appMenu = [[NSMenu alloc] initWithTitle:@"mdread"];
    NSMenuItem *about = [appMenu addItemWithTitle:@"关于 mdread" action:@selector(showAbout:) keyEquivalent:@""];
    about.target = self;
    [appMenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *settings = [appMenu addItemWithTitle:@"设置…" action:@selector(openSettings:) keyEquivalent:@","];
    settings.target = self;
    [appMenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *servicesItem = [[NSMenuItem alloc] initWithTitle:@"服务" action:nil keyEquivalent:@""];
    NSMenu *servicesMenu = [[NSMenu alloc] initWithTitle:@"服务"];
    servicesItem.submenu = servicesMenu;
    [appMenu addItem:servicesItem];
    NSApp.servicesMenu = servicesMenu;
    [appMenu addItem:[NSMenuItem separatorItem]];
    [appMenu addItemWithTitle:@"隐藏 mdread" action:@selector(hide:) keyEquivalent:@"h"];
    NSMenuItem *hideOthers = [appMenu addItemWithTitle:@"隐藏其他" action:@selector(hideOtherApplications:) keyEquivalent:@"h"];
    hideOthers.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    [appMenu addItemWithTitle:@"显示全部" action:@selector(unhideAllApplications:) keyEquivalent:@""];
    [appMenu addItem:[NSMenuItem separatorItem]];
    [appMenu addItemWithTitle:@"退出 mdread" action:@selector(terminate:) keyEquivalent:@"q"];
    appItem.submenu = appMenu;
    [main addItem:appItem];

    // 文件
    NSMenuItem *fileItem = [NSMenuItem new];
    NSMenu *fileMenu = [[NSMenu alloc] initWithTitle:@"文件"];
    NSMenuItem *newItem = [fileMenu addItemWithTitle:@"新建文档" action:@selector(newDocument:) keyEquivalent:@"n"];
    newItem.target = self;
    NSMenuItem *openItem = [fileMenu addItemWithTitle:@"打开文件或文件夹…" action:@selector(openMenu:) keyEquivalent:@"o"];
    openItem.target = self;
    NSMenuItem *saveItem = [fileMenu addItemWithTitle:@"保存" action:@selector(saveDocument:) keyEquivalent:@"s"];
    saveItem.target = self;
    [fileMenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *exportItem = [fileMenu addItemWithTitle:@"导出 PDF…" action:@selector(exportPDFMenu:) keyEquivalent:@"e"];
    exportItem.target = self;
    exportItem.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    [fileMenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *toggleReading = [fileMenu addItemWithTitle:@"切换阅读 / 编辑" action:@selector(toggleReadingMode:) keyEquivalent:@"r"];
    toggleReading.target = self;
    NSMenuItem *reload = [fileMenu addItemWithTitle:@"重新载入" action:@selector(reloadPage:) keyEquivalent:@"r"];
    reload.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    reload.target = self;
    [fileMenu addItem:[NSMenuItem separatorItem]];
    [fileMenu addItemWithTitle:@"关闭窗口" action:@selector(performClose:) keyEquivalent:@"w"];
    fileItem.submenu = fileMenu;
    [main addItem:fileItem];

    // 编辑
    NSMenuItem *editItem = [NSMenuItem new];
    NSMenu *editMenu = [[NSMenu alloc] initWithTitle:@"编辑"];
    [editMenu addItemWithTitle:@"撤销" action:@selector(undo:) keyEquivalent:@"z"];
    NSMenuItem *redo = [editMenu addItemWithTitle:@"重做" action:@selector(redo:) keyEquivalent:@"z"];
    redo.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    [editMenu addItem:[NSMenuItem separatorItem]];
    [editMenu addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
    [editMenu addItemWithTitle:@"复制" action:@selector(copy:) keyEquivalent:@"c"];
    [editMenu addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
    [editMenu addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
    [editMenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *find = [editMenu addItemWithTitle:@"查找当前文档…" action:@selector(findInDocument:) keyEquivalent:@"f"];
    find.target = self;
    NSMenuItem *next = [editMenu addItemWithTitle:@"查找下一个" action:@selector(findNext:) keyEquivalent:@"g"];
    next.target = self;
    NSMenuItem *previous = [editMenu addItemWithTitle:@"查找上一个" action:@selector(findPrevious:) keyEquivalent:@"g"];
    previous.target = self;
    previous.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    editItem.submenu = editMenu;
    [main addItem:editItem];

    // 显示
    NSMenuItem *viewItem = [NSMenuItem new];
    NSMenu *viewMenu = [[NSMenu alloc] initWithTitle:@"显示"];
    NSMenuItem *sidebar = [viewMenu addItemWithTitle:@"显示 / 隐藏文件" action:@selector(toggleSidebarMenu:) keyEquivalent:@"s"];
    sidebar.target = self;
    sidebar.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagControl;
    [viewMenu addItemWithTitle:@"显示 / 隐藏文档大纲" action:@selector(toggleOutlineMenu:) keyEquivalent:@""].target = self;
    [viewMenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *fit = [viewMenu addItemWithTitle:@"页面适宽" action:@selector(toggleFitMenu:) keyEquivalent:@"w"];
    fit.target = self;
    fit.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    NSMenuItem *zoomIn = [viewMenu addItemWithTitle:@"增大阅读宽度" action:@selector(zoomInPage:) keyEquivalent:@"+"];
    zoomIn.target = self;
    NSMenuItem *zoomOut = [viewMenu addItemWithTitle:@"缩小阅读宽度" action:@selector(zoomOutPage:) keyEquivalent:@"-"];
    zoomOut.target = self;
    NSMenuItem *zoomReset = [viewMenu addItemWithTitle:@"恢复默认阅读宽度" action:@selector(resetPageZoom:) keyEquivalent:@"0"];
    zoomReset.target = self;
    [viewMenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem *fullscreen = [viewMenu addItemWithTitle:@"进入全屏幕" action:@selector(toggleFullscreenMenu:) keyEquivalent:@"f"];
    fullscreen.target = self;
    fullscreen.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagControl;
    viewItem.submenu = viewMenu;
    [main addItem:viewItem];

    // 窗口
    NSMenuItem *windowItem = [NSMenuItem new];
    NSMenu *windowMenu = [[NSMenu alloc] initWithTitle:@"窗口"];
    [windowMenu addItemWithTitle:@"最小化" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [windowMenu addItemWithTitle:@"缩放" action:@selector(performZoom:) keyEquivalent:@""];
    [windowMenu addItem:[NSMenuItem separatorItem]];
    [windowMenu addItemWithTitle:@"前置全部窗口" action:@selector(arrangeInFront:) keyEquivalent:@""];
    windowItem.submenu = windowMenu;
    [main addItem:windowItem];
    NSApp.windowsMenu = windowMenu;

    // 帮助
    NSMenuItem *helpItem = [NSMenuItem new];
    NSMenu *helpMenu = [[NSMenu alloc] initWithTitle:@"帮助"];
    NSMenuItem *shortcuts = [helpMenu addItemWithTitle:@"键盘快捷键" action:@selector(showHelp:) keyEquivalent:@"?"];
    shortcuts.target = self;
    NSMenuItem *help = [helpMenu addItemWithTitle:@"mdread 帮助" action:@selector(showHelp:) keyEquivalent:@""];
    help.target = self;
    helpItem.submenu = helpMenu;
    [main addItem:helpItem];
    NSApp.helpMenu = helpMenu;

    NSApp.mainMenu = main;
}

- (void)showAbout:(id)sender {
    [NSApp orderFrontStandardAboutPanel:nil];
}

- (void)runWebCommand:(NSString *)command {
    NSString *script = [NSString stringWithFormat:@"window.mdreadMenu && window.mdreadMenu('%@')", command];
    [self.webView evaluateJavaScript:script completionHandler:nil];
}

- (void)openSettings:(id)sender { [self runWebCommand:@"settings"]; }
- (void)showHelp:(id)sender { [self runWebCommand:@"help"]; }
- (void)openHome:(id)sender { [self runWebCommand:@"home"]; }
- (void)saveDocument:(id)sender { [self runWebCommand:@"save"]; }
- (void)toggleSidebarMenu:(id)sender { [self runWebCommand:@"sidebar"]; }
- (void)toggleOutlineMenu:(id)sender { [self runWebCommand:@"outline"]; }
- (void)toggleEditMenu:(id)sender { [self runWebCommand:@"edit"]; }
- (void)toggleFitMenu:(id)sender { [self runWebCommand:@"fit"]; }
- (void)exportPDFMenu:(id)sender { [self runWebCommand:@"export"]; }
- (void)toggleFullscreenMenu:(id)sender { [self.window toggleFullScreen:sender]; }

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    if (item.action == @selector(toggleFullscreenMenu:)) {
        item.title = (self.window.styleMask & NSWindowStyleMaskFullScreen) ? @"退出全屏幕" : @"进入全屏幕";
    }
    return YES;
}

- (void)openMenu:(id)sender { [self showOpenPanel]; }
- (void)newDocument:(id)sender { [self runWebCommand:@"new"]; }
- (void)toggleReadingMode:(id)sender { [self runWebCommand:@"toggle-mode"]; }
- (void)reloadPage:(id)sender {
    [self.webView evaluateJavaScript:@"window.mdreadReload && window.mdreadReload()" completionHandler:nil];
}
- (void)findInDocument:(id)sender { [self.webView evaluateJavaScript:@"window.mdreadOpenFind && window.mdreadOpenFind()" completionHandler:nil]; }
- (void)findNext:(id)sender { [self.webView evaluateJavaScript:@"window.mdreadStepFind && window.mdreadStepFind(1)" completionHandler:nil]; }
- (void)findPrevious:(id)sender { [self.webView evaluateJavaScript:@"window.mdreadStepFind && window.mdreadStepFind(-1)" completionHandler:nil]; }
- (void)zoomInPage:(id)sender { [self.webView evaluateJavaScript:@"window.mdreadAdjustPageZoom && window.mdreadAdjustPageZoom(1.12)" completionHandler:nil]; }
- (void)zoomOutPage:(id)sender { [self.webView evaluateJavaScript:@"window.mdreadAdjustPageZoom && window.mdreadAdjustPageZoom(1/1.12)" completionHandler:nil]; }
- (void)resetPageZoom:(id)sender { [self.webView evaluateJavaScript:@"window.mdreadResetZoom && window.mdreadResetZoom()" completionHandler:nil]; }

- (void)handleMagnify:(NSMagnificationGestureRecognizer *)recognizer {
    if (recognizer.state != NSGestureRecognizerStateChanged) return;
    CGFloat factor = 1.0 + recognizer.magnification;
    recognizer.magnification = 0;
    NSPoint point = [recognizer locationInView:self.webView];
    [self applyMagnification:factor atPoint:point];
}

// AppKit owns the window state. Reapply it to every new document (including
// reloads and server switches), not just the page alive at the window event.
- (void)synchronizeFullscreenState {
    BOOL fullscreen = (self.window.styleMask & NSWindowStyleMaskFullScreen) != 0;
    NSString *source = [NSString stringWithFormat:
        @"window.__mdreadNativeFullscreen=%@; if(window.mdreadNativeFullscreen) window.mdreadNativeFullscreen(window.__mdreadNativeFullscreen);",
        fullscreen ? @"true" : @"false"];
    WKUserContentController *controller = self.webView.configuration.userContentController;
    // This controller has one native window-state user script; keep its
    // document-start value current without accumulating old snapshots.
    [controller removeAllUserScripts];
    [controller addUserScript:[[WKUserScript alloc] initWithSource:source injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    [self.webView evaluateJavaScript:source completionHandler:nil];
}

- (void)windowDidEnterFullScreen:(NSNotification *)notification {
    [self synchronizeFullscreenState];
}

- (void)windowDidExitFullScreen:(NSNotification *)notification {
    [self synchronizeFullscreenState];
}

- (void)applyMagnification:(CGFloat)factor atPoint:(NSPoint)point {
    if (factor <= 0 || fabs(factor - 1.0) < 0.001) return;
    NSString *script = [NSString stringWithFormat:@"window.mdreadApplyPinchFactor && window.mdreadApplyPinchFactor(%.5f, %.1f, %.1f)",
        factor, point.x, self.webView.bounds.size.height - point.y];
    [self.webView evaluateJavaScript:script completionHandler:nil];
}

- (void)showOpenPanel {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseDirectories = YES;
    panel.canChooseFiles = YES;
    panel.allowsMultipleSelection = NO;
    panel.prompt = @"打开";
    // Filter by extension rather than Launch Services' inferred document type.
    // Markdown UTIs vary with installed editors and can disable valid .md files.
    panel.delegate = self;
    NSModalResponse response = [panel runModal];
    NSURL *target = panel.URL;
    if (response == NSModalResponseOK && target) {
        // Start WebKit's save/switch handshake after the picker has fully closed.
        dispatch_async(dispatch_get_main_queue(), ^{
            self.pendingInitialDocument = nil;
            [self openTarget:target];
        });
    }
}

- (void)notifyNewFileResult:(NSDictionary *)result {
    NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
    NSString *json = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : @"{\"saved\":false}";
    NSString *script = [NSString stringWithFormat:@"window.mdreadNewFileResult && window.mdreadNewFileResult(%@)", json];
    [self.webView evaluateJavaScript:script completionHandler:nil];
}

- (void)showSaveNewPanel:(NSDictionary *)payload {
    if (!self.window) return;
    NSString *name = [payload[@"name"] isKindOfClass:NSString.class] ? payload[@"name"] : @"未命名文档.md";
    NSString *text = [payload[@"text"] isKindOfClass:NSString.class] ? payload[@"text"] : @"";
    NSString *directory = [payload[@"directory"] isKindOfClass:NSString.class] ? payload[@"directory"] : @"";
    NSString *base = [[name lastPathComponent] copy];
    if (!base.length) base = @"未命名文档.md";
    if (!base.pathExtension.length) base = [base stringByAppendingPathExtension:@"md"];

    NSSavePanel *panel = [NSSavePanel savePanel];
    panel.canCreateDirectories = YES;
    panel.nameFieldStringValue = base;
    panel.message = @"将新文档保存为 Markdown 文件";
    panel.prompt = @"保存";
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    panel.allowedFileTypes = @[@"md", @"markdown", @"mdx"];
#pragma clang diagnostic pop
    BOOL isDirectory = NO;
    if (directory.length && [NSFileManager.defaultManager fileExistsAtPath:directory isDirectory:&isDirectory] && isDirectory) {
        panel.directoryURL = [NSURL fileURLWithPath:directory isDirectory:YES];
    }

    __weak typeof(self) weakSelf = self;
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
        MdreadApp *owner = weakSelf;
        if (!owner) return;
        if (response != NSModalResponseOK || !panel.URL) {
            [owner notifyNewFileResult:@{@"saved": @NO, @"canceled": @YES}];
            return;
        }
        NSURL *target = panel.URL;
        if (!target.pathExtension.length) target = [target URLByAppendingPathExtension:@"md"];
        NSError *error = nil;
        BOOL written = [text writeToURL:target atomically:YES encoding:NSUTF8StringEncoding error:&error];
        if (!written) {
            NSAlert *alert = [NSAlert new];
            alert.messageText = @"无法保存新文档";
            alert.informativeText = error.localizedDescription ?: @"请检查目标目录是否可写。";
            [alert beginSheetModalForWindow:owner.window completionHandler:nil];
            [owner notifyNewFileResult:@{@"saved": @NO,
                @"error": error.localizedDescription ?: @"无法写入文件"}];
            return;
        }
        [owner notifyNewFileResult:@{@"saved": @YES, @"path": target.path}];
        NSURL *parent = [target URLByDeletingLastPathComponent];
        owner.pendingInitialDocument = target.lastPathComponent;
        NSArray *selection = [payload[@"selection"] isKindOfClass:NSArray.class] ? payload[@"selection"] : nil;
        owner.pendingInitialSelection = [payload[@"editing"] boolValue] && selection.count == 3 &&
            [selection[0] isKindOfClass:NSNumber.class] && [selection[1] isKindOfClass:NSNumber.class] &&
            [selection[2] isKindOfClass:NSNumber.class] ? selection : nil;
        [owner openTarget:parent];
    }];
}

- (BOOL)panel:(id)sender shouldEnableURL:(NSURL *)url {
    NSNumber *directory = nil;
    [url getResourceValue:&directory forKey:NSURLIsDirectoryKey error:nil];
    if (directory.boolValue) return YES;
    return [@[@"md", @"markdown", @"mkd", @"mkdn", @"mdown", @"mdx", @"txt", @"text", @"rst", @"org"]
            containsObject:url.pathExtension.lowercaseString];
}

- (void)openTarget:(NSURL *)url {
    NSURL *target = url.standardizedURL;
    if (!self.window) { self.pendingTarget = target; return; }
    self.pendingSwitchURL = target;
    if (self.switchAwaiting) return;
    self.switchAwaiting = YES;
    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:@"window.mdreadPrepareSwitch ? (window.mdreadPrepareSwitch(), true) : false"
                       completionHandler:^(id result, NSError *error) {
        MdreadApp *owner = weakSelf;
        if (!owner || !owner.switchAwaiting) return;
        if (error || ![result respondsToSelector:@selector(boolValue)] || ![result boolValue]) {
            owner.switchAwaiting = NO;
            [owner finishSwitchCheck:!owner.hasUnsavedChanges reason:@"无法确认最后一次更改是否已保存。"];
        }
    }];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 12 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        MdreadApp *owner = weakSelf;
        if (!owner || !owner.switchAwaiting) return;
        owner.switchAwaiting = NO;
        [owner finishSwitchCheck:NO reason:@"保存等待超时。请重试或取消打开。"];
    });
}

- (void)finishSwitchCheck:(BOOL)safe reason:(NSString *)reason {
    if (safe) {
        NSURL *target = self.pendingSwitchURL;
        self.pendingSwitchURL = nil;
        if (!target) return;
        self.pendingTarget = target;
        [self.window makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
        [self startServerForTarget:target];
        return;
    }
    NSAlert *alert = [NSAlert new];
    alert.messageText = @"更改尚未保存";
    alert.informativeText = reason.length ? reason : @"自动保存没有完成。";
    [alert addButtonWithTitle:@"重试保存"];
    [alert addButtonWithTitle:@"放弃更改并打开"];
    [alert addButtonWithTitle:@"取消"];
    __weak typeof(self) weakSelf = self;
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
        MdreadApp *owner = weakSelf;
        if (!owner) return;
        if (response == NSAlertFirstButtonReturn) {
            NSURL *target = owner.pendingSwitchURL;
            if (target) [owner openTarget:target];
        } else if (response == NSAlertSecondButtonReturn) {
            [owner finishSwitchCheck:YES reason:nil];
        } else {
            owner.pendingSwitchURL = nil;
            owner.pendingInitialDocument = nil;
        }
    }];
}

- (void)stopServer {
    self.serverPipe.fileHandleForReading.readabilityHandler = nil;
    self.serverPipe = nil;
    if (self.server.isRunning) {
        [self.server terminate];
        [self.server waitUntilExit];
    }
    self.server = nil;
    self.serverURL = nil;
}

- (void)startServerForTarget:(NSURL *)target {
    if (self.pdfOverlay) [self closePDFOverlay:nil];
    [self stopServer];
    NSUInteger currentGeneration = ++self.generation;
    [self showWaitingPage];

    NSURL *resources = NSBundle.mainBundle.resourceURL;
    NSURL *python = [NSBundle.mainBundle.executableURL.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"python3.11"];
    NSURL *script = [resources URLByAppendingPathComponent:@"mdread-root/mdread.py"];
    NSURL *pythonHome = [resources URLByAppendingPathComponent:@"Python"];
    NSTask *task = [NSTask new];
    task.executableURL = python;
    NSMutableArray<NSString *> *arguments = [NSMutableArray arrayWithObject:script.path];
    if (target) [arguments addObject:target.path];
    // Prefer a stable origin so WKWebView keeps reading preferences between launches.
    // mdread.py moves to the next free port if another process already owns 7321.
    [arguments addObjectsFromArray:@[@"--no-open", @"--text", @"--port", [NSProcessInfo.processInfo.environment[@"MDREAD_ISOLATED_TEST"] isEqualToString:@"1"] ? @"0" : @"7321"]];
    task.arguments = arguments;
    task.currentDirectoryURL = [resources URLByAppendingPathComponent:@"mdread-root"];
    NSMutableDictionary *environment = [NSProcessInfo.processInfo.environment mutableCopy];
    environment[@"PYTHONHOME"] = pythonHome.path;
    environment[@"PYTHONNOUSERSITE"] = @"1";
    environment[@"PYTHONDONTWRITEBYTECODE"] = @"1";
    environment[@"MDREAD_EMBEDDED"] = @"1";
    task.environment = environment;
    NSPipe *pipe = [NSPipe pipe];
    task.standardOutput = pipe;
    task.standardError = pipe;
    self.server = task;
    self.serverPipe = pipe;

    NSMutableData *buffer = [NSMutableData data];
    __weak typeof(self) weakSelf = self;
    pipe.fileHandleForReading.readabilityHandler = ^(NSFileHandle *handle) {
        NSData *chunk = handle.availableData;
        if (!chunk.length) { handle.readabilityHandler = nil; return; }
        [buffer appendData:chunk];
        const uint8_t *bytes = buffer.bytes;
        NSUInteger start = 0;
        for (NSUInteger i = 0; i < buffer.length; ++i) {
            if (bytes[i] != '\n') continue;
            NSData *lineData = [buffer subdataWithRange:NSMakeRange(start, i - start)];
            NSString *line = [[NSString alloc] initWithData:lineData encoding:NSUTF8StringEncoding];
            if ([line hasPrefix:@"MDREAD_READY_URL="]) {
                NSString *address = [line substringFromIndex:@"MDREAD_READY_URL=".length];
                dispatch_async(dispatch_get_main_queue(), ^{
                    MdreadApp *owner = weakSelf;
                    if (!owner || currentGeneration != owner.generation) return;
                    NSURL *readyURL = [NSURL URLWithString:address];
                    if (!readyURL) return;
                    NSString *initial = owner.pendingInitialDocument;
                    owner.pendingInitialDocument = nil;
                    if (initial.length) {
                        NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:
                            @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"];
                        NSString *encoded = [initial stringByAddingPercentEncodingWithAllowedCharacters:allowed];
                        NSArray *selection = owner.pendingInitialSelection;
                        if (selection.count == 3) {
                            readyURL = [NSURL URLWithString:[address stringByAppendingFormat:@"?edit=1&start=%ld&end=%ld&scroll=%ld#/%@",
                                (long)[selection[0] integerValue], (long)[selection[1] integerValue], (long)[selection[2] integerValue], encoded]];
                        } else {
                            readyURL = [NSURL URLWithString:[address stringByAppendingFormat:@"#/%@", encoded]];
                        }
                    }
                    owner.pendingInitialSelection = nil;
                    owner.serverURL = readyURL;
                    [owner.webView loadRequest:[NSURLRequest requestWithURL:readyURL]];
                });
            }
            start = i + 1;
        }
        if (start) [buffer replaceBytesInRange:NSMakeRange(0, start) withBytes:NULL length:0];
        if (buffer.length > 65536) [buffer setLength:0];
    };
    task.terminationHandler = ^(NSTask *finished) {
        dispatch_async(dispatch_get_main_queue(), ^{
            MdreadApp *owner = weakSelf;
            if (!owner || currentGeneration != owner.generation || finished.terminationStatus == 0) return;
            [owner.webView loadHTMLString:@"<meta charset='utf-8'><p style='font:16px -apple-system;padding:40px'>mdread 无法打开此文件或文件夹。</p>" baseURL:nil];
        });
    };
    NSError *error = nil;
    if (![task launchAndReturnError:&error]) {
        NSLog(@"mdread: cannot start embedded server: %@", error);
        [self.webView loadHTMLString:@"<meta charset='utf-8'><p style='font:16px -apple-system;padding:40px'>mdread 启动失败。</p>" baseURL:nil];
    }
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    WKSecurityOrigin *origin = message.frameInfo.securityOrigin;
    if (!message.frameInfo.isMainFrame || !self.serverURL ||
        ![origin.host isEqualToString:self.serverURL.host] ||
        ![origin.protocol isEqualToString:self.serverURL.scheme] ||
        origin.port != self.serverURL.port.integerValue) return;
    NSString *action = [message.name copy];
    id payload = [message.body copy];
    // Do not present AppKit panels or call back into WKWebView while WebKit is
    // still unwinding its script-message IPC callback.
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([action isEqualToString:@"mdreadDirty"]) {
            self.hasUnsavedChanges = [payload respondsToSelector:@selector(boolValue)] && [payload boolValue];
        } else if ([action isEqualToString:@"mdreadClose"]) {
            if (!self.closeAwaiting) return;
            self.closeAwaiting = NO;
            NSDictionary *reply = [payload isKindOfClass:NSDictionary.class] ? payload : @{};
            [self finishCloseCheck:[reply[@"safe"] boolValue]
                            reason:[reply[@"reason"] isKindOfClass:NSString.class] ? reply[@"reason"] : nil];
        } else if ([action isEqualToString:@"mdreadSwitch"]) {
            if (!self.switchAwaiting) return;
            self.switchAwaiting = NO;
            NSDictionary *reply = [payload isKindOfClass:NSDictionary.class] ? payload : @{};
            [self finishSwitchCheck:[reply[@"safe"] boolValue]
                             reason:[reply[@"reason"] isKindOfClass:NSString.class] ? reply[@"reason"] : nil];
        } else if ([action isEqualToString:@"mdreadTitle"]) {
            if ([payload isKindOfClass:NSString.class] && [payload length]) self.window.title = payload;
        } else if ([action isEqualToString:@"mdreadTheme"]) {
            NSString *mode = [payload isKindOfClass:NSString.class] ? [((NSString *)payload) lowercaseString] : @"";
            if (![mode isEqualToString:@"auto"] &&
                ![mode isEqualToString:@"light"] &&
                ![mode isEqualToString:@"dark"]) return;

            // Auto must leave appearance unset so WebKit continues to derive
            // prefers-color-scheme from the current macOS appearance.
            NSAppearance *appearance = nil;
            if ([mode isEqualToString:@"dark"]) {
                appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
            } else if ([mode isEqualToString:@"light"]) {
                appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
            }
            self.window.appearance = appearance;
            NSApp.appearance = appearance;
        } else if ([action isEqualToString:@"mdreadOpen"]) {
            [self showOpenPanel];
        } else if ([action isEqualToString:@"mdreadSaveNew"]) {
            if ([payload isKindOfClass:NSDictionary.class]) [self showSaveNewPanel:payload];
        } else if ([action isEqualToString:@"mdreadExport"]) {
            if ([payload isKindOfClass:NSDictionary.class]) {
                NSString *phase = payload[@"action"];
                NSString *name = [payload[@"name"] isKindOfClass:NSString.class] ? payload[@"name"] : @"mdread";
                if ([phase isEqualToString:@"show"]) [self showPDFOverlayWithName:name];
                else if ([phase isEqualToString:@"start"]) [self beginPDFExportWithName:name];
                else if ([phase isEqualToString:@"cancel"]) [self closePDFOverlay:nil];
            } else {
                NSString *name = [payload isKindOfClass:NSString.class] ? payload : @"mdread";
                [self showPDFOverlayWithName:name];
                [self beginPDFExportWithName:name];
            }
        }
    });
}

- (void)notifyPDFState:(NSString *)state {
    NSString *script = [NSString stringWithFormat:@"window.mdreadNativePDFState && window.mdreadNativePDFState('%@')", state];
    [self.webView evaluateJavaScript:script completionHandler:nil];
}

- (void)showPDFOverlayWithName:(NSString *)name {
    if (self.pdfOverlay) return;
    NSString *stem = [[name lastPathComponent] stringByDeletingPathExtension];
    self.exportName = stem.length ? stem : @"mdread";

    MdreadPDFOverlayView *overlay = [[MdreadPDFOverlayView alloc] initWithFrame:self.rootView.bounds];
    overlay.translatesAutoresizingMaskIntoConstraints = NO;
    overlay.wantsLayer = YES;
    overlay.layer.backgroundColor = [NSColor colorWithWhite:0 alpha:0.42].CGColor;
    [self.rootView addSubview:overlay positioned:NSWindowAbove relativeTo:self.webView];
    [NSLayoutConstraint activateConstraints:@[
        [overlay.leadingAnchor constraintEqualToAnchor:self.rootView.leadingAnchor],
        [overlay.trailingAnchor constraintEqualToAnchor:self.rootView.trailingAnchor],
        [overlay.topAnchor constraintEqualToAnchor:self.rootView.topAnchor],
        [overlay.bottomAnchor constraintEqualToAnchor:self.rootView.bottomAnchor]
    ]];

    NSVisualEffectView *panel = [NSVisualEffectView new];
    panel.material = NSVisualEffectMaterialWindowBackground;
    panel.blendingMode = NSVisualEffectBlendingModeWithinWindow;
    panel.state = NSVisualEffectStateActive;
    panel.wantsLayer = YES;
    panel.layer.cornerRadius = 12;
    panel.layer.masksToBounds = YES;
    [overlay addSubview:panel];
    overlay.panel = panel;
    [overlay setNeedsLayout:YES];

    NSView *bar = [NSView new];
    bar.translatesAutoresizingMaskIntoConstraints = NO;
    [panel addSubview:bar];
    [NSLayoutConstraint activateConstraints:@[
        [bar.leadingAnchor constraintEqualToAnchor:panel.leadingAnchor],
        [bar.trailingAnchor constraintEqualToAnchor:panel.trailingAnchor],
        [bar.topAnchor constraintEqualToAnchor:panel.topAnchor],
        [bar.heightAnchor constraintEqualToConstant:56]
    ]];
    NSTextField *title = [NSTextField labelWithString:[NSString stringWithFormat:@"PDF 预览 · %@", self.exportName]];
    title.translatesAutoresizingMaskIntoConstraints = NO;
    title.font = [NSFont boldSystemFontOfSize:14];
    title.lineBreakMode = NSLineBreakByTruncatingMiddle;
    [bar addSubview:title];

    NSButton *close = [NSButton buttonWithTitle:@"关闭" target:self action:@selector(closePDFOverlay:)];
    close.translatesAutoresizingMaskIntoConstraints = NO;
    close.bezelStyle = NSBezelStyleRounded;
    [bar addSubview:close];

    NSButton *save = [NSButton buttonWithTitle:@"保存 PDF…" target:self action:@selector(savePreviewPDF:)];
    save.translatesAutoresizingMaskIntoConstraints = NO;
    save.bezelStyle = NSBezelStyleRounded;
    save.enabled = NO;
    [bar addSubview:save];
    [NSLayoutConstraint activateConstraints:@[
        [title.leadingAnchor constraintEqualToAnchor:bar.leadingAnchor constant:18],
        [title.centerYAnchor constraintEqualToAnchor:bar.centerYAnchor],
        [title.trailingAnchor constraintLessThanOrEqualToAnchor:save.leadingAnchor constant:-12],
        [close.trailingAnchor constraintEqualToAnchor:bar.trailingAnchor constant:-14],
        [close.centerYAnchor constraintEqualToAnchor:bar.centerYAnchor],
        [save.trailingAnchor constraintEqualToAnchor:close.leadingAnchor constant:-8],
        [save.centerYAnchor constraintEqualToAnchor:bar.centerYAnchor]
    ]];

    PDFView *pdf = [PDFView new];
    pdf.translatesAutoresizingMaskIntoConstraints = NO;
    pdf.displayMode = kPDFDisplaySinglePageContinuous;
    pdf.autoScales = YES;
    pdf.hidden = YES;
    [panel addSubview:pdf];
    [NSLayoutConstraint activateConstraints:@[
        [pdf.leadingAnchor constraintEqualToAnchor:panel.leadingAnchor],
        [pdf.trailingAnchor constraintEqualToAnchor:panel.trailingAnchor],
        [pdf.topAnchor constraintEqualToAnchor:bar.bottomAnchor],
        [pdf.bottomAnchor constraintEqualToAnchor:panel.bottomAnchor]
    ]];

    NSProgressIndicator *spinner = [NSProgressIndicator new];
    spinner.translatesAutoresizingMaskIntoConstraints = NO;
    spinner.style = NSProgressIndicatorStyleSpinning;
    [panel addSubview:spinner];
    [spinner startAnimation:nil];
    NSTextField *status = [NSTextField labelWithString:@"正在生成 PDF 预览…"];
    status.translatesAutoresizingMaskIntoConstraints = NO;
    status.textColor = NSColor.secondaryLabelColor;
    status.alignment = NSTextAlignmentCenter;
    [panel addSubview:status];
    [NSLayoutConstraint activateConstraints:@[
        [spinner.centerXAnchor constraintEqualToAnchor:panel.centerXAnchor],
        [spinner.centerYAnchor constraintEqualToAnchor:panel.centerYAnchor constant:-12],
        [status.topAnchor constraintEqualToAnchor:spinner.bottomAnchor constant:12],
        [status.centerXAnchor constraintEqualToAnchor:panel.centerXAnchor]
    ]];

    self.pdfOverlay = overlay;
    self.previewPDFView = pdf;
    self.pdfSpinner = spinner;
    self.pdfStatus = status;
    self.pdfSaveButton = save;
    __weak typeof(self) weakSelf = self;
    self.escapeMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) {
        MdreadApp *owner = weakSelf;
        if (owner.pdfOverlay && event.window == owner.window && event.keyCode == 53 && !owner.window.attachedSheet) {
            [owner closePDFOverlay:nil];
            return nil;
        }
        return event;
    }];
    [self notifyPDFState:@"shown"];
}

- (void)closePDFOverlay:(id)sender {
    self.exportGeneration++;
    self.exportWebView.navigationDelegate = nil;
    [self.exportWebView stopLoading];
    self.exportWebView = nil;
    self.exportChunks = nil;
    self.previewPDFView.document = nil;
    self.previewDocument = nil;
    if (self.previewPDFURL) [[NSFileManager defaultManager] removeItemAtURL:self.previewPDFURL error:nil];
    self.previewPDFURL = nil;
    [self.pdfOverlay removeFromSuperview];
    self.pdfOverlay = nil;
    self.previewPDFView = nil;
    self.pdfSpinner = nil;
    self.pdfStatus = nil;
    self.pdfSaveButton = nil;
    if (self.escapeMonitor) [NSEvent removeMonitor:self.escapeMonitor];
    self.escapeMonitor = nil;
    [self notifyPDFState:@"closed"];
}

- (void)showExportError:(NSString *)reason {
    self.exportGeneration++;
    self.exportWebView.navigationDelegate = nil;
    [self.exportWebView stopLoading];
    self.exportWebView = nil;
    self.exportChunks = nil;
    if (self.pdfOverlay) {
        [self.pdfSpinner stopAnimation:nil];
        self.pdfSpinner.hidden = YES;
        self.pdfStatus.stringValue = reason ?: @"无法生成 PDF，请稍后重试。";
        self.pdfStatus.textColor = NSColor.systemRedColor;
        self.pdfSaveButton.enabled = NO;
        [self notifyPDFState:@"error"];
    } else {
        NSAlert *alert = [NSAlert new];
        alert.messageText = @"无法导出 PDF";
        alert.informativeText = reason ?: @"请稍后重试。";
        [alert beginSheetModalForWindow:self.window completionHandler:nil];
    }
}

- (void)beginPDFExportWithName:(NSString *)name {
    if (self.exportWebView) return;
    if (!self.pdfOverlay) [self showPDFOverlayWithName:name];
    NSString *stem = [[name lastPathComponent] stringByDeletingPathExtension];
    self.exportName = stem.length ? stem : @"mdread";
    NSUInteger generation = ++self.exportGeneration;
    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:@"(()=>{const src=document.querySelector('#content');if(!src)return{html:'',textLength:0};const copy=src.cloneNode(true);copy.querySelectorAll('mark.doc-find-hit').forEach(el=>el.replaceWith(document.createTextNode(el.textContent)));copy.querySelectorAll('svg .doc-find-hit').forEach(el=>el.classList.remove('doc-find-hit','active'));copy.querySelectorAll('img').forEach(el=>el.loading='eager');copy.querySelectorAll('details').forEach(el=>el.open=true);return{html:copy.outerHTML,textLength:src.innerText.trim().length};})()"
                    completionHandler:^(id result, NSError *error) {
        MdreadApp *owner = weakSelf;
        if (!owner || generation != owner.exportGeneration || !owner.pdfOverlay) return;
        NSString *article = [result isKindOfClass:NSDictionary.class] ? result[@"html"] : nil;
        if (error || ![article isKindOfClass:NSString.class] || article.length < 30) {
            [owner showExportError:@"当前文档没有可导出的内容。"];
            return;
        }
        owner.exportExpectedTextLength = [result[@"textLength"] integerValue];
        WKWebViewConfiguration *config = [WKWebViewConfiguration new];
        owner.exportWebView = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 794, 900) configuration:config];
        owner.exportWebView.navigationDelegate = owner;
        owner.exportChunks = [NSMutableArray array];
        owner.exportOffset = 0;
        owner.exportPageEnds = nil;
        // Export from a document-only page. Printing the scrolling app shell
        // causes WebKit to generate blank or unbounded print jobs.
        NSString *html = [NSString stringWithFormat:
            @"<!doctype html><html lang='zh-CN' data-theme='light' data-font='sans' class='pdf-export-document'><head>"
             @"<meta charset='utf-8'><link rel='stylesheet' href='/view/vendor/katex.min.css'>"
             @"<link rel='stylesheet' href='/view/style.css'><style>"
             @"html,body{height:auto!important;overflow:visible!important;margin:0!important;background:#fff!important}"
             @".markdown-body{max-width:none!important;margin:0!important;padding:28px!important;font-size:16px!important;line-height:1.5!important}"
             @".markdown-body .mermaid-block{left:auto!important;transform:none!important;width:100%%!important}"
             @".code-copy,.anchor,.mermaid-expand{display:none!important}"
             @".markdown-body img,.markdown-body svg{max-height:1100px;object-fit:contain}"
             @"</style><script src='/view/export-pagination.js'></script></head><body>%@</body></html>", article];
        [owner.exportWebView loadHTMLString:html baseURL:owner.serverURL];
    }];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    if (webView == self.exportWebView) [self waitForExportAssets:0 generation:self.exportGeneration];
    else if (webView == self.webView) [self synchronizeFullscreenState];
}

- (void)waitForExportAssets:(NSInteger)attempt generation:(NSUInteger)generation {
    if (!self.exportWebView) return;
    NSString *script = @"({height:document.body.scrollHeight,stylesReady:Array.from(document.querySelectorAll('link[rel=stylesheet]')).every(link=>!!link.sheet),ready:document.fonts.status==='loaded'&&Array.from(document.querySelectorAll('link[rel=stylesheet]')).every(link=>!!link.sheet)&&Array.from(document.images).every(img=>img.complete),pageEnds:window.mdreadExportPageEnds?window.mdreadExportPageEnds(document.body.scrollHeight,1174):[]})";
    __weak typeof(self) weakSelf = self;
    [self.exportWebView evaluateJavaScript:script completionHandler:^(id result, NSError *error) {
        MdreadApp *owner = weakSelf;
        if (!owner || !owner.exportWebView || generation != owner.exportGeneration) return;
        if (error || ![result isKindOfClass:NSDictionary.class]) {
            [owner showExportError:@"无法读取文档排版。"];
            return;
        }
        NSDictionary *status = result;
        NSInteger height = [status[@"height"] integerValue];
        if (height < 1) { [owner showExportError:@"文档排版为空。"]; return; }
        if (attempt >= 30 && ![status[@"stylesReady"] boolValue]) {
            [owner showExportError:@"排版资源未能加载，导出已取消以避免生成空白文件。"];
            return;
        }
        if (([status[@"ready"] boolValue] && attempt >= 2) || attempt >= 30) {
            owner.exportHeight = height;
            owner.exportPageEnds = status[@"pageEnds"];
            if (!owner.exportPageEnds.count) {
                [owner showExportError:@"无法计算 PDF 分页，请重新打开应用后重试。"];
                return;
            }
            // Allow one final paint after layout, before WebKit captures PDF.
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.15 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                if (generation == owner.exportGeneration) [owner renderNextPDFChunk:generation];
            });
        } else {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                if (generation == owner.exportGeneration) [owner waitForExportAssets:attempt + 1 generation:generation];
            });
        }
    }];
}

- (void)renderNextPDFChunk:(NSUInteger)generation {
    if (!self.exportWebView || generation != self.exportGeneration) return;
    if (self.exportOffset >= self.exportHeight) { [self finishPDFExport:generation]; return; }
    NSInteger end = self.exportHeight;
    for (NSNumber *candidate in self.exportPageEnds) {
        if (candidate.integerValue > self.exportOffset) { end = candidate.integerValue; break; }
    }
    NSInteger length = end - self.exportOffset;
    WKPDFConfiguration *config = [WKPDFConfiguration new];
    config.rect = CGRectMake(0, self.exportOffset, 794, length);
    __weak typeof(self) weakSelf = self;
    [self.exportWebView createPDFWithConfiguration:config completionHandler:^(NSData *data, NSError *error) {
        MdreadApp *owner = weakSelf;
        if (!owner || !owner.exportWebView || generation != owner.exportGeneration) return;
        if (error || data.length < 1500) {
            [owner showExportError:error.localizedDescription ?: @"生成的 PDF 内容为空。"];
            return;
        }
        [owner.exportChunks addObject:data];
        owner.exportOffset += length;
        [owner renderNextPDFChunk:generation];
    }];
}

- (void)finishPDFExport:(NSUInteger)generation {
    if (generation != self.exportGeneration || !self.pdfOverlay) return;
    self.pdfStatus.stringValue = @"正在整理 PDF 页面…";
    NSString *filename = [NSString stringWithFormat:@"mdread-preview-%@.pdf", NSUUID.UUID.UUIDString];
    NSURL *target = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:filename]];
    CGRect pageRect = CGRectMake(0, 0, 595, 842); // A4, points
    CGContextRef output = CGPDFContextCreateWithURL((__bridge CFURLRef)target, &pageRect, NULL);
    if (!output) { [self showExportError:@"无法创建临时 PDF 文件。"]; return; }
    NSInteger totalPages = 0;
    for (NSData *chunk in self.exportChunks) {
        CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)chunk);
        CGPDFDocumentRef document = CGPDFDocumentCreateWithProvider(provider);
        CGPDFPageRef source = document ? CGPDFDocumentGetPage(document, 1) : NULL;
        if (!source) {
            if (document) CGPDFDocumentRelease(document);
            CGDataProviderRelease(provider);
            continue;
        }
        CGRect sourceRect = CGPDFPageGetBoxRect(source, kCGPDFMediaBox);
        CGFloat scale = 515.0 / sourceRect.size.width;
        // Each capture already ends at a safe DOM boundary. Align short pages
        // at the top rather than slicing an unpaginated document through text.
        {
            CGContextBeginPage(output, &pageRect);
            CGContextSaveGState(output);
            CGContextClipToRect(output, CGRectMake(40, 40, 515, 762));
            CGContextTranslateCTM(output, 40, 802 - sourceRect.size.height * scale);
            CGContextScaleCTM(output, scale, scale);
            CGContextDrawPDFPage(output, source);
            CGContextRestoreGState(output);
            CGContextEndPage(output);
            totalPages++;
        }
        CGPDFDocumentRelease(document);
        CGDataProviderRelease(provider);
    }
    CGContextRelease(output);
    self.exportWebView.navigationDelegate = nil;
    self.exportWebView = nil;
    self.exportChunks = nil;
    PDFDocument *preview = [[PDFDocument alloc] initWithURL:target];
    if (!totalPages || !preview || !preview.pageCount ||
        (self.exportExpectedTextLength > 50 && preview.string.length < 20)) {
        [[NSFileManager defaultManager] removeItemAtURL:target error:nil];
        [self showExportError:@"生成的 PDF 内容为空。"];
        return;
    }
    self.previewPDFURL = target;
    self.previewDocument = preview;
    [self showPDFPreview:preview];
}

- (void)showPDFPreview:(PDFDocument *)document {
    if (!self.pdfOverlay) return;
    self.previewPDFView.document = document;
    self.previewPDFView.hidden = NO;
    [self.previewPDFView goToFirstPage:nil];
    [self.pdfSpinner stopAnimation:nil];
    self.pdfSpinner.hidden = YES;
    self.pdfStatus.hidden = YES;
    self.pdfSaveButton.enabled = YES;
    [self notifyPDFState:@"ready"];
}

- (void)savePreviewPDF:(id)sender {
    if (!self.previewPDFURL || !self.pdfOverlay) return;
    NSSavePanel *panel = [NSSavePanel savePanel];
    panel.nameFieldStringValue = [self.exportName stringByAppendingPathExtension:@"pdf"];
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    panel.allowedFileTypes = @[@"pdf"];
#pragma clang diagnostic pop
    NSURL *source = self.previewPDFURL;
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
        if (response != NSModalResponseOK || !panel.URL) return;
        NSError *error = nil;
        NSData *data = [NSData dataWithContentsOfURL:source options:0 error:&error];
        if (data && [data writeToURL:panel.URL options:NSDataWritingAtomic error:&error]) {
            self.pdfSaveButton.title = @"已保存 ✓";
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                if (self.pdfSaveButton) self.pdfSaveButton.title = @"保存 PDF…";
            });
            return;
        }
        NSAlert *alert = [NSAlert new];
        alert.messageText = @"无法保存 PDF";
        alert.informativeText = error.localizedDescription ?: @"请检查目标目录。";
        [alert beginSheetModalForWindow:self.window completionHandler:nil];
    }];
}

- (void)webView:(WKWebView *)webView runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> * _Nullable URLs))completionHandler {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseDirectories = parameters.allowsDirectories;
    panel.canChooseFiles = !parameters.allowsDirectories;
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
        completionHandler(response == NSModalResponseOK ? panel.URLs : nil);
    }];
}

- (void)webView:(WKWebView *)webView runJavaScriptConfirmPanelWithMessage:(NSString *)message
initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))completionHandler {
    NSAlert *alert = [NSAlert new];
    alert.messageText = @"mdread";
    alert.informativeText = message;
    [alert addButtonWithTitle:@"继续"];
    [alert addButtonWithTitle:@"取消"];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
        completionHandler(response == NSAlertFirstButtonReturn);
    }];
}

- (WKWebView *)webView:(WKWebView *)webView createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
    NSURL *url = action.request.URL;
    if (url && [@[@"http", @"https", @"mailto", @"tel"] containsObject:url.scheme.lowercaseString]) {
        [NSWorkspace.sharedWorkspace openURL:url];
    }
    return nil;
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    NSURL *url = action.request.URL;
    if (!url) { decisionHandler(WKNavigationActionPolicyCancel); return; }
    if ((self.serverURL && [url.scheme isEqualToString:self.serverURL.scheme] &&
         [url.host isEqualToString:self.serverURL.host] && [url.port isEqualToNumber:self.serverURL.port]) ||
        [url.scheme isEqualToString:@"about"]) {
        decisionHandler(WKNavigationActionPolicyAllow);
    } else {
        if (action.navigationType == WKNavigationTypeLinkActivated) [NSWorkspace.sharedWorkspace openURL:url];
        decisionHandler(WKNavigationActionPolicyCancel);
    }
}

@end

int MdreadInstallApp(NSString *destinationPath);

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc == 3 && strcmp(argv[1], "--install-update") == 0) {
            return MdreadInstallApp(@(argv[2]));
        }
        NSApplication *application = NSApplication.sharedApplication;
        MdreadApp *delegate = [MdreadApp new];
        application.delegate = delegate;
        [application run];
    }
    return 0;
}
