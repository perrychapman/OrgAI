#import <Metal/Metal.h>

// Virtual macOS guests can have a Metal device without the SIMD matrix
// operations GGML needs for this checkpoint. Choose once, before inference.
bool studioMetalAvailable() {
    @autoreleasepool {
        id<MTLDevice> device = MTLCreateSystemDefaultDevice();
        return device != nil && [device supportsFamily:MTLGPUFamilyApple7];
    }
}
