package com.hotupdater

import android.content.ContextWrapper
import android.content.pm.ApplicationInfo
import android.content.res.Resources
import android.util.TypedValue
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class BuiltInAssetResolverTest {
    @get:Rule
    val temporaryFolder = TemporaryFolder()

    /** The APK is replaced while in use: only one that stays open still reads its first contents. */
    @Test
    fun `a batch keeps each APK it opened until its end`() {
        val base = writeApk("base.apk", "classes.dex" to "")
        val split = writeApk("split.apk", "res/a.png" to "first", "res/b.png" to "first")
        val resolver = createResolver(base, split)

        resolver.beginBatch()
        assertEquals("first", resolver.read("raw/a.png"))
        writeApk("split.apk", "res/a.png" to "second", "res/b.png" to "second")
        assertEquals("first", resolver.read("raw/b.png"))
        resolver.endBatch()

        assertEquals("second", resolver.read("raw/b.png"))
        // Outside a batch, each read opens the APK itself.
        writeApk("split.apk", "res/b.png" to "third")
        assertEquals("third", resolver.read("raw/b.png"))
    }

    private fun BuiltInAssetResolver.read(assetPath: String): String? = readAsset(assetPath)?.toString(Charsets.UTF_8)

    /** Moves a new file into place, so an APK that is open keeps its contents. */
    private fun writeApk(
        name: String,
        vararg entries: Pair<String, String>,
    ): File {
        val written = temporaryFolder.newFile()
        ZipOutputStream(written.outputStream()).use { zip ->
            for ((path, content) in entries) {
                zip.putNextEntry(ZipEntry(path))
                zip.write(content.toByteArray())
            }
        }
        val apk = File(temporaryFolder.root, name)
        Files.move(written.toPath(), apk.toPath(), REPLACE_EXISTING)
        return apk
    }

    /** Resolves `raw/<name>` to the entry `res/<name>.png` of whichever APK has it. */
    private fun createResolver(
        base: File,
        vararg splits: File,
    ): BuiltInAssetResolver {
        val names = mutableListOf<String>()

        @Suppress("DEPRECATION")
        val resources =
            object : Resources(null, null, null) {
                override fun getIdentifier(
                    name: String,
                    defType: String?,
                    defPackage: String?,
                ): Int {
                    names += name
                    return names.size
                }

                override fun getValue(
                    id: Int,
                    outValue: TypedValue,
                    resolveRefs: Boolean,
                ) {
                    outValue.string = "res/${names[id - 1]}.png"
                }
            }
        val context =
            object : ContextWrapper(null) {
                override fun getPackageName(): String = "com.example.app"

                override fun getResources(): Resources = resources

                override fun getApplicationInfo(): ApplicationInfo =
                    ApplicationInfo().apply {
                        sourceDir = base.path
                        splitSourceDirs = splits.map { it.path }.toTypedArray()
                    }
            }
        return AndroidBuiltInAssetResolver(
            context = context,
            cacheFile = File(temporaryFolder.root, "index.json"),
            embeddedBundleAsset = "index.android.bundle",
            artifactEntryPath = "index.android.bundle",
            alternateResourceType = { _, _ -> null },
        )
    }
}
