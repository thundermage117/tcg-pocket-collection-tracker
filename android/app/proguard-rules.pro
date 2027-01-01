# R8 / ProGuard rules for release builds of TCG Pocket Scanner.

# Keep Kotlin metadata/coroutines safe
-dontwarn kotlin.**
-dontwarn kotlinx.coroutines.**

# OkHttp / Okio optional dependencies
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# Preserve source line numbers for readable crash diagnostics
-keepattributes SourceFile,LineNumberTable
