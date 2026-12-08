package com.roomtiles.app;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Secrets the page keeps (remembered lock PINs - frontend/src/pin-store.ts):
 * sealed with AES-GCM under a key in the Android Keystore, which lives in the
 * phone's secure hardware and can't be copied out. Only the sealed text is
 * stored (in the page's storage); without this app's key it can't be read.
 * The key goes with the app (uninstall, clear data): a sealed PIN then fails
 * to open and the page asks for it again.
 */
@CapacitorPlugin(name = "SecretBox")
public class SecretBoxPlugin extends Plugin {

    private static final String KEY = "room_tiles_secrets";
    private static final int IV = 12;
    private static final int TAG_BITS = 128;

    /** {text} -> {sealed}: base64 of the IV, then the ciphertext. */
    @PluginMethod
    public void seal(PluginCall call) {
        String text = call.getString("text");
        if (text == null) {
            call.reject("text missing");
            return;
        }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key()); // (the Keystore picks the IV)
            byte[] iv = c.getIV();
            byte[] body = c.doFinal(text.getBytes(StandardCharsets.UTF_8));
            byte[] all = ByteBuffer.allocate(iv.length + body.length).put(iv).put(body).array();
            JSObject r = new JSObject();
            r.put("sealed", Base64.encodeToString(all, Base64.NO_WRAP));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("seal failed", e);
        }
    }

    /** {sealed} -> {text}; fails when the key is gone or the text was changed. */
    @PluginMethod
    public void open(PluginCall call) {
        String sealed = call.getString("sealed");
        if (sealed == null) {
            call.reject("sealed missing");
            return;
        }
        try {
            byte[] all = Base64.decode(sealed, Base64.NO_WRAP);
            if (all.length <= IV) throw new IllegalArgumentException("too short");
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, existingKey(), new GCMParameterSpec(TAG_BITS, all, 0, IV));
            byte[] text = c.doFinal(all, IV, all.length - IV);
            JSObject r = new JSObject();
            r.put("text", new String(text, StandardCharsets.UTF_8));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("open failed", e);
        }
    }

    private static SecretKey existingKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        SecretKey k = (SecretKey) ks.getKey(KEY, null);
        if (k == null) throw new IllegalStateException("no key");
        return k;
    }

    private static synchronized SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        SecretKey k = (SecretKey) ks.getKey(KEY, null);
        if (k != null) return k;
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(
            new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return g.generateKey();
    }
}
