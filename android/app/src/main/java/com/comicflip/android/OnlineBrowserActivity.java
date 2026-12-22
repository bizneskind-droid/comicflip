package com.comicflip.android;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.Menu;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import java.io.ByteArrayOutputStream;
import java.lang.ref.WeakReference;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

public class OnlineBrowserActivity extends AppCompatActivity {
    public static final String EXTRA_URL = "url";
    public static final String EXTRA_TITLE = "title";

    private static final int COLOR_GROUND = Color.parseColor("#0A0A0C");
    private static final int COLOR_TOPBAR = Color.parseColor("#141418");
    private static final int COLOR_PANEL = Color.parseColor("#141418");
    private static final int COLOR_LINE = Color.parseColor("#2A2A32");
    private static final int COLOR_INK = Color.parseColor("#F2F0E8");
    private static final int COLOR_MUTED = Color.parseColor("#908E86");
    private static final int COLOR_ACCENT = Color.parseColor("#E63B2E");
    private static final int MAX_CAPTURE_PX = 1400;
    private static final int JPEG_QUALITY = 82;

    private static final Pattern CHAPTER_URL_PATTERN = Pattern.compile(
            "(?i)(/chapter/|/read/|/v\\d+/c\\d+|/ch\\d+|/manga/[^/]+/\\d+|\\bchapter[-_=/]\\d+)");

    private static volatile WeakReference<OnlineBrowserActivity> activeRef = new WeakReference<>(null);

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private WebView webView;
    private TextView titleView;
    private TextView bookmarkBtn;
    private ProgressBar pageProgress;

    private LinearLayout visionPanel;
    private TextView visionTitleView;
    private ProgressBar visionSpinner;
    private TextView visionBodyView;

    private String currentUrl = "";
    private String currentTitle = "";
    private String lastRecentUrl = "";
    private volatile String activeVisionRequestId = "";

    public static void deliverVisionResult(String requestId, String text, String error) {
        OnlineBrowserActivity activity = activeRef.get();
        if (activity == null) {
            return;
        }
        activity.runOnUiThread(() -> activity.applyVisionResult(requestId, text, error));
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeRef = new WeakReference<>(this);

        String initialUrl = getIntent().getStringExtra(EXTRA_URL);
        String initialTitle = getIntent().getStringExtra(EXTRA_TITLE);
        if (!OnlineBrowserPlugin.isAllowedHttpsUrl(initialUrl)) {
            Toast.makeText(this, "Недопустимая ссылка", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }

        currentUrl = initialUrl;
        currentTitle = initialTitle != null ? initialTitle : "";

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(COLOR_GROUND);
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        View topBar = buildTopBar();
        root.addView(topBar);

        View divider = new View(this);
        divider.setBackgroundColor(COLOR_LINE);
        root.addView(divider, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 1));

        pageProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        pageProgress.setMax(100);
        pageProgress.setProgressTintList(android.content.res.ColorStateList.valueOf(COLOR_ACCENT));
        pageProgress.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(COLOR_TOPBAR));
        pageProgress.setVisibility(View.GONE);
        root.addView(pageProgress, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(2)));

        FrameLayout stage = new FrameLayout(this);
        stage.setBackgroundColor(COLOR_GROUND);
        LinearLayout.LayoutParams stageParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        root.addView(stage, stageParams);

        webView = new WebView(this);
        webView.setBackgroundColor(COLOR_GROUND);
        configureWebView(webView);
        stage.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        visionPanel = buildVisionPanel();
        FrameLayout.LayoutParams panelParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM);
        stage.addView(visionPanel, panelParams);

        setContentView(root);

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, windowInsets) -> {
            Insets insets = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
            v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        updateHeaderTitle(initialTitle, initialUrl);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (visionPanel.getVisibility() == View.VISIBLE) {
                    hideVisionPanel();
                    return;
                }
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                    return;
                }
                finish();
            }
        });

        webView.loadUrl(initialUrl);
    }

    private View buildTopBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(COLOR_TOPBAR);
        bar.setPadding(dp(4), 0, dp(4), 0);
        bar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(52)));

        TextView backBtn = createBarButton("‹", 24f, COLOR_INK);
        backBtn.setContentDescription("Назад");
        backBtn.setOnClickListener(v -> {
            if (webView != null && webView.canGoBack()) {
                webView.goBack();
            } else {
                finish();
            }
        });
        bar.addView(backBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        titleView = new TextView(this);
        titleView.setTextColor(COLOR_INK);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f);
        titleView.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleView.setPadding(dp(4), 0, dp(8), 0);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        bar.addView(titleView, titleParams);

        bookmarkBtn = createBarButton("♡", 20f, COLOR_INK);
        bookmarkBtn.setContentDescription("Сохранить закладку");
        bookmarkBtn.setOnClickListener(v -> handleBookmarkTap());
        bar.addView(bookmarkBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        TextView aiBtn = createBarButton("ИИ", 13f, COLOR_ACCENT);
        aiBtn.setTypeface(Typeface.DEFAULT_BOLD);
        aiBtn.setContentDescription("ИИ-ассистент");
        aiBtn.setOnClickListener(this::showVisionMenu);
        bar.addView(aiBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        TextView closeBtn = createBarButton("×", 24f, COLOR_MUTED);
        closeBtn.setContentDescription("Закрыть");
        closeBtn.setOnClickListener(v -> finish());
        bar.addView(closeBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        return bar;
    }

    private TextView createBarButton(String label, float textSizeSp, int color) {
        TextView btn = new TextView(this);
        btn.setText(label);
        btn.setTextColor(color);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, textSizeSp);
        btn.setGravity(Gravity.CENTER);
        btn.setClickable(true);
        btn.setFocusable(true);
        TypedValue outValue = new TypedValue();
        getTheme().resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, outValue, true);
        btn.setBackgroundResource(outValue.resourceId);
        return btn;
    }

    private LinearLayout buildVisionPanel() {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackgroundColor(COLOR_PANEL);
        panel.setVisibility(View.GONE);
        panel.setElevation(dp(8));

        View topRule = new View(this);
        topRule.setBackgroundColor(COLOR_ACCENT);
        panel.addView(topRule, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(2)));

        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(14), dp(10), dp(8), dp(6));

        visionTitleView = new TextView(this);
        visionTitleView.setTextColor(COLOR_INK);
        visionTitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        visionTitleView.setTypeface(Typeface.DEFAULT_BOLD);
        header.addView(visionTitleView, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        visionSpinner = new ProgressBar(this, null, android.R.attr.progressBarStyleSmall);
        visionSpinner.setVisibility(View.GONE);
        LinearLayout.LayoutParams spinParams = new LinearLayout.LayoutParams(dp(20), dp(20));
        spinParams.setMarginEnd(dp(8));
        header.addView(visionSpinner, spinParams);

        TextView dismissBtn = createBarButton("×", 22f, COLOR_MUTED);
        dismissBtn.setContentDescription("Скрыть");
        dismissBtn.setOnClickListener(v -> hideVisionPanel());
        header.addView(dismissBtn, new LinearLayout.LayoutParams(dp(36), dp(36)));

        panel.addView(header);

        ScrollView scroll = new ScrollView(this);
        int maxPanelBodyPx = (int) (getResources().getDisplayMetrics().heightPixels * 0.42f);
        scroll.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        scroll.setPadding(dp(14), dp(2), dp(14), dp(16));
        scroll.setVerticalScrollBarEnabled(true);

        visionBodyView = new TextView(this);
        visionBodyView.setTextColor(COLOR_INK);
        visionBodyView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        visionBodyView.setLineSpacing(dp(2), 1.15f);
        visionBodyView.setTextIsSelectable(true);
        visionBodyView.setMaxHeight(maxPanelBodyPx);
        scroll.addView(visionBodyView, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        panel.addView(scroll);
        return panel;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView(WebView view) {
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(view, true);

        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) {
                    return true;
                }
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
                String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";

                if ("https".equals(scheme) && OnlineBrowserPlugin.isAllowedHost(host)) {
                    return false;
                }

                if ("http".equals(scheme) || "https".equals(scheme)) {
                    promptOpenExternal(uri);
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView v, String url, Bitmap favicon) {
                super.onPageStarted(v, url, favicon);
                if (url != null) {
                    currentUrl = url;
                    updateHeaderTitle(currentTitle, url);
                }
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                super.onPageFinished(v, url);
                if (url != null) {
                    currentUrl = url;
                }
                String pageTitle = v.getTitle();
                if (pageTitle != null && !pageTitle.trim().isEmpty()) {
                    currentTitle = pageTitle.trim();
                }
                updateHeaderTitle(currentTitle, currentUrl);
                maybeEmitRecent(currentUrl, currentTitle);
            }
        });

        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView v, int newProgress) {
                if (pageProgress == null) {
                    return;
                }
                if (newProgress >= 100) {
                    pageProgress.setVisibility(View.GONE);
                } else {
                    pageProgress.setVisibility(View.VISIBLE);
                    pageProgress.setProgress(newProgress);
                }
            }

            @Override
            public void onReceivedTitle(WebView v, String title) {
                if (title != null && !title.trim().isEmpty()) {
                    currentTitle = title.trim();
                    updateHeaderTitle(currentTitle, currentUrl);
                }
            }
        });
    }

    private void promptOpenExternal(Uri uri) {
        new AlertDialog.Builder(this)
                .setTitle("Внешняя ссылка")
                .setMessage("Открыть " + uri.getHost() + " во внешнем браузере?")
                .setPositiveButton("Открыть", (dialog, which) -> {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                        startActivity(intent);
                    } catch (ActivityNotFoundException e) {
                        Toast.makeText(this, "Нет приложения для открытия ссылки", Toast.LENGTH_SHORT).show();
                    }
                })
                .setNegativeButton("Отмена", null)
                .show();
    }

    private void updateHeaderTitle(String title, String url) {
        if (titleView == null) {
            return;
        }
        String display = title != null && !title.trim().isEmpty() ? title.trim() : extractHost(url);
        titleView.setText(display);
    }

    private void handleBookmarkTap() {
        String url = webView != null && webView.getUrl() != null ? webView.getUrl() : currentUrl;
        String title = webView != null && webView.getTitle() != null && !webView.getTitle().trim().isEmpty()
                ? webView.getTitle().trim()
                : (currentTitle.isEmpty() ? extractHost(url) : currentTitle);

        OnlineBrowserPlugin.emitBookmark(url, title);
        bookmarkBtn.setText("♥");
        bookmarkBtn.setTextColor(COLOR_ACCENT);
        Toast.makeText(this, "Сохранено в онлайн-закладки", Toast.LENGTH_SHORT).show();
    }

    private void maybeEmitRecent(String url, String title) {
        if (url == null || url.isEmpty() || url.equals(lastRecentUrl)) {
            return;
        }
        if (CHAPTER_URL_PATTERN.matcher(url).find()) {
            lastRecentUrl = url;
            OnlineBrowserPlugin.emitRecent(url, title != null && !title.isEmpty() ? title : extractHost(url));
        }
    }

    private void showVisionMenu(View anchor) {
        PopupMenu menu = new PopupMenu(this, anchor);
        menu.getMenu().add(Menu.NONE, 1, 1, "Перевести экран");
        menu.getMenu().add(Menu.NONE, 2, 2, "Кто это?");
        menu.getMenu().add(Menu.NONE, 3, 3, "Объясни сцену");
        menu.setOnMenuItemClickListener(item -> {
            switch (item.getItemId()) {
                case 1:
                    captureAndRequestVision("translate", "Перевод экрана");
                    return true;
                case 2:
                    captureAndRequestVision("who", "Кто это?");
                    return true;
                case 3:
                    captureAndRequestVision("explain", "Объясни сцену");
                    return true;
                default:
                    return false;
            }
        });
        menu.show();
    }

    private void captureAndRequestVision(String mode, String label) {
        if (webView == null || webView.getWidth() <= 0 || webView.getHeight() <= 0) {
            Toast.makeText(this, "Страница ещё не готова", Toast.LENGTH_SHORT).show();
            return;
        }

        String requestId = UUID.randomUUID().toString();
        activeVisionRequestId = requestId;
        showVisionLoading(label);

        final Bitmap captured;
        try {
            captured = Bitmap.createBitmap(webView.getWidth(), webView.getHeight(), Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(captured);
            webView.draw(canvas);
        } catch (OutOfMemoryError | IllegalArgumentException e) {
            applyVisionResult(requestId, null, "Не удалось сделать снимок экрана: " + e.getMessage());
            return;
        }

        final String snapshotTitle = currentTitle.isEmpty() ? extractHost(currentUrl) : currentTitle;

        executor.execute(() -> {
            Bitmap scaled = null;
            try {
                int w = captured.getWidth();
                int h = captured.getHeight();
                int maxDim = Math.max(w, h);
                Bitmap target = captured;

                if (maxDim > MAX_CAPTURE_PX) {
                    float scale = (float) MAX_CAPTURE_PX / maxDim;
                    int nw = Math.max(1, Math.round(w * scale));
                    int nh = Math.max(1, Math.round(h * scale));
                    scaled = Bitmap.createScaledBitmap(captured, nw, nh, true);
                    target = scaled;
                }

                ByteArrayOutputStream out = new ByteArrayOutputStream();
                target.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out);
                String b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                String dataUrl = "data:image/jpeg;base64," + b64;

                OnlineBrowserPlugin.emitVisionRequest(requestId, dataUrl, snapshotTitle, mode);
            } catch (Exception e) {
                runOnUiThread(() -> applyVisionResult(requestId, null, "Ошибка кодирования изображения: " + e.getMessage()));
            } finally {
                if (scaled != null && scaled != captured && !scaled.isRecycled()) {
                    scaled.recycle();
                }
                if (!captured.isRecycled()) {
                    captured.recycle();
                }
            }
        });
    }

    private void showVisionLoading(String label) {
        visionTitleView.setText(label);
        visionSpinner.setVisibility(View.VISIBLE);
        visionBodyView.setTextColor(COLOR_MUTED);
        visionBodyView.setText("Анализ экрана...");
        visionPanel.setVisibility(View.VISIBLE);
    }

    private void applyVisionResult(String requestId, String text, String error) {
        if (!requestId.equals(activeVisionRequestId)) {
            return;
        }
        visionSpinner.setVisibility(View.GONE);
        visionPanel.setVisibility(View.VISIBLE);

        if (error != null && !error.trim().isEmpty()) {
            visionBodyView.setTextColor(COLOR_ACCENT);
            visionBodyView.setText(error.trim());
        } else if (text != null && !text.trim().isEmpty()) {
            visionBodyView.setTextColor(COLOR_INK);
            visionBodyView.setText(text.trim());
        } else {
            visionBodyView.setTextColor(COLOR_MUTED);
            visionBodyView.setText("Пустой ответ от ИИ.");
        }
    }

    private void hideVisionPanel() {
        visionPanel.setVisibility(View.GONE);
        visionSpinner.setVisibility(View.GONE);
        activeVisionRequestId = "";
    }

    private String extractHost(String url) {
        if (url == null || url.isEmpty()) {
            return "Онлайн";
        }
        try {
            String host = Uri.parse(url).getHost();
            return host != null && !host.isEmpty() ? host : "Онлайн";
        } catch (Exception e) {
            return "Онлайн";
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    @Override
    protected void onDestroy() {
        OnlineBrowserActivity current = activeRef.get();
        if (current == this) {
            activeRef.clear();
        }
        executor.shutdownNow();
        if (webView != null) {
            webView.stopLoading();
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
