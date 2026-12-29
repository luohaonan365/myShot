// Global scroll-wheel direction monitor for long-screenshot capture.
// Usage: scrollmon <out.log>
#import <Foundation/Foundation.h>
#import <ApplicationServices/ApplicationServices.h>
static FILE *gOut = NULL;
static CGEventRef onEvent(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void *ctx) {
  (void)proxy; (void)ctx;
  if (type == kCGEventScrollWheel && gOut) {
    int64_t d = CGEventGetIntegerValueField(event, kCGScrollWheelEventDeltaAxis1);
    int64_t f = CGEventGetIntegerValueField(event, kCGScrollWheelEventFixedPtDeltaAxis1);
    if (d != 0 || f != 0) {
      fprintf(gOut, "%.6f %lld %lld\n", [[NSDate date] timeIntervalSince1970],
              (long long)d, (long long)f);
      fflush(gOut);
    }
  }
  return event;
}
int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc < 2) return 2;
    gOut = fopen(argv[1], "a");
    if (!gOut) return 2;
    CFMachPortRef tap = CGEventTapCreate(kCGHIDEventTap, kCGHeadInsertEventTap,
                                         kCGEventTapOptionListenOnly,
                                         1 << kCGEventScrollWheel, onEvent, NULL);
    if (!tap) { fprintf(stderr, "event tap unavailable\n"); return 3; }
    CFRunLoopSourceRef src = CFMachPortCreateRunLoopSource(NULL, tap, 0);
    CFRunLoopAddSource(CFRunLoopGetCurrent(), src, kCFRunLoopCommonModes);
    CGEventTapEnable(tap, true);
    while (1) CFRunLoopRunInMode(kCFRunLoopDefaultMode, 1.0, false);
  }
}
