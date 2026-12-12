package app.monthwise;

import android.accounts.AccountManager;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Budgetwise, full screen. The web app at the root of the repository is bundled in the APK's assets and served from
 * https://appassets.androidplatform.net (the host Android sets aside for an app's own files), so it has a proper
 * origin for its saved figures and works offline. It never goes online itself: only the Google Drive backups do,
 * from here (DriveBackup).
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/index.html";
    private static final int PICK_FILE = 1, SAVE_FILE = 2, PICK_ACCOUNT = 3, GOOGLE_ASKS = 4;

    private WebView web;
    private ValueCallback<Uri[]> picking;
    private String saving;
    /** What to do again once Google's own screen (an account's consent) comes back: connect, restore or now. */
    private String waiting;
    private String waitingAccount;
    private final ExecutorService work = Executors.newSingleThreadExecutor();

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // the figures (localStorage)
        s.setAllowFileAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100); // Nova's type is set to the pixel; the phone's font size would break its layout

        web.addJavascriptInterface(new Bridge(), "MonthAndroid");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.loadUrl(HOME);
        DriveBackup.onChange = () -> runOnUiThread(this::tellPage);
    }

    @Override
    protected void onPause() {
        // save the figures now, not a moment later, in case Android closes the app while it's in the background
        web.evaluateJavascript("window.MonthStore && MonthStore.saveNow()", null);
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        tellPage(); // a scheduled backup may have run meanwhile
    }

    @Override
    protected void onDestroy() {
        DriveBackup.onChange = null;
        work.shutdown();
        web.destroy();
        super.onDestroy();
    }

    /** Back closes the open dialog, then returns to the planner, then leaves the app. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.MonthApp && MonthApp.back ? MonthApp.back() : false", (handled) -> {
            if (!"true".equals(handled)) super.onBackPressed();
        });
    }

    private void tellPage() {
        if (web != null) web.evaluateJavascript("window.MonthApp && MonthApp.backupChanged()", null);
    }

    private void toast(int text) {
        runOnUiThread(() -> Toast.makeText(this, text, Toast.LENGTH_LONG).show());
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK_FILE) {
            if (picking != null) picking.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            picking = null;
        } else if (request == SAVE_FILE) {
            String text = saving;
            saving = null;
            if (result != RESULT_OK || data == null || data.getData() == null || text == null) return;
            try (OutputStream out = getContentResolver().openOutputStream(data.getData(), "wt")) {
                if (out == null) throw new IOException("no stream");
                out.write(text.getBytes(StandardCharsets.UTF_8));
                Toast.makeText(this, R.string.saved, Toast.LENGTH_SHORT).show();
            } catch (IOException e) {
                Toast.makeText(this, R.string.save_failed, Toast.LENGTH_LONG).show();
            }
        } else if (request == PICK_ACCOUNT) {
            String name = result == RESULT_OK && data != null ? data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME) : null;
            if (name != null) drive("connect", name);
        } else if (request == GOOGLE_ASKS) {
            String what = waiting, account = waitingAccount;
            waiting = null;
            waitingAccount = null;
            if (result == RESULT_OK && what != null) drive(what, account);
            else if (what != null) {
                // Google's screen closed without a yes: cancelled, or, when it closes on its own, Google Cloud has no
                // client for this package and signing key yet. Said on the card, with the two values to register.
                DriveBackup.failed(this, getString(R.string.err_consent), "connect".equals(what));
                if (!"now".equals(what)) toast(R.string.not_connected);
            }
        }
    }

    /**
     * Connects Drive, restores from it or backs up now, away from the screen's thread; when Google first wants the
     * user's say (which account, and that Budgetwise may keep its own files in it), shows its screen and carries on
     * after it.
     */
    private void drive(String what, String account) {
        DriveBackup.busy = true;
        tellPage();
        work.execute(() -> {
            try {
                DriveBackup.token(this, account); // Google's yes, asked for once
                if ("connect".equals(what)) {
                    DriveBackup.prefs(this).edit().putString("account", account).remove("error").putBoolean("setup", false).apply();
                    DriveBackup.schedule(this);
                    // a new phone: what's in Drive comes first, before anything replaces it
                    String found = DriveBackup.download(this, account);
                    DriveBackup.busy = false;
                    if (found != null) offer(found);
                    else DriveBackup.run(this, true);
                } else if ("restore".equals(what)) {
                    String found = DriveBackup.download(this, account);
                    if (found != null) offer(found);
                    else toast(R.string.no_backup_found);
                } else {
                    DriveBackup.run(this, true);
                }
            } catch (DriveBackup.NeedsUser e) {
                runOnUiThread(() -> {
                    waiting = what;
                    waitingAccount = account;
                    try {
                        startActivityForResult(e.intent, GOOGLE_ASKS);
                    } catch (ActivityNotFoundException x) {
                        toast(R.string.not_connected);
                    }
                });
            } catch (DriveBackup.Failed e) {
                DriveBackup.failed(this, e.getMessage(), e.setup);
                if ("connect".equals(what) || "restore".equals(what)) toast(e.setup ? R.string.setup_needed : R.string.not_connected);
            } catch (Exception e) {
                // neither Google's nor Drive's own answer (those arrive as Failed): name it, so it can be looked into
                String m = e.getMessage();
                DriveBackup.failed(this, getString(R.string.err_other, e.getClass().getSimpleName() + (m == null ? "" : ": " + m)), false);
                if (!"now".equals(what)) toast(R.string.not_connected);
            } finally {
                DriveBackup.busy = false;
                DriveBackup.changed();
            }
        });
    }

    /** A backup from Drive: the page asks before it replaces what is on the phone. */
    private void offer(String text) {
        String quoted = JSONObject.quote(text);
        runOnUiThread(() -> web.evaluateJavascript("window.MonthApp && MonthApp.restoreFrom(" + quoted + ")", null));
    }

    /** What the page can ask of the app: window.MonthAndroid. */
    private class Bridge {
        /** The app's language, first choice first (e.g. "es-CO,en-US"): the phone's, or the one picked for this app
         *  in Settings, Apps, Budgetwise, Language. The page shows Spanish when it starts with "es". */
        @JavascriptInterface
        public String locale() {
            return getResources().getConfiguration().getLocales().toLanguageTags();
        }

        /** A light tick as a button or a switch answers: the phone's own touch feedback, so it follows Settings,
         *  Sound and vibration, and asks for no permission. "tap", "switch", or "step" for a held stepper. */
        @JavascriptInterface
        public void feel(String kind) {
            final int tick;
            if ("switch".equals(kind)) {
                tick = Build.VERSION.SDK_INT >= 34 ? HapticFeedbackConstants.SEGMENT_TICK : HapticFeedbackConstants.CONTEXT_CLICK;
            } else if ("step".equals(kind)) {
                tick = Build.VERSION.SDK_INT >= 34 ? HapticFeedbackConstants.SEGMENT_FREQUENT_TICK : HapticFeedbackConstants.CLOCK_TICK;
            } else {
                tick = HapticFeedbackConstants.CONTEXT_CLICK;
            }
            web.post(() -> web.performHapticFeedback(tick));
        }

        /** Save a backup: the system's "save as" screen, then the file is written where the user chose. */
        @JavascriptInterface
        public void save(String name, String text) {
            runOnUiThread(() -> {
                saving = text;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/json")
                        .putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(i, SAVE_FILE);
                } catch (ActivityNotFoundException e) {
                    saving = null;
                    Toast.makeText(MainActivity.this, R.string.no_saver, Toast.LENGTH_LONG).show();
                }
            });
        }

        /** Every save: the figures, for the Drive backups and Android's own backup. */
        @JavascriptInterface
        public void snapshot(String json) {
            try {
                DriveBackup.keep(MainActivity.this, json);
            } catch (IOException e) {
                // the browser storage still has them; the next save tries again
            }
        }

        /** The figures Android's own backup brought back to a new phone (or after a reinstall), or "". */
        @JavascriptInterface
        public String restored() {
            String s = DriveBackup.kept(MainActivity.this);
            return s == null ? "" : s;
        }

        @JavascriptInterface
        public String backupState() {
            return DriveBackup.state(MainActivity.this);
        }

        /** Connect Google Drive: the system's account picker, then Google's consent, then a first backup. */
        @JavascriptInterface
        public void backupConnect() {
            runOnUiThread(() -> {
                Intent pick = AccountManager.newChooseAccountIntent(null, null, new String[] {"com.google"},
                        null, null, null, null);
                try {
                    startActivityForResult(pick, PICK_ACCOUNT);
                } catch (ActivityNotFoundException e) {
                    toast(R.string.not_connected);
                }
            });
        }

        /** How often ("off", "daily", "weekly", "monthly") and on which networks. */
        @JavascriptInterface
        public void backupSet(String frequency, boolean wifiOnly) {
            String f = frequency == null ? "daily" : frequency.toLowerCase(Locale.ROOT);
            if (!f.matches("off|daily|weekly|monthly")) f = "daily";
            DriveBackup.prefs(MainActivity.this).edit().putString("frequency", f).putBoolean("wifiOnly", wifiOnly).apply();
            DriveBackup.schedule(MainActivity.this);
            DriveBackup.changed();
        }

        @JavascriptInterface
        public void backupNow() {
            String account = DriveBackup.account(MainActivity.this);
            if (account != null && !DriveBackup.busy) runOnUiThread(() -> drive("now", account));
        }

        @JavascriptInterface
        public void backupRestore() {
            String account = DriveBackup.account(MainActivity.this);
            if (account != null && !DriveBackup.busy) runOnUiThread(() -> drive("restore", account));
        }

        /** Stops the backups and forgets the account here; what is already in Drive stays there. */
        @JavascriptInterface
        public void backupDisconnect() {
            DriveBackup.prefs(MainActivity.this).edit().remove("account").remove("error").putBoolean("setup", false)
                    .putLong("last", 0).putLong("lastSize", 0).apply();
            DriveBackup.schedule(MainActivity.this);
            DriveBackup.changed();
        }
    }

    private class Chrome extends WebChromeClient {
        /** Restore from a file: the page's file input opens the system's file picker. */
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (picking != null) picking.onReceiveValue(null);
            picking = callback;
            Intent i = new Intent(Intent.ACTION_GET_CONTENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*"); // backups often come back from cloud drives without a JSON type
            try {
                startActivityForResult(i, PICK_FILE);
                return true;
            } catch (ActivityNotFoundException e) {
                picking = null;
                return false;
            }
        }
    }

    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (HOST.equals(u.getHost())) return asset(u.getPath());
            return null;
        }

        /** Links out of the app open in the browser. */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (HOST.equals(u.getHost())) return false;
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, u));
            } catch (ActivityNotFoundException e) { /* nothing can open it */ }
            return true;
        }
    }

    /** One of the app's own files, from the APK's assets. */
    private WebResourceResponse asset(String path) {
        String p = path == null || path.equals("/") ? "index.html" : path.replaceFirst("^/+", "");
        String type = typeOf(p);
        String enc = type.startsWith("text/") || type.contains("json") || type.contains("svg") ? "UTF-8" : null;
        try {
            InputStream in = getAssets().open(p);
            return new WebResourceResponse(type, enc, in);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", new HashMap<>(),
                    new ByteArrayInputStream(new byte[0]));
        }
    }

    private static String typeOf(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }
}
