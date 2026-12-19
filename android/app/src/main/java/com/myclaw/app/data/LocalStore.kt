package com.myclaw.app.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 本机存储：服务器地址 + 设备信息用普通 SharedPreferences；
 * access / refresh 令牌用 Android Keystore 的 AES-GCM 加密后落盘，明文不进 APK、不进日志。
 */
class LocalStore(context: Context) {
    private val prefs = context.getSharedPreferences("myclaw", Context.MODE_PRIVATE)

    var serverUrl: String?
        get() = prefs.getString("server_url", null)
        set(value) {
            prefs.edit().putString("server_url", value).apply()
        }

    val deviceId: String? get() = prefs.getString("device_id", null)
    val deviceName: String? get() = prefs.getString("device_name", null)
    val deviceModel: String? get() = prefs.getString("device_model", null)

    /** 固定域名锚：开机用它问当前直连地址。明文无妨，就是个地址。 */
    var anchorUrl: String?
        get() = prefs.getString("anchor_url", null)
        set(value) { prefs.edit().putString("anchor_url", value).apply() }

    @Volatile private var accessCache: String? = null
    @Volatile private var refreshCache: String? = null
    @Volatile private var passphraseCache: String? = null
    @Volatile private var loaded = false

    fun accessToken(): String? {
        if (!loaded) loadTokens()
        return accessCache
    }

    fun refreshToken(): String? {
        if (!loaded) loadTokens()
        return refreshCache
    }

    /** 记住的登录口令，同样用 Keystore 加密落盘。 */
    fun passphrase(): String? {
        if (!loaded) loadTokens()
        return passphraseCache
    }

    fun savePassphrase(value: String): Boolean {
        val enc = runCatching { encrypt(value) }.getOrNull() ?: return false
        val ok = prefs.edit().putString("passphrase_enc", enc).commit()
        if (ok) passphraseCache = value
        return ok
    }

    val isLoggedIn: Boolean get() = !serverUrl.isNullOrBlank() && accessToken() != null

    /**
     * 保存登录结果。加密失败或落盘失败时返回 false —— 调用方必须当成登录失败，
     * 绝不能把 null 写进去还继续认为已登录。
     */
    fun saveSession(base: String, access: String, refresh: String, deviceId: String?, deviceName: String?, deviceModel: String?): Boolean {
        val accessEnc = runCatching { encrypt(access) }.getOrNull() ?: return false
        val refreshEnc = runCatching { encrypt(refresh) }.getOrNull() ?: return false
        val ok = prefs.edit()
            .putString("server_url", base)
            .putString("access_enc", accessEnc)
            .putString("refresh_enc", refreshEnc)
            .putString("device_id", deviceId)
            .putString("device_name", deviceName)
            .putString("device_model", deviceModel)
            .commit()
        if (!ok) return false
        accessCache = access
        refreshCache = refresh
        loaded = true
        return true
    }

    /** @return true 表示新令牌已安全落盘；false 时内存与磁盘都保持旧值。 */
    fun setTokens(access: String, refresh: String): Boolean {
        val accessEnc = runCatching { encrypt(access) }.getOrNull() ?: return false
        val refreshEnc = runCatching { encrypt(refresh) }.getOrNull() ?: return false
        val ok = prefs.edit()
            .putString("access_enc", accessEnc)
            .putString("refresh_enc", refreshEnc)
            .commit()
        if (!ok) return false
        accessCache = access
        refreshCache = refresh
        loaded = true
        return true
    }

    fun clearTokens() {
        prefs.edit().remove("access_enc").remove("refresh_enc").apply()
        accessCache = null
        refreshCache = null
        loaded = true
    }

    fun clear() {
        // 保留服务器地址和锚域名：退出后登录页还能直接带出来，换账号也少打一遍。
        // 口令也保留——用户明确要「记住 key，不用每次重输」。
        val base = prefs.getString("server_url", null)
        val anchor = prefs.getString("anchor_url", null)
        val passEnc = prefs.getString("passphrase_enc", null)
        prefs.edit().clear().apply()
        prefs.edit().apply {
            if (base != null) putString("server_url", base)
            if (anchor != null) putString("anchor_url", anchor)
            if (passEnc != null) putString("passphrase_enc", passEnc)
        }.apply()
        accessCache = null
        refreshCache = null
        loaded = true
    }

    private fun loadTokens() {
        accessCache = prefs.getString("access_enc", null)?.let { decrypt(it) }
        refreshCache = prefs.getString("refresh_enc", null)?.let { decrypt(it) }
        passphraseCache = prefs.getString("passphrase_enc", null)?.let { decrypt(it) }
        loaded = true
    }

    /* ───────────── Keystore AES-GCM ───────────── */

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        kg.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return kg.generateKey()
    }

    /** 加密失败直接抛错：上层据此拒绝登录，而不是写入 null 假装成功。 */
    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val iv = cipher.iv
        val data = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(iv + data, Base64.NO_WRAP)
    }

    private fun decrypt(encoded: String): String? = runCatching {
        val all = Base64.decode(encoded, Base64.NO_WRAP)
        if (all.size <= 12) return@runCatching null
        val iv = all.copyOfRange(0, 12)
        val data = all.copyOfRange(12, all.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv))
        String(cipher.doFinal(data), Charsets.UTF_8)
    }.getOrNull()

    private companion object {
        const val ALIAS = "myclaw_token_key"
    }
}
