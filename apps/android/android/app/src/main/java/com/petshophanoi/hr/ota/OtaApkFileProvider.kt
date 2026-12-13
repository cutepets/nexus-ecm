package com.petshophanoi.hr.ota

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/**
 * Lightweight zero-dependency ContentProvider that securely serves only downloaded OTA APK
 * files from `filesDir/ota/` to the Android package installer.
 */
class OtaApkFileProvider : ContentProvider() {
    companion object {
        fun buildUri(context: Context, fileName: String): Uri {
            val safeName = File(fileName).name
            return Uri.parse("content://${context.packageName}.ota.provider/ota/$safeName")
        }
    }

    override fun onCreate(): Boolean = true

    override fun getType(uri: Uri): String = "application/vnd.android.package-archive"

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?
    ): Cursor? {
        val file = resolveFile(uri) ?: return null
        val cols = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val cursor = MatrixCursor(cols, 1)
        val row = Array<Any?>(cols.size) { idx ->
            when (cols[idx]) {
                OpenableColumns.DISPLAY_NAME -> file.name
                OpenableColumns.SIZE -> file.length()
                else -> null
            }
        }
        cursor.addRow(row)
        return cursor
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val file = resolveFile(uri) ?: throw FileNotFoundException("OTA APK not found")
        if (!file.exists()) throw FileNotFoundException("OTA APK missing")
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0

    private fun resolveFile(uri: Uri): File? {
        val ctx = context ?: return null
        val segment = uri.lastPathSegment ?: return null
        if (!segment.endsWith(".apk", ignoreCase = true)) return null
        val safeName = File(segment).name
        val otaDir = File(ctx.filesDir, "ota").canonicalFile
        val target = File(otaDir, safeName).canonicalFile
        if (!target.path.startsWith(otaDir.path + File.separator)) return null
        return target
    }
}
