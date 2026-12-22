package com.comicflip.android;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "ChatGptOAuth")
public class ChatGptOAuthPlugin extends Plugin {
    private static final String KEY_ALIAS = "comicflip-plan-wrap-v1";
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String AES_GCM_TRANSFORMATION = "AES/GCM/NoPadding";
    private static final String KEY_FILE_NAME = "cv-plan-key.wrapped";
    private static final String SESSION_FILE_NAME = "cv-plan-v1.sealed";
    private static final String TOKEN_ENDPOINT = "https://auth.openai.com/api/accounts/oauth/token";
    private static final String CALLBACK_PATH = "/auth/callback";
    private static final Pattern AUTHORIZE_URL_PATTERN =
            Pattern.compile("^https://auth\\.openai\\.com/[A-Za-z0-9/_-]+(?:[?#].*)?$");
    private static final int GCM_IV_LENGTH_BYTES = 12;
    private static final int GCM_TAG_LENGTH_BITS = 128;
    private static final int MAX_HTTP_BODY_BYTES = 1024 * 1024;
    private static final int MIN_TIMEOUT_MS = 1_000;
    private static final int MAX_TIMEOUT_MS = 300_000;
    private static final String SUCCESS_HTML =
            "<!doctype html><meta charset=utf-8><title>ComicFlip</title>"
                    + "<p>Authentication received. Return to ComicFlip to finish signing in.</p>";

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final Object loopbackLock = new Object();
    private final Object keyLock = new Object();
    private final Object sessionLock = new Object();
    private final AtomicReference<String> callbackUrlRef = new AtomicReference<>(null);

    private ServerSocket loopbackSocket;
    private CountDownLatch callbackLatch;

    @PluginMethod
    public void startLoopback(PluginCall call) {
        String state = call.getString("state", "");
        if (state == null || state.isEmpty()) {
            call.reject("Missing OAuth state parameter");
            return;
        }

        executor.execute(() -> {
            try {
                final ServerSocket socket;
                final CountDownLatch latch = new CountDownLatch(1);
                final int port;
                synchronized (loopbackLock) {
                    closeLoopbackLocked();
                    socket = new ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"));
                    port = socket.getLocalPort();
                    loopbackSocket = socket;
                    callbackLatch = latch;
                    callbackUrlRef.set(null);
                }

                executor.execute(() -> acceptLoop(socket, state, port, latch));

                JSObject result = new JSObject();
                result.put("port", port);
                call.resolve(result);
            } catch (IOException e) {
                call.reject("Failed to start loopback server: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void openAuthorizeUrl(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (rawUrl == null || !AUTHORIZE_URL_PATTERN.matcher(rawUrl).matches()) {
            call.reject("Invalid authorize URL");
            return;
        }

        Uri uri = Uri.parse(rawUrl);
        if (!"https".equalsIgnoreCase(uri.getScheme())
                || !"auth.openai.com".equalsIgnoreCase(uri.getHost())
                || uri.getUserInfo() != null) {
            call.reject("Authorize URL must target https://auth.openai.com");
            return;
        }

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No browser available to handle authorize URL", e);
        }
    }

    @PluginMethod
    public void waitForCallback(PluginCall call) {
        int requested = call.getInt("timeoutMs", 285_000);
        int timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, requested));

        final CountDownLatch latch;
        synchronized (loopbackLock) {
            latch = callbackLatch;
        }
        if (latch == null) {
            call.reject("Loopback server is not running");
            return;
        }

        executor.execute(() -> {
            try {
                boolean received = latch.await(timeoutMs, TimeUnit.MILLISECONDS);
                String callbackUrl = callbackUrlRef.get();
                if (!received || callbackUrl == null || callbackUrl.isEmpty()) {
                    call.reject("Timed out waiting for OAuth callback");
                    return;
                }
                JSObject result = new JSObject();
                result.put("callbackUrl", callbackUrl);
                call.resolve(result);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                call.reject("Interrupted while waiting for OAuth callback", e);
            }
        });
    }

    @PluginMethod
    public void stopLoopback(PluginCall call) {
        synchronized (loopbackLock) {
            closeLoopbackLocked();
        }
        call.resolve();
    }

    @PluginMethod
    public void tokenRequest(PluginCall call) {
        String formBody = call.getString("formBody", "");
        if (formBody == null || formBody.isEmpty()) {
            call.reject("Missing formBody");
            return;
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(TOKEN_ENDPOINT);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15_000);
                conn.setReadTimeout(30_000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                conn.setRequestProperty("Accept", "application/json");

                byte[] payload = formBody.getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(payload.length);
                try (OutputStream out = conn.getOutputStream()) {
                    out.write(payload);
                }

                int status = conn.getResponseCode();
                InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                String body = stream != null ? readBoundedString(stream, MAX_HTTP_BODY_BYTES) : "";

                JSObject result = new JSObject();
                result.put("status", status);
                result.put("body", body);
                call.resolve(result);
            } catch (IOException e) {
                call.reject("Token request failed: " + e.getMessage(), e);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void getOrCreateWrappingKey(PluginCall call) {
        executor.execute(() -> {
            synchronized (keyLock) {
                try {
                    SecretKey masterKey = getOrCreateKeystoreMasterKey();
                    File keyFile = new File(getContext().getFilesDir(), KEY_FILE_NAME);
                    byte[] rawKey;

                    if (keyFile.exists()) {
                        rawKey = unwrapKey(masterKey, readFileBytes(keyFile));
                    } else {
                        rawKey = new byte[32];
                        new SecureRandom().nextBytes(rawKey);
                        byte[] wrapped = wrapKey(masterKey, rawKey);
                        writeAtomic(keyFile, wrapped);
                    }

                    String keyBase64Url = Base64.encodeToString(
                            rawKey, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
                    JSObject result = new JSObject();
                    result.put("keyBase64Url", keyBase64Url);
                    call.resolve(result);
                } catch (Exception e) {
                    call.reject("Failed to access AndroidKeyStore wrapping key: " + e.getMessage(), e);
                }
            }
        });
    }

    @PluginMethod
    public void saveSealedSession(PluginCall call) {
        String payload = call.getString("payload", null);
        if (payload == null) {
            call.reject("Missing session payload");
            return;
        }

        executor.execute(() -> {
            synchronized (sessionLock) {
                try {
                    File file = new File(getContext().getFilesDir(), SESSION_FILE_NAME);
                    writeAtomic(file, payload.getBytes(StandardCharsets.UTF_8));
                    call.resolve();
                } catch (IOException e) {
                    call.reject("Failed to save sealed session: " + e.getMessage(), e);
                }
            }
        });
    }

    @PluginMethod
    public void loadSealedSession(PluginCall call) {
        executor.execute(() -> {
            synchronized (sessionLock) {
                try {
                    File file = new File(getContext().getFilesDir(), SESSION_FILE_NAME);
                    JSObject result = new JSObject();
                    if (!file.exists()) {
                        result.put("payload", JSONObject.NULL);
                    } else {
                        byte[] data = readFileBytes(file);
                        result.put("payload", new String(data, StandardCharsets.UTF_8));
                    }
                    call.resolve(result);
                } catch (IOException e) {
                    call.reject("Failed to load sealed session: " + e.getMessage(), e);
                }
            }
        });
    }

    @PluginMethod
    public void eraseSealedSession(PluginCall call) {
        executor.execute(() -> {
            synchronized (sessionLock) {
                File file = new File(getContext().getFilesDir(), SESSION_FILE_NAME);
                if (file.exists() && !file.delete()) {
                    call.reject("Failed to erase sealed session");
                    return;
                }
                call.resolve();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (loopbackLock) {
            closeLoopbackLocked();
        }
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    private void acceptLoop(ServerSocket socket, String state, int port, CountDownLatch latch) {
        while (!socket.isClosed()) {
            try (Socket client = socket.accept()) {
                client.setSoTimeout(5_000);
                BufferedReader reader = new BufferedReader(
                        new InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII));
                String requestLine = reader.readLine();
                if (requestLine == null) {
                    continue;
                }

                // Drain headers so the browser receives a clean HTTP response.
                String line;
                int headerLines = 0;
                while ((line = reader.readLine()) != null && !line.isEmpty() && headerLines < 100) {
                    headerLines++;
                }

                String[] parts = requestLine.split(" ");
                if (parts.length < 2 || !"GET".equals(parts[0])) {
                    sendHtmlResponse(client, "405 Method Not Allowed", "<p>Method not allowed.</p>");
                    continue;
                }

                String target = parts[1];
                int qIdx = target.indexOf('?');
                String path = qIdx >= 0 ? target.substring(0, qIdx) : target;
                if (!CALLBACK_PATH.equals(path)) {
                    sendHtmlResponse(client, "404 Not Found", "<p>Not found.</p>");
                    continue;
                }

                String query = qIdx >= 0 ? target.substring(qIdx + 1) : "";
                String receivedState = getSingleQueryParam(query, "state");
                if (receivedState == null || !constantTimeEquals(state, receivedState)) {
                    sendHtmlResponse(client, "400 Bad Request", "<p>Invalid state parameter.</p>");
                    continue;
                }

                callbackUrlRef.set("http://127.0.0.1:" + port + target);
                sendHtmlResponse(client, "200 OK", SUCCESS_HTML);
                latch.countDown();
                synchronized (loopbackLock) {
                    if (loopbackSocket == socket) {
                        closeSocketQuietly(socket);
                    }
                }
                return;
            } catch (IOException e) {
                if (socket.isClosed()) {
                    return;
                }
            }
        }
    }

    private void closeLoopbackLocked() {
        if (loopbackSocket != null) {
            closeSocketQuietly(loopbackSocket);
            loopbackSocket = null;
        }
        callbackUrlRef.set(null);
        if (callbackLatch != null) {
            callbackLatch.countDown();
            callbackLatch = null;
        }
    }

    private static void closeSocketQuietly(ServerSocket socket) {
        try {
            socket.close();
        } catch (IOException ignored) {
            // Closing during teardown/stop; nothing actionable left.
        }
    }

    private static void sendHtmlResponse(Socket client, String status, String html) throws IOException {
        byte[] body = html.getBytes(StandardCharsets.UTF_8);
        String headers = "HTTP/1.1 " + status + "\r\n"
                + "Content-Type: text/html; charset=utf-8\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        OutputStream out = client.getOutputStream();
        out.write(headers.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }

    private static String getSingleQueryParam(String query, String name) {
        String match = null;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            String key = eq >= 0 ? pair.substring(0, eq) : pair;
            if (!name.equals(urlDecode(key))) {
                continue;
            }
            if (match != null) {
                return null;
            }
            match = eq >= 0 ? urlDecode(pair.substring(eq + 1)) : "";
        }
        return match;
    }

    private static String urlDecode(String value) {
        try {
            return URLDecoder.decode(value, "UTF-8");
        } catch (Exception e) {
            return value;
        }
    }

    private static boolean constantTimeEquals(String a, String b) {
        return MessageDigest.isEqual(
                a.getBytes(StandardCharsets.UTF_8),
                b.getBytes(StandardCharsets.UTF_8));
    }

    private static SecretKey getOrCreateKeystoreMasterKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER);
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        }

        KeyGenerator keyGenerator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build();
        keyGenerator.init(spec);
        return keyGenerator.generateKey();
    }

    private static byte[] wrapKey(SecretKey masterKey, byte[] rawKey) throws Exception {
        Cipher cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, masterKey);
        byte[] iv = cipher.getIV();
        byte[] ciphertext = cipher.doFinal(rawKey);
        byte[] out = new byte[iv.length + ciphertext.length];
        System.arraycopy(iv, 0, out, 0, iv.length);
        System.arraycopy(ciphertext, 0, out, iv.length, ciphertext.length);
        return out;
    }

    private static byte[] unwrapKey(SecretKey masterKey, byte[] wrapped) throws Exception {
        if (wrapped.length <= GCM_IV_LENGTH_BYTES) {
            throw new IOException("Wrapped key file is corrupted");
        }
        Cipher cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION);
        GCMParameterSpec spec = new GCMParameterSpec(GCM_TAG_LENGTH_BITS, wrapped, 0, GCM_IV_LENGTH_BYTES);
        cipher.init(Cipher.DECRYPT_MODE, masterKey, spec);
        return cipher.doFinal(wrapped, GCM_IV_LENGTH_BYTES, wrapped.length - GCM_IV_LENGTH_BYTES);
    }

    private static void writeAtomic(File file, byte[] bytes) throws IOException {
        AtomicFile atomicFile = new AtomicFile(file);
        FileOutputStream fos = atomicFile.startWrite();
        try {
            fos.write(bytes);
            atomicFile.finishWrite(fos);
        } catch (IOException e) {
            atomicFile.failWrite(fos);
            throw e;
        }
    }

    private static byte[] readFileBytes(File file) throws IOException {
        AtomicFile atomicFile = new AtomicFile(file);
        try (FileInputStream fis = atomicFile.openRead()) {
            return readBoundedBytes(fis, MAX_HTTP_BODY_BYTES);
        }
    }

    private static String readBoundedString(InputStream in, int maxBytes) throws IOException {
        return new String(readBoundedBytes(in, maxBytes), StandardCharsets.UTF_8);
    }

    private static byte[] readBoundedBytes(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int total = 0;
        int read;
        while ((read = in.read(chunk)) != -1) {
            total += read;
            if (total > maxBytes) {
                throw new IOException("Response exceeds maximum allowed size");
            }
            buffer.write(chunk, 0, read);
        }
        return buffer.toByteArray();
    }
}
