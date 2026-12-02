# Preserve the Brotli decoder and its embedded static dictionary
# (DictionaryData). R8 otherwise strips the dictionary's static init, causing
# per-file Brotli decompression to fail at runtime with:
#   java.io.IOException: Brotli stream decoding failed
#   Caused by: brotli dictionary is not set
-keep class com.hotupdater.vendor.brotli.** { *; }

# JNI resolves this class and its native methods by name.
-keep class com.hotupdater.RuntimeCrashMonitor { native <methods>; }
