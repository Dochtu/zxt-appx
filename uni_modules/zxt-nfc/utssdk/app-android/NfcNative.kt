package uts.sdk.modules.zxtNfc

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.Ndef
import android.nfc.tech.NdefFormatable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import org.json.JSONObject
import java.nio.charset.Charset
import java.util.concurrent.atomic.AtomicBoolean

object NfcNative {
    private const val MIME_TYPE = "application/vnd.zxt.cp"
    private const val COOLDOWN_MS = 2000L
    private const val PRESENCE_CHECK_DELAY_MS = 300

    private const val READER_FLAGS =
        NfcAdapter.FLAG_READER_NFC_A or
            NfcAdapter.FLAG_READER_NFC_B or
            NfcAdapter.FLAG_READER_NFC_F or
            NfcAdapter.FLAG_READER_NFC_V or
            NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS

    private val URI_PREFIXES = arrayOf(
        "",
        "http://www.",
        "https://www.",
        "http://",
        "https://",
        "tel:",
        "mailto:",
        "ftp://anonymous:anonymous@",
        "ftp://ftp.",
        "ftps://",
        "sftp://",
        "smb://",
        "nfs://",
        "ftp://",
        "dav://",
        "news:",
        "telnet://",
        "imap:",
        "rtsp://",
        "urn:",
        "pop:",
        "sip:",
        "sips:",
        "tftp:",
        "btspp://",
        "btl2cap://",
        "btgoep://",
        "tcpobex://",
        "irdaobex://",
        "file://",
        "urn:epc:id:",
        "urn:epc:tag:",
        "urn:epc:pat:",
        "urn:epc:raw:",
        "urn:epc:",
        "urn:nfc:"
    )

    private class PendingTask(
        val isWrite: Boolean,
        val writeText: String,
        val lockReadOnly: Boolean,
        val callback: (String) -> Unit,
        val handled: AtomicBoolean = AtomicBoolean(false)
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val lock = Any()
    private var foregroundGuard: Boolean = false
    private var readerModeEnabled: Boolean = false
    private var readerModeActivity: Activity? = null
    private var pendingTask: PendingTask? = null
    private var cooldownRunnable: Runnable? = null

    private val persistentCallback = NfcAdapter.ReaderCallback { tag ->
        val task: PendingTask? = synchronized(lock) {
            val current = pendingTask
            if (current == null || !current.handled.compareAndSet(false, true)) {
                null
            } else {
                pendingTask = null
                current
            }
        }
        if (task == null) {
            // 前台守卫或冷却期内静默吞掉贴纸事件，防止弹出系统应用选择器
            return@ReaderCallback
        }

        val json = try {
            if (task.isWrite) {
                handleWriteTag(tag, task.writeText, task.lockReadOnly)
            } else {
                handleReadTag(tag)
            }
        } catch (e: Exception) {
            resultJson(
                false,
                "",
                bytesToHex(tag.id),
                false,
                false,
                "ERROR",
                e.message ?: "NFC 读写失败"
            )
        }

        synchronized(lock) {
            if (!foregroundGuard && pendingTask == null) {
                scheduleCooldownDisableLocked()
            }
        }
        postResult(task.callback, json)
    }

    fun getStatus(context: Context?): String {
        if (context == null) {
            return statusJson(false, false, false, "未能获取应用上下文")
        }
        val adapter = NfcAdapter.getDefaultAdapter(context)
        if (adapter == null) {
            return statusJson(false, false, false, "当前设备不支持 NFC")
        }
        val enabled = try {
            adapter.isEnabled
        } catch (_: Exception) {
            false
        }
        return statusJson(true, enabled, enabled, if (enabled) "" else "系统 NFC 开关未开启")
    }

    fun openSettings(context: Context?): Boolean {
        if (context == null) return false
        return try {
            val intent = Intent(Settings.ACTION_NFC_SETTINGS)
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_SETTINGS)
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(fallback)
                true
            } catch (_: Exception) {
                false
            }
        }
    }

    fun setForegroundGuard(activity: Activity?, enabled: Boolean): Boolean {
        if (!enabled) {
            synchronized(lock) {
                foregroundGuard = false
                cancelCooldownLocked()
                if (pendingTask == null) {
                    disableReaderModeLocked()
                }
            }
            return true
        }

        if (activity == null || activity.isFinishing || activity.isDestroyed) {
            return false
        }
        val adapter = NfcAdapter.getDefaultAdapter(activity) ?: return false
        val isOpen = try {
            adapter.isEnabled
        } catch (_: Exception) {
            false
        }
        if (!isOpen) {
            return false
        }

        synchronized(lock) {
            foregroundGuard = true
            cancelCooldownLocked()
            ensureReaderModeLocked(activity, adapter)
        }
        return true
    }

    fun startRead(activity: Activity?, alertMessage: String, callback: (String) -> Unit) {
        startSession(activity, false, "", false, callback)
    }

    fun startWrite(
        activity: Activity?,
        text: String,
        lockReadOnly: Boolean,
        alertMessage: String,
        callback: (String) -> Unit
    ) {
        if (text.isEmpty()) {
            postResult(callback, writeJson(false, "", "", false, false, "ERROR", "写入内容不能为空"))
            return
        }
        startSession(activity, true, text, lockReadOnly, callback)
    }

    fun stopSession() {
        val cancelledTask: PendingTask? = synchronized(lock) {
            cancelCooldownLocked()
            val prev = pendingTask
            pendingTask = null
            if (!foregroundGuard) {
                disableReaderModeLocked()
            }
            prev
        }
        if (cancelledTask != null && cancelledTask.handled.compareAndSet(false, true)) {
            postResult(
                cancelledTask.callback,
                resultJson(false, "", "", false, false, "CANCELLED", "已取消 NFC 感应")
            )
        }
    }

    private fun startSession(
        activity: Activity?,
        isWrite: Boolean,
        writeText: String,
        lockReadOnly: Boolean,
        callback: (String) -> Unit
    ) {
        if (activity == null || activity.isFinishing || activity.isDestroyed) {
            postResult(callback, resultJson(false, "", "", false, false, "ERROR", "当前页面不可用"))
            return
        }
        val adapter = NfcAdapter.getDefaultAdapter(activity)
        if (adapter == null) {
            postResult(callback, resultJson(false, "", "", false, false, "UNSUPPORTED", "当前设备不支持 NFC"))
            return
        }
        val enabled = try {
            adapter.isEnabled
        } catch (_: Exception) {
            false
        }
        if (!enabled) {
            postResult(callback, resultJson(false, "", "", false, false, "DISABLED", "请先在系统设置中开启 NFC"))
            return
        }

        val task = PendingTask(isWrite, writeText, lockReadOnly, callback)
        val previousTask: PendingTask? = synchronized(lock) {
            cancelCooldownLocked()
            val prev = pendingTask
            pendingTask = task
            ensureReaderModeLocked(activity, adapter)
            prev
        }

        if (previousTask != null && previousTask.handled.compareAndSet(false, true)) {
            postResult(
                previousTask.callback,
                resultJson(false, "", "", false, false, "CANCELLED", "已取消上一次 NFC 感应")
            )
        }
    }

    private fun cancelCooldownLocked() {
        val existing = cooldownRunnable
        if (existing != null) {
            mainHandler.removeCallbacks(existing)
            cooldownRunnable = null
        }
    }

    private fun scheduleCooldownDisableLocked() {
        cancelCooldownLocked()
        val task = object : Runnable {
            override fun run() {
                synchronized(lock) {
                    if (cooldownRunnable === this) {
                        cooldownRunnable = null
                        if (!foregroundGuard && pendingTask == null) {
                            disableReaderModeLocked()
                        }
                    }
                }
            }
        }
        cooldownRunnable = task
        mainHandler.postDelayed(task, COOLDOWN_MS)
    }

    private fun ensureReaderModeLocked(activity: Activity, adapter: NfcAdapter) {
        if (readerModeEnabled && readerModeActivity === activity) {
            return
        }
        val oldActivity = readerModeActivity
        if (readerModeEnabled && oldActivity != null && oldActivity !== activity) {
            disableReaderModeOnUi(oldActivity)
        }
        readerModeEnabled = true
        readerModeActivity = activity

        val options = Bundle().apply {
            putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, PRESENCE_CHECK_DELAY_MS)
        }
        val enableAction = {
            try {
                if (!activity.isFinishing && !activity.isDestroyed) {
                    adapter.enableReaderMode(activity, persistentCallback, READER_FLAGS, options)
                }
            } catch (e: Exception) {
                val failedTask: PendingTask? = synchronized(lock) {
                    if (readerModeActivity === activity) {
                        readerModeEnabled = false
                        readerModeActivity = null
                    }
                    val current = pendingTask
                    pendingTask = null
                    current
                }
                if (failedTask != null && failedTask.handled.compareAndSet(false, true)) {
                    postResult(
                        failedTask.callback,
                        resultJson(false, "", "", false, false, "ERROR", e.message ?: "开启 NFC 感应失败")
                    )
                }
            }
        }

        if (Looper.myLooper() == Looper.getMainLooper()) {
            enableAction()
        } else {
            activity.runOnUiThread(enableAction)
        }
    }

    private fun disableReaderModeLocked() {
        val activity = readerModeActivity
        readerModeEnabled = false
        readerModeActivity = null
        disableReaderModeOnUi(activity)
    }

    private fun disableReaderModeOnUi(activity: Activity?) {
        if (activity == null) return
        val adapter = try {
            NfcAdapter.getDefaultAdapter(activity)
        } catch (_: Exception) {
            null
        } ?: return

        val disableAction = {
            try {
                if (!activity.isDestroyed) {
                    adapter.disableReaderMode(activity)
                }
            } catch (_: Exception) {
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            disableAction()
        } else {
            activity.runOnUiThread(disableAction)
        }
    }

    private fun handleReadTag(tag: Tag): String {
        val uid = bytesToHex(tag.id)
        val ndef = Ndef.get(tag)
            ?: return readJson(false, "", uid, "UNREADABLE", "该标签不是标准 NDEF 格式，无法读取")

        return try {
            ndef.connect()
            val message = try {
                ndef.ndefMessage ?: ndef.cachedNdefMessage
            } catch (_: Exception) {
                ndef.cachedNdefMessage
            }
            if (message == null || message.records.isEmpty()) {
                return readJson(false, "", uid, "EMPTY", "该 NFC 标签内容为空")
            }
            val text = decodeNdefMessage(message).trim()
            if (text.isEmpty()) {
                readJson(false, "", uid, "EMPTY", "未从 NFC 标签读取到有效文本")
            } else {
                readJson(true, text, uid, "OK", "")
            }
        } catch (e: Exception) {
            readJson(false, "", uid, "UNREADABLE", e.message ?: "读取 NFC 标签失败，请重新贴近")
        } finally {
            try {
                ndef.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun handleWriteTag(tag: Tag, text: String, lockReadOnly: Boolean): String {
        val uid = bytesToHex(tag.id)
        val record = NdefRecord.createMime(MIME_TYPE, text.toByteArray(Charsets.UTF_8))
        val message = NdefMessage(arrayOf(record))
        val byteLen = message.toByteArray().size

        val ndef = Ndef.get(tag)
        if (ndef != null) {
            try {
                ndef.connect()
                if (!ndef.isWritable) {
                    return writeJson(false, "", uid, false, true, "READ_ONLY", "该 NFC 标签已锁定为只读，无法写入")
                }
                val maxSize = ndef.maxSize
                if (maxSize > 0 && byteLen > maxSize) {
                    return writeJson(
                        false,
                        "",
                        uid,
                        false,
                        false,
                        "TOO_LARGE",
                        "标签容量不足（需要 ${byteLen} 字节，可用 ${maxSize} 字节）"
                    )
                }
                ndef.writeNdefMessage(message)

                val readBack = try {
                    ndef.ndefMessage
                } catch (_: Exception) {
                    null
                }
                val readBackText = decodeNdefMessage(readBack).trim()
                if (readBackText != text.trim()) {
                    return writeJson(
                        false,
                        readBackText,
                        uid,
                        false,
                        false,
                        "VERIFY_FAILED",
                        "写入后回读校验不一致，请重新贴紧标签写入"
                    )
                }

                var locked = false
                if (lockReadOnly) {
                    locked = try {
                        ndef.makeReadOnly()
                    } catch (_: Exception) {
                        false
                    }
                }
                return writeJson(
                    true,
                    text,
                    uid,
                    true,
                    locked,
                    "OK",
                    if (lockReadOnly && !locked) "写入成功，但该标签不支持只读锁定" else ""
                )
            } catch (e: Exception) {
                return writeJson(false, "", uid, false, false, "ERROR", e.message ?: "写入 NFC 标签失败，请贴紧后重试")
            } finally {
                try {
                    ndef.close()
                } catch (_: Exception) {
                }
            }
        }

        val formatable = NdefFormatable.get(tag)
        if (formatable != null) {
            var formatted = false
            try {
                formatable.connect()
                if (lockReadOnly) {
                    formatable.formatReadOnly(message)
                } else {
                    formatable.format(message)
                }
                formatted = true
            } catch (e: Exception) {
                return writeJson(false, "", uid, false, false, "ERROR", e.message ?: "格式化并写入 NFC 标签失败")
            } finally {
                try {
                    formatable.close()
                } catch (_: Exception) {
                }
            }

            if (formatted) {
                val verified = verifyAfterFormat(tag, text.trim())
                if (!verified) {
                    return writeJson(
                        false,
                        "",
                        uid,
                        false,
                        lockReadOnly,
                        "VERIFY_FAILED",
                        "格式化写入后回读校验失败，请换一张标签重试"
                    )
                }
                return writeJson(true, text, uid, true, lockReadOnly, "OK", "")
            }
        }

        return writeJson(false, "", uid, false, false, "NOT_NDEF", "该卡片不支持 NDEF 写入")
    }

    private fun verifyAfterFormat(tag: Tag, expected: String): Boolean {
        val ndef = Ndef.get(tag) ?: return true
        return try {
            ndef.connect()
            val msg = ndef.ndefMessage ?: return true
            decodeNdefMessage(msg).trim() == expected
        } catch (_: Exception) {
            true
        } finally {
            try {
                ndef.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun decodeNdefMessage(message: NdefMessage?): String {
        if (message == null) return ""
        for (record in message.records) {
            val decoded = decodeRecord(record)
            if (decoded.isNotEmpty()) {
                return decoded
            }
        }
        return ""
    }

    private fun decodeRecord(record: NdefRecord): String {
        val payload = record.payload ?: return ""
        if (payload.isEmpty()) return ""

        if (record.tnf == NdefRecord.TNF_MIME_MEDIA) {
            return try {
                String(payload, Charsets.UTF_8)
            } catch (_: Exception) {
                ""
            }
        }

        if (record.tnf == NdefRecord.TNF_WELL_KNOWN && record.type.contentEquals(NdefRecord.RTD_TEXT)) {
            val status = payload[0].toInt() and 0xFF
            val isUtf16 = (status and 0x80) != 0
            val langLen = status and 0x3F
            if (1 + langLen <= payload.size) {
                val charset: Charset = if (isUtf16) Charsets.UTF_16 else Charsets.UTF_8
                return String(payload, 1 + langLen, payload.size - 1 - langLen, charset)
            }
        }

        if (record.tnf == NdefRecord.TNF_WELL_KNOWN && record.type.contentEquals(NdefRecord.RTD_URI)) {
            val prefixIndex = payload[0].toInt() and 0xFF
            val prefix = if (prefixIndex in URI_PREFIXES.indices) URI_PREFIXES[prefixIndex] else ""
            val body = String(payload, 1, payload.size - 1, Charsets.UTF_8)
            return prefix + body
        }

        return try {
            String(payload, Charsets.UTF_8)
        } catch (_: Exception) {
            ""
        }
    }

    private fun bytesToHex(bytes: ByteArray?): String {
        if (bytes == null || bytes.isEmpty()) return ""
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            sb.append(String.format("%02X", b.toInt() and 0xFF))
        }
        return sb.toString()
    }

    private fun postResult(callback: (String) -> Unit, json: String) {
        mainHandler.post {
            callback(json)
        }
    }

    private fun statusJson(supported: Boolean, enabled: Boolean, canWrite: Boolean, reason: String): String {
        return JSONObject().apply {
            put("supported", supported)
            put("enabled", enabled)
            put("canWrite", canWrite)
            put("platform", "android")
            put("reason", reason)
        }.toString()
    }

    private fun readJson(ok: Boolean, text: String, uid: String, code: String, message: String): String {
        return resultJson(ok, text, uid, false, false, code, message)
    }

    private fun writeJson(
        ok: Boolean,
        text: String,
        uid: String,
        verified: Boolean,
        locked: Boolean,
        code: String,
        message: String
    ): String {
        return resultJson(ok, text, uid, verified, locked, code, message)
    }

    private fun resultJson(
        ok: Boolean,
        text: String,
        uid: String,
        verified: Boolean,
        locked: Boolean,
        code: String,
        message: String
    ): String {
        return JSONObject().apply {
            put("ok", ok)
            put("text", text)
            put("uid", uid)
            put("verified", verified)
            put("locked", locked)
            put("code", code)
            put("message", message)
        }.toString()
    }
}
