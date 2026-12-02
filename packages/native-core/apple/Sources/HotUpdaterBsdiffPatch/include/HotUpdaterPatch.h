#pragma once

#ifdef __cplusplus
extern "C" {
#endif

// Returns 1 on success. On failure, error receives a static diagnostic when provided.
int HotUpdaterApplyPatch(const char *patchPath, const char *basePath,
                         const char *outputPath, const char **error);

#ifdef __cplusplus
}
#endif
