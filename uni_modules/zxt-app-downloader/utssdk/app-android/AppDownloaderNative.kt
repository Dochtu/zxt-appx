package uts.sdk.modules.zxtAppDownloader

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

object AppDownloaderNative {
    private const val PREF_NAME = "zxt_app_downloader"
    private const val KEY_TASK_ID = "task_id"
    private const val KEY_URL = "download_url"
    private const val KEY_FILE_PATH = "file_path"

    private const val CHANNEL_ID = "zxt_app_update"
    private const val CHANNEL_NAME = "应用更新下载"
    private const val NOTIFICATION_ID = 20261214
    private const val THREAD_COUNT = 4
    private const val MIN_MULTITHREAD_BYTES = 2L * 1024L * 1024L
    private const val BUFFER_SIZE = 256 * 1024
    private const val CONNECT_TIMEOUT_MS = 10_000
    private const val READ_TIMEOUT_MS = 30_000
    private const val MAX_REDIRECTS = 5
    private const val NOTIFY_INTERVAL_MS = 400L

    private class DownloadJob(
        val taskId: String,
        val url: String,
        val title: String,
        val filePath: String,
        val partFilePath: String
    ) {
        val status = AtomicReference("running")
        val downloadedBytes = AtomicLong(0L)
        val totalBytes = AtomicLong(0L)
        val speedBytesPerSec = AtomicLong(0L)
        val cancelled = AtomicBoolean(false)
        val message = AtomicReference("")

        @Volatile
        var executor = Executors.newSingleThreadExecutor()

        @Volatile
        var lastSampleTimeMs = System.currentTimeMillis()

        @Volatile
        var lastSampleBytes = 0L

        @Volatile
        var lastNotifyMs = 0L
    }

    @Volatile
    private var activeJob: DownloadJob? = null
    private val taskSeq = AtomicLong(System.currentTimeMillis())

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)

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
        obj.put("speedBytesPerSec", 0L)
        obj.put("filePath", "")
        obj.put("message", message)
        return obj.toString()
    }

    private fun buildStatusJson(
        ok: Boolean,
        taskId: String,
        status: String,
        downloaded: Long,
        total: Long,
        speedBytesPerSec: Long,
        filePath: String,
        message: String
    ): String {
        val safeTotal = if (total > 0L) total else 0L
        val progress = when {
            status == "completed" -> 100
            safeTotal > 0L -> ((downloaded * 100L) / safeTotal).toInt().coerceIn(0, 100)
            else -> 0
        }
        val obj = JSONObject()
        obj.put("ok", ok)
        obj.put("taskId", taskId)
        obj.put("status", status)
        obj.put("progress", progress)
        obj.put("downloadedBytes", downloaded)
        obj.put("totalBytes", safeTotal)
        obj.put("speedBytesPerSec", if (status == "running") speedBytesPerSec else 0L)
        obj.put("filePath", filePath)
        obj.put("message", message)
        return obj.toString()
    }

    private fun saveTask(context: Context, taskId: String, url: String, filePath: String) {
        prefs(context).edit()
            .putString(KEY_TASK_ID, taskId)
            .putString(KEY_URL, url)
            .putString(KEY_FILE_PATH, filePath)
            .apply()
    }

    private fun clearTaskPrefs(context: Context) {
        prefs(context).edit().clear().apply()
    }

    private fun ensureNotificationChannel(context: Context, nm: NotificationManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val existing = nm.getNotificationChannel(CHANNEL_ID)
            if (existing == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_LOW
                )
                channel.setShowBadge(false)
                nm.createNotificationChannel(channel)
            }
        }
    }

    private fun postNotification(
        context: Context,
        title: String,
        text: String,
        progress: Int,
        indeterminate: Boolean,
        ongoing: Boolean
    ) {
        try {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return
            ensureNotificationChannel(context, nm)
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(context, CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(context)
            }
            val iconRes = if (ongoing) {
                android.R.drawable.stat_sys_download
            } else {
                android.R.drawable.stat_sys_download_done
            }
            builder.setSmallIcon(iconRes)
                .setContentTitle(title)
                .setContentText(text)
                .setOngoing(ongoing)
                .setOnlyAlertOnce(true)
                .setAutoCancel(!ongoing)
            if (ongoing) {
                builder.setProgress(100, progress.coerceIn(0, 100), indeterminate)
            } else {
                builder.setProgress(0, 0, false)
            }
            nm.notify(NOTIFICATION_ID, builder.build())
        } catch (_: Exception) {
            // Android 13+ 未授予通知权限时静默忽略，绝不阻断实际下载
        }
    }

    private fun cancelNotification(context: Context) {
        try {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            nm?.cancel(NOTIFICATION_ID)
        } catch (_: Exception) {
        }
    }

    private fun openConnectionFollowingRedirects(
        urlStr: String,
        rangeHeader: String?
    ): HttpURLConnection {
        var currentUrl = urlStr
        var redirects = 0
        while (true) {
            val conn = URL(currentUrl).openConnection() as HttpURLConnection
            conn.instanceFollowRedirects = false
            conn.requestMethod = "GET"
            conn.connectTimeout = CONNECT_TIMEOUT_MS
            conn.readTimeout = READ_TIMEOUT_MS
            conn.useCaches = false
            conn.setRequestProperty("Accept-Encoding", "identity")
            conn.setRequestProperty("Connection", "keep-alive")
            conn.setRequestProperty("User-Agent", "ZXT-App-Updater/1.1")
            if (!rangeHeader.isNullOrBlank()) {
                conn.setRequestProperty("Range", rangeHeader)
            }
            val code = conn.responseCode
            if (code == HttpURLConnection.HTTP_MOVED_PERM ||
                code == HttpURLConnection.HTTP_MOVED_TEMP ||
                code == HttpURLConnection.HTTP_SEE_OTHER ||
                code == 307 ||
                code == 308
            ) {
                val location = conn.getHeaderField("Location").orEmpty().trim()
                conn.disconnect()
                if (location.isBlank() || redirects >= MAX_REDIRECTS) {
                    throw IllegalStateException("下载链接跳转异常（HTTP $code）")
                }
                currentUrl = URL(URL(currentUrl), location).toString()
                redirects++
                continue
            }
            return conn
        }
    }

    private data class ProbeResult(
        val finalUrl: String,
        val supportsRange: Boolean,
        val totalBytes: Long
    )

    private fun parseContentRangeTotal(header: String?): Long {
        if (header.isNullOrBlank()) return -1L
        val slashIdx = header.lastIndexOf('/')
        if (slashIdx < 0 || slashIdx + 1 >= header.length) return -1L
        val raw = header.substring(slashIdx + 1).trim()
        return raw.toLongOrNull() ?: -1L
    }

    private fun probeRemoteFile(urlStr: String): ProbeResult {
        var conn: HttpURLConnection? = null
        return try {
            conn = openConnectionFollowingRedirects(urlStr, "bytes=0-0")
            val code = conn.responseCode
            val resolvedUrl = conn.url?.toString() ?: urlStr
            if (code == 206) {
                val total = parseContentRangeTotal(conn.getHeaderField("Content-Range"))
                ProbeResult(resolvedUrl, total > 0L, total)
            } else if (code in 200..299) {
                val len = conn.contentLengthLongCompat()
                ProbeResult(resolvedUrl, false, len)
            } else {
                throw IllegalStateException("安装包下载失败（HTTP $code），请重试或复制链接到浏览器下载")
            }
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    private fun HttpURLConnection.contentLengthLongCompat(): Long {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            contentLengthLong
        } else {
            getHeaderField("Content-Length")?.toLongOrNull() ?: contentLength.toLong()
        }
    }

    private fun maybeUpdateMetricsAndNotify(context: Context, job: DownloadJob, forceNotify: Boolean = false) {
        synchronized(job) {
            val now = System.currentTimeMillis()
            val downloaded = job.downloadedBytes.get()
            val elapsedMs = now - job.lastSampleTimeMs
            if (elapsedMs >= NOTIFY_INTERVAL_MS || forceNotify) {
                if (elapsedMs > 0L) {
                    val deltaBytes = (downloaded - job.lastSampleBytes).coerceAtLeast(0L)
                    val instantSpeed = (deltaBytes * 1000L) / elapsedMs
                    job.speedBytesPerSec.set(instantSpeed)
                    job.lastSampleTimeMs = now
                    job.lastSampleBytes = downloaded
                }
                if (now - job.lastNotifyMs >= NOTIFY_INTERVAL_MS || forceNotify) {
                    job.lastNotifyMs = now
                    val total = job.totalBytes.get()
                    val progress = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 100) else 0
                    val text = if (total > 0L) "已下载 $progress%" else "正在下载安装包..."
                    postNotification(context, job.title, text, progress, total <= 0L, true)
                }
            }
        }
    }

    private fun downloadChunk(
        context: Context,
        job: DownloadJob,
        url: String,
        partFile: File,
        startOffset: Long,
        endOffset: Long
    ) {
        var currentOffset = startOffset
        var attempt = 0
        while (attempt < 2) {
            if (job.cancelled.get()) return
            var conn: HttpURLConnection? = null
            var input: InputStream? = null
            var raf: RandomAccessFile? = null
            try {
                conn = openConnectionFollowingRedirects(url, "bytes=$currentOffset-$endOffset")
                val code = conn.responseCode
                if (code != 206 && !(currentOffset == 0L && code in 200..299)) {
                    throw IllegalStateException("分片下载失败（HTTP $code）")
                }
                input = conn.inputStream
                raf = RandomAccessFile(partFile, "rw")
                raf.seek(currentOffset)
                val buffer = ByteArray(BUFFER_SIZE)
                var remaining = endOffset - currentOffset + 1L
                while (remaining > 0L && !job.cancelled.get()) {
                    val toRead = minOf(buffer.size.toLong(), remaining).toInt()
                    val read = input.read(buffer, 0, toRead)
                    if (read <= 0) break
                    raf.write(buffer, 0, read)
                    currentOffset += read.toLong()
                    remaining -= read.toLong()
                    job.downloadedBytes.addAndGet(read.toLong())
                    maybeUpdateMetricsAndNotify(context, job)
                }
                if (remaining <= 0L || job.cancelled.get()) {
                    return
                }
                throw IllegalStateException("分片连接提前中断")
            } catch (e: Exception) {
                if (job.cancelled.get()) return
                attempt++
                if (attempt >= 2) throw e
            } finally {
                try { input?.close() } catch (_: Exception) {}
                try { raf?.close() } catch (_: Exception) {}
                try { conn?.disconnect() } catch (_: Exception) {}
            }
        }
    }

    private fun downloadSingleStream(
        context: Context,
        job: DownloadJob,
        url: String,
        partFile: File
    ) {
        var conn: HttpURLConnection? = null
        var input: InputStream? = null
        var raf: RandomAccessFile? = null
        try {
            conn = openConnectionFollowingRedirects(url, null)
            val code = conn.responseCode
            if (code !in 200..299) {
                throw IllegalStateException("安装包下载失败（HTTP $code），请重试或复制链接到浏览器下载")
            }
            val len = conn.contentLengthLongCompat()
            if (len > 0L) {
                job.totalBytes.set(len)
            }
            input = conn.inputStream
            raf = RandomAccessFile(partFile, "rw")
            raf.setLength(0L)
            val buffer = ByteArray(BUFFER_SIZE)
            while (!job.cancelled.get()) {
                val read = input.read(buffer)
                if (read <= 0) break
                raf.write(buffer, 0, read)
                job.downloadedBytes.addAndGet(read.toLong())
                maybeUpdateMetricsAndNotify(context, job)
            }
        } finally {
            try { input?.close() } catch (_: Exception) {}
            try { raf?.close() } catch (_: Exception) {}
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }

    private fun executeJob(context: Context, job: DownloadJob) {
        val partFile = File(job.partFilePath)
        val finalFile = File(job.filePath)
        var wakeLock: PowerManager.WakeLock? = null
        val pool = Executors.newFixedThreadPool(THREAD_COUNT)
        job.executor = pool

        try {
            try {
                val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
                wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "zxt:app-update-download")
                wakeLock?.acquire(10 * 60 * 1000L)
            } catch (_: Exception) {
            }

            postNotification(context, job.title, "正在连接下载服务器...", 0, true, true)

            val probe = probeRemoteFile(job.url)
            if (job.cancelled.get()) return

            if (probe.totalBytes > 0L) {
                job.totalBytes.set(probe.totalBytes)
            }

            if (probe.supportsRange && probe.totalBytes >= MIN_MULTITHREAD_BYTES) {
                RandomAccessFile(partFile, "rw").use { raf ->
                    raf.setLength(probe.totalBytes)
                }
                val chunkSize = probe.totalBytes / THREAD_COUNT
                val futures = ArrayList<Future<Unit>>(THREAD_COUNT)
                for (i in 0 until THREAD_COUNT) {
                    val start = i.toLong() * chunkSize
                    val end = if (i == THREAD_COUNT - 1) {
                        probe.totalBytes - 1L
                    } else {
                        start + chunkSize - 1L
                    }
                    futures.add(pool.submit(Callable<Unit> {
                        downloadChunk(context, job, probe.finalUrl, partFile, start, end)
                    }))
                }
                for (f in futures) {
                    f.get()
                }
            } else {
                downloadSingleStream(context, job, probe.finalUrl, partFile)
            }

            if (job.cancelled.get()) return

            val expected = job.totalBytes.get()
            if (expected > 0L && partFile.length() != expected) {
                throw IllegalStateException("安装包大小校验不完整，请重试下载")
            }

            if (finalFile.exists()) {
                finalFile.delete()
            }
            if (!partFile.renameTo(finalFile)) {
                throw IllegalStateException("保存安装包文件失败，请重试")
            }

            saveTask(context, job.taskId, job.url, job.filePath)
            job.speedBytesPerSec.set(0L)
            job.status.set("completed")
            postNotification(context, job.title, "下载完成，返回应用即可安装", 100, false, false)
        } catch (e: Exception) {
            if (!job.cancelled.get()) {
                job.speedBytesPerSec.set(0L)
                val msg = e.cause?.message ?: e.message ?: "后台下载失败，请重试或复制链接到浏览器下载"
                job.message.set(msg)
                job.status.set("failed")
                cancelNotification(context)
            }
            try {
                if (partFile.exists()) partFile.delete()
            } catch (_: Exception) {
            }
        } finally {
            try {
                pool.shutdownNow()
            } catch (_: Exception) {
            }
            try {
                if (wakeLock?.isHeld == true) {
                    wakeLock.release()
                }
            } catch (_: Exception) {
            }
        }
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
        val appCtx = context.applicationContext ?: context
        val trimmedUrl = url.trim()
        if (!trimmedUrl.startsWith("http://", ignoreCase = true) &&
            !trimmedUrl.startsWith("https://", ignoreCase = true)
        ) {
            return jsonError("error", "更新包地址无效")
        }

        return try {
            val dir = appCtx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                ?: return jsonError("error", "应用下载目录不可用")
            if (!dir.exists()) {
                dir.mkdirs()
            }

            activeJob?.let { prev ->
                prev.cancelled.set(true)
                prev.status.set("cancelled")
                try { prev.executor.shutdownNow() } catch (_: Exception) {}
                try { File(prev.partFilePath).delete() } catch (_: Exception) {}
            }
            activeJob = null
            cancelNotification(appCtx)

            val safeName = sanitizeFileName(fileName)
            val finalFile = File(dir, safeName)
            val partFile = File(dir, "$safeName.part")
            if (finalFile.exists()) finalFile.delete()
            if (partFile.exists()) partFile.delete()
            clearTaskPrefs(appCtx)

            val taskId = taskSeq.incrementAndGet().toString()
            val safeTitle = if (title.isBlank()) "智巡通更新" else title
            val job = DownloadJob(
                taskId = taskId,
                url = trimmedUrl,
                title = safeTitle,
                filePath = finalFile.absolutePath,
                partFilePath = partFile.absolutePath
            )
            activeJob = job

            val runner = Thread({
                executeJob(appCtx, job)
            }, "zxt-apk-download-$taskId")
            runner.isDaemon = true
            runner.start()

            val obj = JSONObject()
            obj.put("ok", true)
            obj.put("taskId", taskId)
            obj.put("filePath", finalFile.absolutePath)
            obj.put("message", "")
            obj.toString()
        } catch (e: Exception) {
            jsonError("error", e.message ?: "发起多线程后台下载失败")
        }
    }

    @Synchronized
    fun query(context: Context?, taskIdStr: String): String {
        if (context == null) {
            return jsonError("missing", "应用上下文未就绪")
        }
        val appCtx = context.applicationContext ?: context
        val targetId = taskIdStr.trim()
        if (targetId.isBlank()) {
            return jsonError("missing", "无效的下载任务编号")
        }

        val job = activeJob
        if (job != null && job.taskId == targetId) {
            val st = job.status.get()
            val ok = st != "failed" && st != "cancelled"
            return buildStatusJson(
                ok = ok,
                taskId = job.taskId,
                status = if (st == "cancelled") "missing" else st,
                downloaded = job.downloadedBytes.get(),
                total = job.totalBytes.get(),
                speedBytesPerSec = job.speedBytesPerSec.get(),
                filePath = job.filePath,
                message = job.message.get()
            )
        }

        val p = prefs(appCtx)
        val savedId = p.getString(KEY_TASK_ID, "").orEmpty()
        val savedPath = p.getString(KEY_FILE_PATH, "").orEmpty()
        if (savedId == targetId && savedPath.isNotBlank()) {
            val f = File(savedPath)
            if (f.exists() && f.length() > 0L) {
                val size = f.length()
                return buildStatusJson(
                    ok = true,
                    taskId = savedId,
                    status = "completed",
                    downloaded = size,
                    total = size,
                    speedBytesPerSec = 0L,
                    filePath = savedPath,
                    message = ""
                )
            }
        }

        return jsonError("missing", "下载任务不存在或已被清除")
    }

    @Synchronized
    fun cancel(context: Context?, taskIdStr: String): Boolean {
        if (context == null) return false
        val appCtx = context.applicationContext ?: context
        return try {
            val job = activeJob
            if (job != null && (taskIdStr.isBlank() || job.taskId == taskIdStr.trim())) {
                job.cancelled.set(true)
                job.status.set("cancelled")
                job.speedBytesPerSec.set(0L)
                try { job.executor.shutdownNow() } catch (_: Exception) {}
                try {
                    val part = File(job.partFilePath)
                    if (part.exists()) part.delete()
                } catch (_: Exception) {}
                activeJob = null
            }
            cancelNotification(appCtx)
            clearTaskPrefs(appCtx)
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
        val p = prefs(context.applicationContext ?: context)
        obj.put("taskId", p.getString(KEY_TASK_ID, "").orEmpty())
        obj.put("url", p.getString(KEY_URL, "").orEmpty())
        obj.put("filePath", p.getString(KEY_FILE_PATH, "").orEmpty())
        return obj.toString()
    }

    @Synchronized
    fun clearSaved(context: Context?): Boolean {
        if (context == null) return false
        val appCtx = context.applicationContext ?: context
        cancelNotification(appCtx)
        clearTaskPrefs(appCtx)
        return true
    }
}
