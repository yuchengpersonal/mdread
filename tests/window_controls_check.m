// Compile with build/mdread-install.m and the frameworks used by build/build-app.sh.
#define main mdread_production_main
#import "../build/mdread-native.m"
#undef main

@interface TestReader : MdreadApp
@end
@implementation TestReader
- (void)showWaitingPage {}
@end

static BOOL checkWindow(TestReader *reader) {
    NSWindow *window = reader.window;
    NSView *frameView = window.contentView;
    while (frameView.superview) frameView = frameView.superview;

    NSWindowButton kinds[] = {NSWindowCloseButton, NSWindowMiniaturizeButton, NSWindowZoomButton};
    for (NSUInteger index = 0; index < sizeof(kinds) / sizeof(kinds[0]); index++) {
        NSButton *button = [window standardWindowButton:kinds[index]];
        if (!button || !button.action || button.hidden) return NO;
        NSRect rect = [button convertRect:button.bounds toView:nil];
        CGFloat centerFromTop = NSMaxY([reader.webView convertRect:reader.webView.bounds toView:nil]) - NSMidY(rect);
        if (fabs(centerFromTop - 14.0) > 0.5) {
            fprintf(stderr, "Native window button center is %.2fpt, expected 14pt\n", centerFromTop);
            return NO;
        }
        const CGFloat fractions[] = {0.1, 0.5, 0.9};
        for (NSUInteger row = 0; row < 3; row++) {
            for (NSUInteger column = 0; column < 3; column++) {
                NSPoint point = NSMakePoint(NSMinX(rect) + NSWidth(rect) * fractions[column],
                                           NSMinY(rect) + NSHeight(rect) * fractions[row]);
                if ([frameView hitTest:point] != button) {
                    fprintf(stderr, "Window button %lu misses %s\n", (unsigned long)index, NSStringFromPoint(point).UTF8String);
                    return NO;
                }
            }
        }
        const NSPoint outside[] = {{NSMinX(rect) - 1, NSMidY(rect)}, {NSMaxX(rect) + 1, NSMidY(rect)},
                                   {NSMidX(rect), NSMinY(rect) - 1}, {NSMidX(rect), NSMaxY(rect) + 1}};
        for (NSUInteger point = 0; point < sizeof(outside) / sizeof(outside[0]); point++) {
            if ([frameView hitTest:outside[point]] == button) {
                fprintf(stderr, "Window button %lu receives input outside its bounds\n", (unsigned long)index);
                return NO;
            }
        }
    }

    // The web toolbar must also receive input beside the native title-bar controls.
    NSRect webFrame = [reader.webView convertRect:reader.webView.bounds toView:nil];
    const CGFloat toolPoints[] = {77, 93, 130, NSMaxX(webFrame) - 29, NSMaxX(webFrame) - 16};
    for (NSUInteger index = 0; index < sizeof(toolPoints) / sizeof(toolPoints[0]); index++) {
        NSPoint point = NSMakePoint(toolPoints[index], NSMaxY(webFrame) - 14);
        NSView *hit = [frameView hitTest:point];
        if (hit != reader.webView && ![hit isDescendantOf:reader.webView]) {
            fprintf(stderr, "Window title bar covers web toolbar at %s\n", NSStringFromPoint(point).UTF8String);
            return NO;
        }
    }
    return YES;
}

int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
        TestReader *reader = [TestReader new];
        [reader makeWindow];
        [reader.window setFrameAutosaveName:@""];
        [reader.window orderFront:nil];

        const NSSize sizes[] = {{760, 500}, {1068, 840}, {1320, 860}};
        BOOL passed = YES;
        for (NSUInteger index = 0; index < sizeof(sizes) / sizeof(sizes[0]); index++) {
            [reader.window setContentSize:sizes[index]];
            reader.window.appearance = [NSAppearance appearanceNamed:(index % 2 ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua)];
            [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.1]];
            [reader.window displayIfNeeded];
            if (!checkWindow(reader)) {
                passed = NO;
                break;
            }
            printf("%.0f × %.0f: 14pt native center, 39 button points and 5 web toolbar points passed\n",
                   sizes[index].width, sizes[index].height);
        }
        [reader.window orderOut:nil];
        return passed ? 0 : 1;
    }
}
