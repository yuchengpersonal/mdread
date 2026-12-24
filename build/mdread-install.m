#import <AppKit/AppKit.h>
#import <CoreServices/CoreServices.h>
#import <Security/Security.h>
#include <errno.h>
#include <stdio.h>
#include <sys/stat.h>
#include <unistd.h>

static int installError(NSString *message) {
    fprintf(stderr, "%s\n", message.UTF8String);
    return 1;
}

static NSString *fileError(void) {
    return [NSError errorWithDomain:NSPOSIXErrorDomain code:errno userInfo:nil].localizedDescription;
}

static NSDictionary *readInfo(NSURL *app) {
    return [NSDictionary dictionaryWithContentsOfURL:[app URLByAppendingPathComponent:@"Contents/Info.plist"]];
}

static BOOL verifyApp(NSURL *app) {
    SecStaticCodeRef code = NULL;
    OSStatus status = SecStaticCodeCreateWithPath((__bridge CFURLRef)app, kSecCSDefaultFlags, &code);
    if (status != errSecSuccess) return NO;
    status = SecStaticCodeCheckValidity(code, kSecCSStrictValidate | kSecCSCheckNestedCode, NULL);
    CFRelease(code);
    return status == errSecSuccess;
}

static OSStatus registerApp(NSURL *app) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    // Force Launch Services to read the new bundle at the final path without opening it.
    return LSRegisterURL((__bridge CFURLRef)app, true);
#pragma clang diagnostic pop
}

static void unregisterUpdateSource(NSURL *source) {
    // macOS can discover the unpacked application while the installer is running.
    // Drop that one candidate so a document won't open the unpacked copy.
    NSTask *task = [NSTask new];
    task.executableURL = [NSURL fileURLWithPath:@"/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"];
    task.arguments = @[@"-u", source.path];
    task.standardOutput = NSFileHandle.fileHandleWithNullDevice;
    task.standardError = NSFileHandle.fileHandleWithNullDevice;
    if ([task launchAndReturnError:nil]) [task waitUntilExit];
}

int MdreadInstallApp(NSString *destinationPath) {
    NSURL *source = NSBundle.mainBundle.bundleURL.URLByResolvingSymlinksInPath;
    NSDictionary *info = readInfo(source);
    NSString *identifier = info[@"CFBundleIdentifier"];
    NSString *version = info[@"CFBundleVersion"];
    if (!identifier.length || !version.length || !verifyApp(source)) {
        return installError(@"安装包签名或应用信息无效。");
    }
    NSURL *requested = [NSURL fileURLWithPath:destinationPath.stringByStandardizingPath isDirectory:YES];
    NSURL *parent = requested.URLByDeletingLastPathComponent.URLByResolvingSymlinksInPath;
    NSURL *destination = [parent URLByAppendingPathComponent:requested.lastPathComponent isDirectory:YES];
    if (![destination.pathExtension.lowercaseString isEqualToString:@"app"]) {
        return installError(@"目标路径应以 .app 结尾。");
    }
    BOOL inPlace = [source.path isEqualToString:destination.path];
    if (inPlace) {
        OSStatus status = registerApp(destination);
        return status == noErr ? 0 : installError([NSString stringWithFormat:@"注册失败（%d）。", (int)status]);
    }

    struct stat previous;
    BOOL replacing = lstat(destination.fileSystemRepresentation, &previous) == 0;
    if (!replacing && errno != ENOENT) return installError(fileError());
    if (replacing) {
        NSDictionary *old = S_ISDIR(previous.st_mode) ? readInfo(destination) : nil;
        if (![old[@"CFBundleIdentifier"] isEqualToString:identifier]) {
            return installError(@"目标位置已有其他项目，请选择 mdread 的安装位置。");
        }
        if ([version compare:old[@"CFBundleVersion"] ?: @"0" options:NSNumericSearch] == NSOrderedAscending) {
            return installError(@"目标位置已有更新版本的 mdread。");
        }
    }

    for (NSRunningApplication *app in [NSRunningApplication runningApplicationsWithBundleIdentifier:identifier]) {
        if (app.processIdentifier != getpid() && !app.terminated) {
            return installError([NSString stringWithFormat:@"请正常退出正在运行的 mdread 后再更新。\n%@",
                                 app.bundleURL.path ?: @""]);
        }
    }

    NSString *pattern = [parent.path stringByAppendingPathComponent:@".mdread-update.XXXXXX"];
    char *buffer = strdup(pattern.fileSystemRepresentation);
    if (!buffer) return installError(@"无法分配临时路径。");
    char *created = mkdtemp(buffer);
    int createError = errno;
    NSString *stagingPath = created ? [[NSFileManager defaultManager]
        stringWithFileSystemRepresentation:created length:strlen(created)] : nil;
    free(buffer);
    if (!stagingPath) {
        errno = createError;
        return installError(fileError());
    }

    NSFileManager *files = NSFileManager.defaultManager;
    NSURL *staging = [NSURL fileURLWithPath:stagingPath isDirectory:YES];
    NSURL *stagedApp = [staging URLByAppendingPathComponent:destination.lastPathComponent isDirectory:YES];
    BOOL keepStaging = NO;
    @try {
        NSError *error = nil;
        if (![files copyItemAtURL:source toURL:stagedApp error:&error]) return installError(error.localizedDescription);
        if (!verifyApp(stagedApp)) return installError(@"复制后的应用签名无法验证。");
        if (![files setAttributes:@{NSFileModificationDate: NSDate.date} ofItemAtPath:stagedApp.path error:&error]) {
            return installError(error.localizedDescription);
        }

        struct stat current;
        if (replacing && (lstat(destination.fileSystemRepresentation, &current) != 0 ||
            previous.st_dev != current.st_dev || previous.st_ino != current.st_ino)) {
            return installError(@"安装目标已变更，请重新运行更新。");
        }
        // Same-volume atomic replacement keeps the installed pathname present during an update.
        unsigned int flags = replacing ? RENAME_SWAP : RENAME_EXCL;
        if (renamex_np(stagedApp.fileSystemRepresentation, destination.fileSystemRepresentation, flags) != 0) {
            return installError(fileError());
        }

        OSStatus status = registerApp(destination);
        if (status == noErr) {
            unregisterUpdateSource(source);
            status = registerApp(destination);
        }
        if (status != noErr) {
            int rollback = renamex_np(destination.fileSystemRepresentation, stagedApp.fileSystemRepresentation, flags);
            if (rollback != 0) {
                keepStaging = YES;
                return installError([NSString stringWithFormat:@"注册失败（%d）。恢复所需的文件保存在 %@。", (int)status, stagingPath]);
            }
            if (replacing) registerApp(destination);
            return installError([NSString stringWithFormat:@"注册失败（%d），已撤销本次安装。", (int)status]);
        }
        printf("已安装并注册 mdread %s：%s\n", version.UTF8String, destination.path.fileSystemRepresentation);
        return 0;
    } @finally {
        if (!keepStaging) [files removeItemAtURL:staging error:nil];
    }
}
