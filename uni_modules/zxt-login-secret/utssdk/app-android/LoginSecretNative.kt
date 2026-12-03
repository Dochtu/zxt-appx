package uts.sdk.modules.zxtLoginSecret

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object LoginSecretNative {
    private const val KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "zxt.remembered-login.v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_LENGTH = 12
    private const val TAG_LENGTH = 128
    private const val ENTRY = "credentials"

    private fun storage(context: Context) =
        context.getSharedPreferences("zxt_login_secret", Context.MODE_PRIVATE)

    private fun openKeyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    @Synchronized
    fun read(context: Context): String = try {
        val encoded = storage(context).getString(ENTRY, "").orEmpty()
        val data = Base64.decode(encoded, Base64.NO_WRAP)
        if (data.size <= IV_LENGTH) {
            ""
        } else {
            val key = openKeyStore().getKey(KEY_ALIAS, null) as SecretKey
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_LENGTH, data, 0, IV_LENGTH))
            cipher.doFinal(data, IV_LENGTH, data.size - IV_LENGTH).toString(Charsets.UTF_8)
        }
    } catch (_: Exception) {
        ""
    }

    @Synchronized
    fun write(context: Context, secret: String): Boolean = try {
        val key = openKeyStore().getKey(KEY_ALIAS, null) as? SecretKey ?: generateKey()
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val encrypted = cipher.iv + cipher.doFinal(secret.toByteArray(Charsets.UTF_8))
        storage(context).edit().putString(ENTRY, Base64.encodeToString(encrypted, Base64.NO_WRAP)).commit()
    } catch (_: Exception) {
        false
    }

    private fun generateKey(): SecretKey {
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    @Synchronized
    fun remove(context: Context): Boolean = try {
        storage(context).edit().remove(ENTRY).commit()
    } catch (_: Exception) {
        false
    }
}
