#include <jni.h>
#include "HotUpdaterCrashMarker.h"

JNIEXPORT jint JNICALL Java_com_hotupdater_RuntimeCrashMonitor_registerPaths(
    JNIEnv *env, jobject self, jstring candidate, jstring marker) {
    (void)self;
    const char *a = (*env)->GetStringUTFChars(env, candidate, NULL);
    if (!a) return -1;
    const char *b = (*env)->GetStringUTFChars(env, marker, NULL);
    int slot = b ? hu_crash_watch_register(a, b) : -1;
    if (b) (*env)->ReleaseStringUTFChars(env, marker, b);
    (*env)->ReleaseStringUTFChars(env, candidate, a);
    return slot;
}
JNIEXPORT void JNICALL Java_com_hotupdater_RuntimeCrashMonitor_arm(JNIEnv *env, jobject self, jint slot) {
    hu_crash_watch_arm(slot);
}
JNIEXPORT void JNICALL Java_com_hotupdater_RuntimeCrashMonitor_disarm(JNIEnv *env, jobject self, jint slot) {
    hu_crash_watch_disarm(slot);
}
JNIEXPORT void JNICALL Java_com_hotupdater_RuntimeCrashMonitor_onUncaught(JNIEnv *env, jobject self) {
    hu_crash_watch_uncaught();
}
