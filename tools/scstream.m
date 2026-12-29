// ScreenCaptureKit high-FPS region capture helper (no SDK module required).
// Usage: scstream <displayID> <x> <y> <w> <h> <outW> <outH> <out.jpg> [seconds]
#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import <CoreImage/CoreImage.h>
#import <objc/message.h>
#import <objc/runtime.h>
#include <signal.h>
#include <dlfcn.h>

static volatile int gRunning = 1;
static void on_signal(int sig) { (void)sig; gRunning = 0; }

@interface SCDelegate : NSObject
@property (nonatomic, copy) NSString *outPath;
@property (nonatomic, strong) CIContext *ciContext;
@property (nonatomic, assign) uint64_t frameNo;
@property (nonatomic, assign) NSUInteger outW;
@property (nonatomic, assign) NSUInteger outH;
@end

@implementation SCDelegate
- (void)stream:(id)stream didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer ofType:(NSInteger)type {
  (void)stream; (void)type;
  CVPixelBufferRef pb = CMSampleBufferGetImageBuffer(sampleBuffer);
  if (!pb) return;
  CIImage *ci = [CIImage imageWithCVPixelBuffer:pb];
  if (!ci) return;
  NSData *data = [self.ciContext JPEGRepresentationOfImage:ci
                                              colorSpace:CGColorSpaceCreateDeviceRGB()
                                                 options:@{ (NSString *)kCGImageDestinationLossyCompressionQuality : @0.55 }];
  if (!data.length) return;
  uint64_t n = self.frameNo + 1;
  NSString *tmp = [self.outPath stringByAppendingFormat:@".%010llu.tmp", n];
  NSString *dst = [self.outPath stringByAppendingFormat:@".%010llu.jpg", n];
  if (![data writeToFile:tmp atomically:NO]) return;
  if (rename(tmp.fileSystemRepresentation, dst.fileSystemRepresentation) != 0) return;
  self.frameNo = n;
  NSString *seq = [NSString stringWithFormat:@"%llu %.6f\n", self.frameNo, [NSDate date].timeIntervalSince1970];
  [[seq dataUsingEncoding:NSUTF8StringEncoding] writeToFile:[self.outPath stringByAppendingString:@".seq"] atomically:NO];
  // 环形保留最近 900 帧；主进程按 seq 顺序读走后也会删除。
  if (self.frameNo % 30 == 0) {
    NSString *dir = [self.outPath stringByDeletingLastPathComponent];
    NSString *base = [self.outPath.lastPathComponent stringByAppendingString:@"."];
    NSArray *files = [[NSFileManager defaultManager] contentsOfDirectoryAtPath:dir error:nil];
    for (NSString *f in files) {
      if (![f hasPrefix:base]) continue;
      NSRange dot = [f rangeOfString:@"." options:NSBackwardsSearch];
      if (dot.location == NSNotFound) continue;
      NSString *s = [f substringWithRange:NSMakeRange(dot.location + 1, f.length - dot.location - 1)];
      if ([s isEqualToString:@"tmp"] || [s isEqualToString:@"seq"]) continue;
      unsigned long long seqNo = strtoull(s.UTF8String, NULL, 10);
      if (seqNo + 900 < self.frameNo) {
        [[NSFileManager defaultManager] removeItemAtPath:[dir stringByAppendingPathComponent:f] error:nil];
      }
    }
  }
  if (self.frameNo % 30 == 0) fprintf(stderr, "frames=%llu\n", self.frameNo);
}
- (void)stream:(id)stream didStopWithError:(NSError *)error {
  (void)stream;
  fprintf(stderr, "stream stopped: %s\n", error.localizedDescription.UTF8String ?: "");
  gRunning = 0;
}
@end

static id send_id(id obj, SEL sel) {
  return ((id (*)(id, SEL))objc_msgSend)(obj, sel);
}
static void send_void_id(id obj, SEL sel, id arg) {
  ((void (*)(id, SEL, id))objc_msgSend)(obj, sel, arg);
}

int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc < 9) {
      fprintf(stderr, "usage: scstream <displayID> <x> <y> <w> <h> <outW> <outH> <out.jpg> [seconds]\n");
      return 2;
    }
    uint32_t wantDisplay = (uint32_t)strtoul(argv[1], NULL, 10);
    CGFloat x = atof(argv[2]), y = atof(argv[3]), w = atof(argv[4]), h = atof(argv[5]);
    NSUInteger outW = (NSUInteger)strtoul(argv[6], NULL, 10);
    NSUInteger outH = (NSUInteger)strtoul(argv[7], NULL, 10);
    NSString *outPath = [NSString stringWithUTF8String:argv[8]];
    double seconds = argc > 9 ? atof(argv[9]) : 0;
    if (w < 1 || h < 1 || outW < 1 || outH < 1) return 2;

    signal(SIGTERM, on_signal); signal(SIGINT, on_signal);

    dlopen("/System/Library/Frameworks/ScreenCaptureKit.framework/ScreenCaptureKit", RTLD_LAZY);
    Class contentClass = NSClassFromString(@"SCShareableContent");
    Class filterClass = NSClassFromString(@"SCContentFilter");
    Class configClass = NSClassFromString(@"SCStreamConfiguration");
    Class streamClass = NSClassFromString(@"SCStream");
    if (!contentClass || !filterClass || !configClass || !streamClass) {
      fprintf(stderr, "ScreenCaptureKit classes unavailable\n");
      return 1;
    }

    __block id content = nil;
    __block NSError *contentErr = nil;
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    SEL getSel = NSSelectorFromString(@"getShareableContentExcludingDesktopWindows:onScreenWindowsOnly:completionHandler:");
    ((void (*)(id, SEL, BOOL, BOOL, id))objc_msgSend)(contentClass, getSel, NO, YES, ^(id c, NSError *e) {
      content = c; contentErr = e; dispatch_semaphore_signal(sem);
    });
    if (dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 8LL * NSEC_PER_SEC)) != 0 || !content) {
      fprintf(stderr, "getShareableContent failed: %s\n", contentErr.localizedDescription.UTF8String ?: "timeout");
      return 1;
    }

    NSArray *displays = [content valueForKey:@"displays"];
    id display = nil;
    for (id d in displays) {
      uint32_t did = [[d valueForKey:@"displayID"] unsignedIntValue];
      if (!wantDisplay || did == wantDisplay) { display = d; break; }
    }
    if (!display && displays.count) display = displays.firstObject;
    if (!display) { fprintf(stderr, "no display\n"); return 1; }

    id filter = ((id (*)(id, SEL, id, id))objc_msgSend)([filterClass alloc], NSSelectorFromString(@"initWithDisplay:excludingWindows:"), display, @[]);
    if (!filter) { fprintf(stderr, "filter init failed\n"); return 1; }

    id config = [configClass new];
    ((void (*)(id, SEL, NSUInteger))objc_msgSend)(config, NSSelectorFromString(@"setWidth:"), outW);
    ((void (*)(id, SEL, NSUInteger))objc_msgSend)(config, NSSelectorFromString(@"setHeight:"), outH);
    ((void (*)(id, SEL, CGRect))objc_msgSend)(config, NSSelectorFromString(@"setSourceRect:"), CGRectMake(x, y, w, h));
    ((void (*)(id, SEL, CGRect))objc_msgSend)(config, NSSelectorFromString(@"setDestinationRect:"), CGRectMake(0, 0, outW, outH));
    ((void (*)(id, SEL, uint32_t))objc_msgSend)(config, NSSelectorFromString(@"setPixelFormat:"), (uint32_t)'BGRA');
    ((void (*)(id, SEL, CMTime))objc_msgSend)(config, NSSelectorFromString(@"setMinimumFrameInterval:"), CMTimeMake(1, 60));
    ((void (*)(id, SEL, NSInteger))objc_msgSend)(config, NSSelectorFromString(@"setQueueDepth:"), (NSInteger)5);
    ((void (*)(id, SEL, BOOL))objc_msgSend)(config, NSSelectorFromString(@"setShowsCursor:"), NO);
    ((void (*)(id, SEL, BOOL))objc_msgSend)(config, NSSelectorFromString(@"setScalesToFit:"), NO);
    send_void_id(config, NSSelectorFromString(@"setColorSpaceName:"), (id)@"NSCalibratedRGBColorSpace");

    SCDelegate *delegate = [SCDelegate new];
    delegate.outPath = outPath;
    delegate.outW = outW;
    delegate.outH = outH;
    delegate.ciContext = [CIContext contextWithOptions:@{ kCIContextUseSoftwareRenderer : @NO }];

    id stream = ((id (*)(id, SEL, id, id, id))objc_msgSend)([streamClass alloc], NSSelectorFromString(@"initWithFilter:configuration:delegate:"), filter, config, delegate);
    if (!stream) { fprintf(stderr, "stream init failed\n"); return 1; }

    dispatch_queue_t sampleQueue = dispatch_queue_create("myshot.sck.samples", DISPATCH_QUEUE_SERIAL);
    NSError *addErr = nil;
    BOOL added = ((BOOL (*)(id, SEL, id, NSInteger, dispatch_queue_t, NSError **))objc_msgSend)(stream, NSSelectorFromString(@"addStreamOutput:type:sampleHandlerQueue:error:"), delegate, (NSInteger)0, sampleQueue, &addErr);
    if (!added) { fprintf(stderr, "addStreamOutput failed: %s\n", addErr.localizedDescription.UTF8String ?: ""); return 1; }

    dispatch_semaphore_t startSem = dispatch_semaphore_create(0);
    __block NSError *startErr = nil;
    ((void (*)(id, SEL, id))objc_msgSend)(stream, NSSelectorFromString(@"startCaptureWithCompletionHandler:"), ^(NSError *e) {
      startErr = e; dispatch_semaphore_signal(startSem);
    });
    if (dispatch_semaphore_wait(startSem, dispatch_time(DISPATCH_TIME_NOW, 8LL * NSEC_PER_SEC)) != 0 || startErr) {
      fprintf(stderr, "startCapture failed: %s\n", startErr.localizedDescription.UTF8String ?: "timeout");
      return 1;
    }

    NSDate *deadline = seconds > 0 ? [NSDate dateWithTimeIntervalSinceNow:seconds] : nil;
    while (gRunning) {
      @autoreleasepool {
        [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.1]];
        if (deadline && [deadline timeIntervalSinceNow] <= 0) break;
      }
    }

    dispatch_semaphore_t stopSem = dispatch_semaphore_create(0);
    ((void (*)(id, SEL, id))objc_msgSend)(stream, NSSelectorFromString(@"stopCaptureWithCompletionHandler:"), ^(NSError *e) { (void)e; dispatch_semaphore_signal(stopSem); });
    dispatch_semaphore_wait(stopSem, dispatch_time(DISPATCH_TIME_NOW, 2LL * NSEC_PER_SEC));
    return 0;
  }
}
