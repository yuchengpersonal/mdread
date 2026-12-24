// Native AppKit + WKWebView end-to-end test. Compile with build/mdread-install.m
// and the frameworks used by build/build-app.sh. Pass a project-local test server URL.
#define main mdread_production_main
#import "../build/mdread-native.m"
#undef main

@interface FullscreenReader : MdreadApp
@property(nonatomic, strong) NSURL *testURL;
@property(nonatomic) NSUInteger finishedNavigations;
@property(nonatomic) NSUInteger step;
@property(nonatomic) NSUInteger requiredNavigation;
@property(nonatomic) NSTimeInterval deadline;
@end

@implementation FullscreenReader
- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    [self makeWindow];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    self.deadline = NSProcessInfo.processInfo.systemUptime + 65;
    self.requiredNavigation = self.finishedNavigations + 1;
    self.serverURL = self.testURL;
    [self.webView loadRequest:[NSURLRequest requestWithURL:self.testURL]];
    [self checkLater];
}
- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    [super webView:webView didFinishNavigation:navigation];
    if (webView == self.webView) self.finishedNavigations++;
}
- (void)checkLater {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 150 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ [self checkStep]; });
}
- (void)checkStep {
    static const BOOL expectedFullscreen[] = {NO, YES, YES, YES, NO, YES, NO};
    static const char *names[] = {"normal initial", "native enter", "reload in fullscreen", "new page in fullscreen", "native exit", "reenter", "exit again"};
    if (NSProcessInfo.processInfo.systemUptime > self.deadline) {
        fprintf(stderr, "Timeout: %s, finished %lu required %lu, native style full=%d\n", names[self.step],
                (unsigned long)self.finishedNavigations, (unsigned long)self.requiredNavigation,
                (self.window.styleMask & NSWindowStyleMaskFullScreen) != 0);
        exit(1);
    }
    BOOL expected = expectedFullscreen[self.step];
    if (((self.window.styleMask & NSWindowStyleMaskFullScreen) != 0) != expected || self.finishedNavigations < self.requiredNavigation) {
        [self checkLater]; return;
    }
    NSString *script = @"(()=>{const b=document.querySelector('.topbar');if(!b||!document.body.classList.contains('native-app'))return null;const r=b.getBoundingClientRect();const p=getComputedStyle(b);const button=b.querySelector('.icon-btn').getBoundingClientRect();return {full:document.body.classList.contains('fullscreen'),height:r.height,padding:parseFloat(p.paddingLeft),button:button.height,center:button.top+button.height/2};})()";
    [self.webView evaluateJavaScript:script completionHandler:^(id value,NSError *error){
        if (error || ![value isKindOfClass:NSDictionary.class]) { [self checkLater]; return; }
        NSDictionary *status = value;
        if ([status[@"full"] boolValue] != expected || fabs([status[@"height"] doubleValue]-29)>0.5 ||
            fabs([status[@"padding"] doubleValue]-(expected?14:76))>0.5 ||
            fabs([status[@"button"] doubleValue]-24)>0.5 || fabs([status[@"center"] doubleValue]-14)>0.5) {
            fprintf(stderr,"Waiting %s: %s\n",names[self.step],status.description.UTF8String); [self checkLater]; return;
        }
        printf("%s: native=%d, height=%.0f, left=%.0f, button center=%.0f\n", names[self.step], expected,
               [status[@"height"] doubleValue], [status[@"padding"] doubleValue], [status[@"center"] doubleValue]); fflush(stdout);
        self.step++;
        switch (self.step) {
            case 1: case 4: case 5: case 6:
                [self.window toggleFullScreen:nil]; break;
            case 2:
                self.requiredNavigation = self.finishedNavigations + 1;
                [self.webView reload]; break;
            case 3: {
                self.requiredNavigation = self.finishedNavigations + 1;
                NSURLComponents *next = [NSURLComponents componentsWithURL:self.testURL resolvingAgainstBaseURL:NO];
                next.queryItems = @[[NSURLQueryItem queryItemWithName:@"fullscreen-test" value:@"second"]];
                [self.webView loadRequest:[NSURLRequest requestWithURL:next.URL]]; break;
            }
            default: self.allowClose = YES; [NSApp terminate:nil]; return;
        }
        [self checkLater];
    }];
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 2) return 2;
        setenv("MDREAD_ISOLATED_TEST", "1", 1);
        [NSApplication sharedApplication];
        __attribute__((objc_precise_lifetime)) FullscreenReader *reader = [FullscreenReader new];
        reader.testURL = [NSURL URLWithString:[NSString stringWithUTF8String:argv[1]]];
        NSApp.delegate = reader;
        [NSApp run];
        return 0;
    }
}
