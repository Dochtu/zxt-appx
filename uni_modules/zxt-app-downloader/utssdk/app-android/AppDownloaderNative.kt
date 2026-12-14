package uts.sdk.modules.zxtAppDownloader

import android.app.DownloadManager
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Environment
import org.json.JSONObject
import java.io.File

object AppDownloaderNative {
    private const val PREF_NAME = "zxt_app_downloader"
    private const val KEY_TASK_ID = "task_id"
    private const val KEY_URL = "download_url"
    private const val KEY_FILE_PATH = "file_path"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)

    private fun downloadManager(context: Context): DownloadManager? =
        context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager

    private fun sanitizeFileName(raw: String): String {
        val cleaned = raw.trim().replace(Regex("[^A-Za-z0-9._-]"), "_")
        if (cleaned.isBlank()) return "zxt-update.apk"
        return if (cleaned.lowercase().endsWith(".apk")) cleaned else "$cleaned.apk"
    }

    private fun jsonError(status: String, message: String): String {
        val obj = JSONObject()
        obj.put("ok", false)
        obj.put("taskId", "")
        obj.put("status", status)
        obj.put("progress", 0)
        obj.put("downloadedBytes", 0L)
        obj.put("totalBytes", 0L)
        obj.put("filePath", "")
        obj.put("message", message)
        return obj.toString()
    }

    private fun mapFailureReason(reason: Int): String {
        return when (reason) {
            DownloadManager.ERROR_INSUFFICIENT_SPACE -> "设备存储空间不足，请清理后重试"
            DownloadManager.ERROR_HTTP_DATA_ERROR,
            DownloadManager.ERROR_UNHANDLED_HTTP_CODE -> "下载服务响应异常，请重试或复制链接到浏览器下载"
            DownloadManager.ERROR_CANNOT_RESUME -> "下载中断且无法续传，请重试"
            DownloadManager.ERROR_FILE_ERROR,
            DownloadManager.ERROR_FILE_ALREADY_EXISTS -> "本地安装包写入失败，请重试"
            DownloadManager.ERROR_TOO_MANY_REDIRECTS -> "下载链接重定向次数过多，请复制链接到浏览器下载"
            else -> {
                if (reason >= 400 && reason < 600) {
                    "安装包下载失败（HTTP $reason），请重试或复制链接到浏览器下载"
                } else {
                    "后台下载失败，请重试或复制链接到浏览器下载"
                }
            }
        }
    }

    private fun saveTask(context: Context, taskId: Long, url: String, filePath: String) {
        prefs(context).edit()
            .putString(KEY_TASK_ID, taskId.toString())
            .putString(KEY_URL, url)
            .putString(KEY_FILE_PATH, filePath)
            .apply()
    }

    private fun clearTaskPrefs(context: Context) {
        prefs(context).edit().clear().apply()
    }

    @Synchronized
    fun start(
        context: Context?,
        url: String,
        title: String,
        description: String,
        fileName: String
    ): String {
        if (context == null) {
            return jsonError("error", "应用上下文未就绪")
        }
        val trimmedUrl = url.trim()
        if (!trimmedUrl.startsWith("http://", ignoreCase = true) &&
            !trimmedUrl.startsWith("https://", ignoreCase = true)
        ) {
            return jsonError("error", "更新包地址无效")
        }

        return try {
            val dm = downloadManager(context) ?: return jsonError("error", "系统下载服务不可用")
            val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                ?: return jsonError("error", "应用下载目录不可用")
            if (!dir.exists()) {
                dir.mkdirs()
            }

            val safeName = sanitizeFileName(fileName)
            val targetFile = File(dir, safeName)
            if (targetFile.exists()) {
                targetFile.delete()
            }

            val previousId = prefs(context).getString(KEY_TASK_ID, "").orEmpty().toLongOrNull()
            if (previousId != null && previousId > 0L) {
                try {
                    dm.remove(previousId)
                } catch (_: Exception) {
                }
            }

            val request = DownloadManager.Request(Uri.parse(trimmedUrl))
            request.setTitle(if (title.isBlank()) "智巡通更新" else title)
            request.setDescription(if (description.isBlank()) "正在后台下载新版本安装包" else description)
            request.setMimeType("application/vnd.android.package-archive")
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            request.setAllowedOverMetered(true)
            request.setAllowedOverRoaming(true)
            request.setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, safeName)

            val taskId = dm.enqueue(request)
            val absPath = targetFile.absolutePath
            saveTask(context, taskId, trimmedUrl, absPath)

            val obj = JSONObject()
            obj.put("ok", true)
            obj.put("taskId", taskId.toString())
            obj.put("filePath", absPath)
            obj.put("message", "")
            obj.toString()
        } catch (e: Exception) {
            jsonError("error", e.message ?: "发起系统后台下载失败")
        }
    }

    @Synchronized
    fun query(context: Context?, taskIdStr: String): String {
        if (context == null) {
            return jsonError("missing", "应用上下文未就绪")
        }
        val taskId = taskIdStr.trim().toLongOrNull()
        if (taskId == null || taskId <= 0L) {
            return jsonError("missing", "无效的下载任务编号")
        }

        val dm = downloadManager(context) ?: return jsonError("missing", "系统下载服务不可用")
        var cursor: Cursor? = null
        return try {
            cursor = dm.query(DownloadManager.Query().setFilterById(taskId))
            if (cursor == null || !cursor.moveToFirst()) {
                return jsonError("missing", "下载任务不存在或已被清除")
            }

            val statusInt = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
            val downloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)).coerceAtLeast(0L)
            val total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
            val localUriIdx = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)
            val localUri = if (localUriIdx >= 0) cursor.getString(localUriIdx).orEmpty() else ""
            val reasonIdx = cursor.getColumnIndex(DownloadManager.COLUMN_REASON)
            val reason = if (reasonIdx >= 0) cursor.getInt(reasonIdx) else 0

            var resolvedPath = ""
            if (localUri.startsWith("file://")) {
                resolvedPath = Uri.parse(localUri).path.orEmpty()
            }
            if (resolvedPath.isBlank()) {
                val savedId = prefs(context).getString(KEY_TASK_ID, "").orEmpty()
                if (savedId == taskIdStr.trim()) {
                    resolvedPath = prefs(context).getString(KEY_FILE_PATH, "").orEmpty()
                }
            }

            var statusName = when (statusInt) {
                DownloadManager.STATUS_PENDING -> "pending"
                DownloadManager.STATUS_RUNNING -> "running"
                DownloadManager.STATUS_PAUSED -> "paused"
                DownloadManager.STATUS_SUCCESSFUL -> "completed"
                DownloadManager.STATUS_FAILED -> "failed"
                else -> "running"
            }

            var message = ""
            if (statusName == "failed") {
                message = mapFailureReason(reason)
            } else if (statusName == "completed") {
                if (resolvedPath.isBlank() || !File(resolvedPath).exists()) {
                    statusName = "failed"
                    message = "下载文件已失效，请重新下载"
                }
            }

            val safeTotal = if (total > 0L) total else 0L
            val progress = when {
                statusName == "completed" -> 100
                safeTotal > 0L -> ((downloaded * 100L) / safeTotal).toInt().coerceIn(0, 100)
                else -> 0
            }

            val obj = JSONObject()
            obj.put("ok", statusName != "failed")
            obj.put("taskId", taskId.toString())
            obj.put("status", statusName)
            obj.put("progress", progress)
            obj.put("downloadedBytes", downloaded)
            obj.put("totalBytes", safeTotal)
            obj.put("filePath", resolvedPath)
            obj.put("message", message)
            obj.toString()
        } catch (e: Exception) {
            jsonError("failed", e.message ?: "查询下载状态失败")
        } finally {
            try {
                cursor?.close()
            } catch (_: Exception) {
            }
        }
    }

    @Synchronized
    fun cancel(context: Context?, taskIdStr: String): Boolean {
        if (context == null) return false
        return try {
            val taskId = taskIdStr.trim().toLongOrNull()
            if (taskId != null && taskId > 0L) {
                downloadManager(context)?.remove(taskId)
            }
            clearTaskPrefs(context)
            true
        } catch (_: Exception) {
            false
        }
    }

    @Synchronized
    fun getSaved(context: Context?): String {
        val obj = JSONObject()
        if (context == null) {
            obj.put("taskId", "")
            obj.put("url", "")
            obj.put("filePath", "")
            return obj.toString()
        }
        val p = prefs(context)
        obj.put("taskId", p.getString(KEY_TASK_ID, "").orEmpty())
        obj.put("url", p.getString(KEY_URL, "").orEmpty())
        obj.put("filePath", p.getString(KEY_FILE_PATH, "").orEmpty())
        return obj.toString()
    }

    @Synchronized
    fun clearSaved(context: Context?): Boolean {
        if (context == null) return false
        clearTaskPrefs(context)
        return true
    }
}
