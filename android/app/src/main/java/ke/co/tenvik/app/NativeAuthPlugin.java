package ke.co.tenvik.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.CookieManager;
import android.util.Log;

import androidx.browser.customtabs.CustomTabsIntent;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "NativeAuth")
public class NativeAuthPlugin extends Plugin {
    private static final String TAG = "TenvikNativeAuth";
    private static final String APP_URL = BuildConfig.TENVIK_APP_URL;
    private static final String PREFS = "tenvik_native_auth";
    private static final String PREF_PENDING = "pending_login";
    private static final String KEY_ALIAS = "tenvik_native_auth_v1";
    private static final long LOGIN_TTL_MS = 10 * 60 * 1000L;
    private static final Object PENDING_LOCK = new Object();

    @PluginMethod
    public void startLogin(PluginCall call) {
        try {
            String mode = call.getString("mode", "login");
            boolean selectAccount = call.getBoolean("selectAccount", false);
            if ((! "login".equals(mode) && ! "signup".equals(mode)) || (selectAccount && ! "login".equals(mode))) {
                throw new IllegalArgumentException("Unsupported native authentication request.");
            }
            String verifier = randomToken(32);
            String challenge = base64Url(
                MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII))
            );
            String state = randomToken(32);

            savePending(getContext(), verifier, state, System.currentTimeMillis());

            android.net.Uri.Builder loginBuilder = Uri.parse(APP_URL + "/api/auth/native/start")
                .buildUpon()
                .appendQueryParameter("platform", "android")
                .appendQueryParameter("challenge", challenge)
                .appendQueryParameter("state", state);
            if ("signup".equals(mode)) {
                loginBuilder.appendQueryParameter("screen_hint", "signup");
            }
            if (selectAccount) {
                loginBuilder.appendQueryParameter("prompt", "login");
            }
            Uri login = loginBuilder.build();

            new CustomTabsIntent.Builder().build().launchUrl(getActivity(), login);
            call.resolve();
        } catch (Exception error) {
            Log.e(TAG, "Could not start native sign-in", error);
            call.reject("Secure sign-in could not be started. Please try again.");
        }
    }

    public static void handleCallback(MainActivity activity, Intent intent) {
        Uri callback = intent == null ? null : intent.getData();
        if (callback == null
            || !"tenvik".equals(callback.getScheme())
            || !"auth".equals(callback.getHost())
            || !"/callback".equals(callback.getPath())) {
            return;
        }

        String code = callback.getQueryParameter("code");
        String state = callback.getQueryParameter("state");
        if (code == null || state == null) {
            Log.w(TAG, "Rejected incomplete native callback");
            return;
        }

        new Thread(() -> exchangeAndInstall(activity, code, state)).start();
    }

    private static void exchangeAndInstall(MainActivity activity, String code, String state) {
        try {
            Pending pending = consumePending(activity, state);
            if (pending == null) {
                Log.w(TAG, "Rejected a callback that did not match the pending native login");
                return;
            }
            if (System.currentTimeMillis() - pending.createdAt > LOGIN_TTL_MS) {
                throw new IllegalStateException("The sign-in request expired. Start again.");
            }

            JSONObject request = new JSONObject();
            request.put("code", code);
            request.put("verifier", pending.verifier);
            request.put("state", state);

            HttpURLConnection connection = (HttpURLConnection)
                new URL(APP_URL + "/api/auth/native/exchange").openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(20000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Accept", "application/json");

            try (OutputStream output = connection.getOutputStream()) {
                output.write(request.toString().getBytes(StandardCharsets.UTF_8));
            }

            int status = connection.getResponseCode();
            InputStream stream = status >= 200 && status < 300
                ? connection.getInputStream()
                : connection.getErrorStream();
            StringBuilder responseBody = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) responseBody.append(line);
            } finally {
                connection.disconnect();
            }

            if (status < 200 || status >= 300) {
                throw new IllegalStateException("The sign-in handoff expired. Start again.");
            }

            JSONObject result = new JSONObject(responseBody.toString());
            String token = result.getString("token");
            String expiresAt = result.getString("expiresAt");
            String redirectTo = result.getString("redirectTo");
            if (!redirectTo.startsWith("/") || redirectTo.startsWith("//")) {
                throw new IllegalStateException("The sign-in service returned an invalid destination.");
            }

            Instant expiry = Instant.parse(expiresAt);
            String expiresCookie = DateTimeFormatter.RFC_1123_DATE_TIME
                .withZone(ZoneOffset.UTC)
                .format(expiry);
            String cookie = "isp_session=" + token
                + "; Path=/; Expires=" + expiresCookie
                + "; Secure; HttpOnly; SameSite=Lax";

            activity.runOnUiThread(() -> {
                CookieManager cookies = CookieManager.getInstance();
                cookies.setAcceptCookie(true);
                cookies.setCookie(APP_URL, cookie, accepted -> {
                    if (!Boolean.TRUE.equals(accepted)) {
                        Log.e(TAG, "Android WebView refused the Tenvik session cookie");
                        if (activity.getBridge() != null && activity.getBridge().getWebView() != null) {
                            activity.getBridge().getWebView().loadUrl(APP_URL + "/login?error=native_signin_failed");
                        }
                        return;
                    }
                    cookies.flush();
                    if (activity.getBridge() != null && activity.getBridge().getWebView() != null) {
                        activity.getBridge().getWebView().loadUrl(APP_URL + redirectTo);
                    }
                });
            });
        } catch (Exception error) {
            Log.e(TAG, "Native sign-in exchange failed", error);
            activity.runOnUiThread(() -> {
                if (activity.getBridge() != null && activity.getBridge().getWebView() != null) {
                    activity.getBridge().getWebView().loadUrl(APP_URL + "/login?error=native_signin_failed");
                }
            });
        }
    }

    private static String randomToken(int bytes) {
        byte[] value = new byte[bytes];
        new SecureRandom().nextBytes(value);
        return base64Url(value);
    }

    private static String base64Url(byte[] value) {
        return Base64.encodeToString(value, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    private static SecretKey encryptionKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (!keyStore.containsAlias(KEY_ALIAS)) {
            KeyGenerator generator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES,
                "AndroidKeyStore"
            );
            generator.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
            generator.generateKey();
        }
        return (SecretKey) keyStore.getKey(KEY_ALIAS, null);
    }

    private static void savePending(Context context, String verifier, String state, long createdAt)
        throws Exception {
        JSONObject value = new JSONObject();
        value.put("verifier", verifier);
        value.put("state", state);
        value.put("createdAt", createdAt);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, encryptionKey());
        byte[] encrypted = cipher.doFinal(value.toString().getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[cipher.getIV().length + encrypted.length];
        System.arraycopy(cipher.getIV(), 0, combined, 0, cipher.getIV().length);
        System.arraycopy(encrypted, 0, combined, cipher.getIV().length, encrypted.length);

        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        preferences.edit().putString(PREF_PENDING, Base64.encodeToString(combined, Base64.NO_WRAP)).apply();
    }

    private static Pending consumePending(Context context, String expectedState) throws Exception {
        synchronized (PENDING_LOCK) {
            SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String encoded = preferences.getString(PREF_PENDING, null);
            if (encoded == null) return null;

            byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
            if (combined.length <= 12) return null;

            byte[] iv = Arrays.copyOfRange(combined, 0, 12);
            byte[] encrypted = Arrays.copyOfRange(combined, 12, combined.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, encryptionKey(), new GCMParameterSpec(128, iv));
            JSONObject value = new JSONObject(new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8));

            // Do not let an unrelated app-link callback erase the real pending login.
            if (!expectedState.equals(value.optString("state"))) return null;

            preferences.edit().remove(PREF_PENDING).commit();
            return new Pending(
                value.getString("verifier"),
                value.getString("state"),
                value.getLong("createdAt")
            );
        }
    }

    private static final class Pending {
        final String verifier;
        final String state;
        final long createdAt;

        Pending(String verifier, String state, long createdAt) {
            this.verifier = verifier;
            this.state = state;
            this.createdAt = createdAt;
        }
    }
}
