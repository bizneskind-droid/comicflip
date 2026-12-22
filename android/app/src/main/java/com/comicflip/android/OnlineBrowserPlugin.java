package com.comicflip.android;

import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.lang.ref.WeakReference;
import java.util.Locale;

@CapacitorPlugin(name = "OnlineBrowser")
public class OnlineBrowserPlugin extends Plugin {
    private static final String[] ALLOWED_DOMAINS = new String[] {
            "com-x.life",
            "mangalib.me",
            "mangalib.org",
            "remanga.org",
            "mangadex.org"
    };

    private static volatile WeakReference<OnlineBrowserPlugin> instanceRef = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        instanceRef = new WeakReference<>(this);
    }

    @Override
    protected void handleOnDestroy() {
        OnlineBrowserPlugin current = instanceRef.get();
        if (current == this) {
            instanceRef.clear();
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "");

        if (!isAllowedHttpsUrl(url)) {
            call.reject("URL is not an allowed HTTPS online source");
            return;
        }

        Intent intent = new Intent(getContext(), OnlineBrowserActivity.class);
        intent.putExtra(OnlineBrowserActivity.EXTRA_URL, url);
        if (title != null && !title.isEmpty()) {
            intent.putExtra(OnlineBrowserActivity.EXTRA_TITLE, title);
        }
        if (getActivity() != null) {
            getActivity().startActivity(intent);
        } else {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void deliverVisionResult(PluginCall call) {
        String requestId = call.getString("requestId", "");
        String text = call.getString("text", null);
        String error = call.getString("error", null);

        if (requestId == null || requestId.isEmpty()) {
            call.reject("Missing requestId");
            return;
        }

        OnlineBrowserActivity.deliverVisionResult(requestId, text, error);
        call.resolve();
    }

    public static boolean isAllowedHost(String host) {
        if (host == null || host.isEmpty()) {
            return false;
        }
        String normalized = host.toLowerCase(Locale.ROOT);
        for (String domain : ALLOWED_DOMAINS) {
            if (normalized.equals(domain) || normalized.endsWith("." + domain)) {
                return true;
            }
        }
        return false;
    }

    public static boolean isAllowedHttpsUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            return false;
        }
        Uri uri = Uri.parse(rawUrl.trim());
        if (!"https".equalsIgnoreCase(uri.getScheme())) {
            return false;
        }
        if (uri.getUserInfo() != null) {
            return false;
        }
        return isAllowedHost(uri.getHost());
    }

    public static void emitBookmark(String url, String title) {
        OnlineBrowserPlugin plugin = instanceRef.get();
        if (plugin == null) {
            return;
        }
        JSObject data = new JSObject();
        data.put("url", url != null ? url : "");
        data.put("title", title != null ? title : "");
        plugin.notifyListeners("onlineBookmark", data);
    }

    public static void emitRecent(String url, String title) {
        OnlineBrowserPlugin plugin = instanceRef.get();
        if (plugin == null) {
            return;
        }
        JSObject data = new JSObject();
        data.put("url", url != null ? url : "");
        data.put("title", title != null ? title : "");
        plugin.notifyListeners("onlineRecent", data);
    }

    public static void emitVisionRequest(String requestId, String imageDataUrl, String title, String mode) {
        OnlineBrowserPlugin plugin = instanceRef.get();
        if (plugin == null) {
            return;
        }
        JSObject data = new JSObject();
        data.put("requestId", requestId != null ? requestId : "");
        data.put("imageDataUrl", imageDataUrl != null ? imageDataUrl : "");
        data.put("title", title != null ? title : "");
        data.put("mode", mode != null ? mode : "translate");
        plugin.notifyListeners("onlineVisionRequest", data);
    }
}
