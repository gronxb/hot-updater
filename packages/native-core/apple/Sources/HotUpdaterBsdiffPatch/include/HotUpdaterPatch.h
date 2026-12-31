#pragma once

#ifdef __cplusplus
extern "C" {
#endif

// Returns 1 on success. On failure, error receives a static diagnostic when provided.
int HotUpdaterApplyPatch(const char *patchPath, const char *basePath,
                         const char *outputPath, const char **error);

// Same as HotUpdaterApplyPatch, for a patch whose blocks are compressed with
// Brotli instead of bzip2.
int HotUpdaterApplyBrotliPatch(const char *patchPath, const char *basePath,
                               const char *outputPath, const char **error);

#ifdef __cplusplus
}
#endif
