package uts.sdk.modules.zxtExternalUrl

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri

object ExternalUrlNative {
    fun open(activity: Activity?, context: Context?, rawUrl: String): Boolean {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return false
        return try {
            val uri = Uri.parse(trimmed)
            val action = if (trimmed.startsWith("tel:", ignoreCase = true)) {
                Intent.ACTION_DIAL
            } else {
                Intent.ACTION_VIEW
            }
            val intent = Intent(action, uri)
            if (activity != null && !activity.isFinishing && !activity.isDestroyed) {
                activity.startActivity(intent)
                true
            } else if (context != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                true
            } else {
                false
            }
        } catch (_: Exception) {
            false
        }
    }

    fun dial(activity: Activity?, context: Context?, rawPhone: String): Boolean {
        val cleaned = rawPhone.trim().filter {
            it.isDigit() || it == '+' || it == ',' || it == ';' || it == '#' || it == '*'
        }
        if (cleaned.isEmpty()) return false
        return open(activity, context, "tel:$cleaned")
    }
}
