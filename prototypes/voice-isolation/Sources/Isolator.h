#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
// Instance per call. All methods run serially, away from the audio render thread.
@interface Isolator : NSObject
- (nullable instancetype)initWithModels:(NSString *)directory error:(NSError **)error;
- (nullable NSData *)enroll:(NSData *)pcm error:(NSError **)error;
- (nullable NSData *)process:(NSData *)pcm profile:(NSData *)profile error:(NSError **)error;
@end
NS_ASSUME_NONNULL_END
