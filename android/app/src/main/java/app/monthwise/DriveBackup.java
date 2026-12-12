package app.monthwise;

import android.accounts.Account;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;

import com.google.android.gms.auth.GoogleAuthException;
import com.google.android.gms.auth.GoogleAuthUtil;
import com.google.android.gms.auth.UserRecoverableAuthException;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.UUID;

/**
 * Backups to the user's own Google Drive, the way a chat app keeps its chats: one file in a folder of the app's own,
 * replaced on each backup (Drive keeps its earlier versions for a while), on a schedule the user picks.
 *
 * <ul>
 *   <li>The page writes all of its figures to {@code files/backup/snapshot.json} on every save ({@link #keep}). That
 *       file is what goes to Drive, and what Android's own backup keeps (res/xml/data_extraction_rules.xml).</li>
 *   <li>Access is the {@code drive.file} scope: the app sees only the files it made, nothing else in the Drive.
 *       The account is chosen once with the system's account picker; afterwards a token for it comes without asking
 *       ({@link GoogleAuthUtil}), so a scheduled backup ({@link BackupJob}) runs with the app closed.</li>
 *   <li>Drive is reached with its REST API (googleapis.com/drive/v3), no other library.</li>
 * </ul>
 *
 * The lines above "Everything below" are the app's own; the rest is the same in each app that backs up this way.
 */
final class DriveBackup {
    static final String FOLDER = "Budgetwise";
    static final String FILE = "Budgetwise backup.json";
    /** The names from before the app was renamed (Monthwise, until December 2026): a folder or backup found under one
     *  is still the app's, and takes the new name the next time it is reached. */
    static final String OLD_FOLDER = "Monthwise";
    static final String OLD_FILE = "Monthwise backup.json";
    static final int JOB_ID = 4021;

    // Everything below is the same in each app that backs up this way.
    static final String SCOPE = "oauth2:https://www.googleapis.com/auth/drive.file";
    private static final String FILES = "https://www.googleapis.com/drive/v3/files";
    private static final String UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
    private static final String FOLDER_TYPE = "application/vnd.google-apps.folder";
    private static final long DAY = 86_400_000L;

    static final int OK = 0, SKIPPED = 1, RETRY = 2, FAILED = 3;

    /** A backup or restore running now; the page shows "Working…". */
    static volatile boolean busy;
    /** Told when anything shown about the backup changes (the activity passes it on to the page). */
    static volatile Runnable onChange;

    private DriveBackup() {}

    /** Google wants the user to choose or agree to something first: the screen to show them. */
    static final class NeedsUser extends Exception {
        final Intent intent;
        NeedsUser(Intent intent) {
            super("needs the user");
            this.intent = intent;
        }
    }

    /** It didn't work: why, in words for the page; whether trying again later may help; whether it's the setup. */
    static final class Failed extends Exception {
        final boolean retry, setup;
        Failed(String why, boolean retry, boolean setup) {
            super(why);
            this.retry = retry;
            this.setup = setup;
        }
    }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("drive_backup", Context.MODE_PRIVATE);
    }

    static void changed() {
        Runnable r = onChange;
        if (r != null) r.run();
    }

    // ------------------------------------------------------------------ the snapshot the page keeps

    static File snapshot(Context c) {
        return new File(new File(c.getFilesDir(), "backup"), "snapshot.json");
    }

    /** Writes the page's figures where the backups take them from, whole or not at all. */
    static synchronized void keep(Context c, String json) throws IOException {
        File f = snapshot(c);
        File dir = f.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("no folder");
        File tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(json.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
        if (!tmp.renameTo(f)) throw new IOException("couldn't replace the snapshot");
    }

    /** The last figures the page kept, or null. */
    static synchronized String kept(Context c) {
        File f = snapshot(c);
        if (!f.isFile()) return null;
        try (InputStream in = new FileInputStream(f)) {
            return new String(readAll(in), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null;
        }
    }

    /** A first start's figures, nothing typed in yet: never worth replacing a backup with. */
    static boolean untouched(String json) {
        try {
            return json == null || new JSONObject(json).optBoolean("fresh", false);
        } catch (JSONException e) {
            return true;
        }
    }

    // ------------------------------------------------------------------ the settings and what the page shows

    static String account(Context c) {
        return prefs(c).getString("account", null);
    }

    static String frequency(Context c) {
        return prefs(c).getString("frequency", "daily");
    }

    static long interval(String frequency) {
        switch (frequency) {
            case "weekly": return 7 * DAY;
            case "monthly": return 30 * DAY;
            case "off": return 0;
            default: return DAY;
        }
    }

    /** What the page's Settings show: {connected, account, frequency, wifiOnly, last, lastSize, lastError, busy,
     *  setupNeeded, package, sha1}. */
    static String state(Context c) {
        SharedPreferences p = prefs(c);
        JSONObject o = new JSONObject();
        try {
            String account = account(c);
            o.put("connected", account != null);
            o.put("account", account == null ? JSONObject.NULL : account);
            o.put("frequency", frequency(c));
            o.put("wifiOnly", p.getBoolean("wifiOnly", false));
            o.put("last", p.getLong("last", 0));
            o.put("lastSize", p.getLong("lastSize", 0));
            String error = p.getString("error", null);
            o.put("lastError", error == null ? JSONObject.NULL : error);
            o.put("busy", busy);
            boolean setup = p.getBoolean("setup", false);
            o.put("setupNeeded", setup);
            o.put("package", c.getPackageName());
            o.put("sha1", setup ? sha1(c) : "");
        } catch (JSONException e) {
            // every value above is a plain one
        }
        return o.toString();
    }

    static void failed(Context c, String why, boolean setup) {
        prefs(c).edit().putString("error", why).putBoolean("setup", setup).apply();
        changed();
    }

    /** The app's signing certificate's SHA-1, as Google Cloud asks for it (AB:CD:…). */
    @SuppressWarnings("deprecation")
    static String sha1(Context c) {
        try {
            PackageManager pm = c.getPackageManager();
            Signature[] signers;
            if (Build.VERSION.SDK_INT >= 28) {
                PackageInfo pi = pm.getPackageInfo(c.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
                signers = pi.signingInfo.getApkContentsSigners();
            } else {
                signers = pm.getPackageInfo(c.getPackageName(), PackageManager.GET_SIGNATURES).signatures;
            }
            byte[] d = MessageDigest.getInstance("SHA-1").digest(signers[0].toByteArray());
            StringBuilder s = new StringBuilder();
            for (byte b : d) s.append(s.length() > 0 ? ":" : "").append(String.format(Locale.ROOT, "%02X", b));
            return s.toString();
        } catch (Exception e) {
            return "";
        }
    }

    // ------------------------------------------------------------------ the schedule

    /** Sets the scheduled backup to the chosen frequency and network, or stops it. */
    static void schedule(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js == null) return;
        long every = interval(frequency(c));
        if (account(c) == null || every == 0) {
            js.cancel(JOB_ID);
            return;
        }
        boolean wifi = prefs(c).getBoolean("wifiOnly", false);
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(c, BackupJob.class))
                .setPeriodic(every, Math.min(every / 4, 6 * 3_600_000L))
                .setRequiredNetworkType(wifi ? JobInfo.NETWORK_TYPE_UNMETERED : JobInfo.NETWORK_TYPE_ANY)
                .setRequiresBatteryNotLow(true)
                .setPersisted(true) // still scheduled after the phone restarts
                .build();
        js.schedule(job);
    }

    // ------------------------------------------------------------------ backing up and restoring

    /**
     * Sends the kept figures to Drive. A scheduled run (force false) skips when the last backup is recent enough, or
     * when nothing has been typed in yet (so a new phone never replaces a good backup with an empty start).
     */
    static int run(Context c, boolean force) {
        SharedPreferences p = prefs(c);
        String account = account(c);
        if (account == null) return FAILED;
        if (!force) {
            long every = interval(frequency(c));
            if (every == 0) return SKIPPED;
            if (System.currentTimeMillis() - p.getLong("last", 0) < every * 8 / 10) return SKIPPED;
        }
        String json = kept(c);
        if (json == null || (!force && untouched(json))) {
            if (json == null) failed(c, c.getString(R.string.err_nothing), false);
            return SKIPPED;
        }
        byte[] data = json.getBytes(StandardCharsets.UTF_8);
        busy = true;
        changed();
        try {
            Drive d = new Drive(c, account);
            String folder = d.folder(true);
            JSONObject file = d.find(folder);
            if (file == null) d.create(folder, data);
            else d.update(file.getString("id"), data);
            p.edit().putLong("last", System.currentTimeMillis()).putLong("lastSize", data.length)
                    .remove("error").putBoolean("setup", false).apply();
            return OK;
        } catch (NeedsUser e) {
            failed(c, c.getString(R.string.err_reconnect), false);
            return FAILED;
        } catch (Failed e) {
            failed(c, e.getMessage(), e.setup);
            return e.retry ? RETRY : FAILED;
        } catch (IOException e) {
            failed(c, c.getString(R.string.err_offline), false);
            return RETRY;
        } catch (JSONException | RuntimeException e) {
            failed(c, c.getString(R.string.err_drive, String.valueOf(e.getMessage())), false);
            return RETRY;
        } finally {
            busy = false;
            changed();
        }
    }

    /** The backup in Drive, as text, or null when there is none. */
    static String download(Context c, String account) throws NeedsUser, Failed, IOException, JSONException {
        Drive d = new Drive(c, account);
        String folder = d.folder(false);
        JSONObject file = folder == null ? null : d.find(folder);
        if (file == null) return null;
        Response r = d.call("GET", FILES + "/" + file.getString("id") + "?alt=media", null, null);
        return new String(r.body, StandardCharsets.UTF_8);
    }

    /** Is there a backup in Drive already? (A new phone, connecting: offer it before replacing it.) */
    static boolean exists(Context c, String account) throws NeedsUser, Failed, IOException, JSONException {
        Drive d = new Drive(c, account);
        String folder = d.folder(false);
        return folder != null && d.find(folder) != null;
    }

    /** A token for Drive in the account, asking nothing of the user once they've agreed. */
    static String token(Context c, String account) throws NeedsUser, Failed {
        try {
            return GoogleAuthUtil.getToken(c, new Account(account, "com.google"), SCOPE);
        } catch (UserRecoverableAuthException e) {
            Intent i = e.getIntent();
            if (i == null) throw new Failed(c.getString(R.string.err_reconnect), false, false);
            throw new NeedsUser(i);
        } catch (GoogleAuthException e) {
            String m = String.valueOf(e.getMessage());
            // the package and signing key aren't registered in a Google Cloud project, or the client is wrong
            // Google spells these either way ("UNREGISTERED_ON_API_CONSOLE", "UnregisteredOnApiConsole"): compare letters only
            String k = m.toUpperCase(Locale.ROOT).replaceAll("[^A-Z]", "");
            boolean setup = k.contains("UNREGISTERED") || k.contains("INVALIDAUDIENCE") || k.contains("INVALIDCLIENT")
                    || k.contains("DEVELOPERERROR");
            throw new Failed(setup ? c.getString(R.string.err_setup) : c.getString(R.string.err_google, m), false, setup);
        } catch (IOException e) {
            throw new Failed(c.getString(R.string.err_offline), true, false);
        }
    }

    // ------------------------------------------------------------------ Drive's REST API

    private static final class Response {
        final int code;
        final byte[] body;
        Response(int code, byte[] body) {
            this.code = code;
            this.body = body;
        }
        JSONObject json() throws JSONException {
            return new JSONObject(new String(body, StandardCharsets.UTF_8));
        }
    }

    /** One conversation with Drive, with a token that is renewed once if Drive turns it down. */
    private static final class Drive {
        private final Context c;
        private final String account;
        private String token;

        Drive(Context c, String account) throws NeedsUser, Failed {
            this.c = c;
            this.account = account;
            this.token = DriveBackup.token(c, account);
        }

        Response call(String method, String url, String type, byte[] body) throws NeedsUser, Failed, IOException {
            Response r = send(method, url, type, body);
            if (r.code == 401) {
                try {
                    GoogleAuthUtil.clearToken(c, token);
                } catch (GoogleAuthException e) {
                    // a fresh token is asked for all the same
                }
                token = DriveBackup.token(c, account);
                r = send(method, url, type, body);
            }
            if (r.code >= 400) throw problem(r);
            return r;
        }

        private Failed problem(Response r) {
            String reason = "";
            try {
                JSONObject e = r.json().getJSONObject("error");
                JSONArray errors = e.optJSONArray("errors");
                if (errors != null && errors.length() > 0) reason = errors.getJSONObject(0).optString("reason");
                if (reason.isEmpty()) reason = e.optString("status");
            } catch (JSONException e) {
                // not Drive's JSON
            }
            if (reason.equals("accessNotConfigured") || reason.equals("SERVICE_DISABLED")) {
                return new Failed(c.getString(R.string.err_api_off), false, true);
            }
            if (r.code == 401) return new Failed(c.getString(R.string.err_reconnect), false, false);
            boolean later = r.code == 429 || r.code >= 500 || reason.contains("RateLimit") || reason.equals("userRateLimitExceeded");
            return new Failed(c.getString(R.string.err_drive, r.code + (reason.isEmpty() ? "" : " " + reason)), later, false);
        }

        private Response send(String method, String url, String type, byte[] body) throws IOException {
            HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
            try {
                h.setConnectTimeout(20_000);
                h.setReadTimeout(60_000);
                if ("PATCH".equals(method)) {
                    h.setRequestMethod("POST"); // HttpURLConnection has no PATCH; Google's APIs take the override
                    h.setRequestProperty("X-HTTP-Method-Override", "PATCH");
                } else {
                    h.setRequestMethod(method);
                }
                h.setRequestProperty("Authorization", "Bearer " + token);
                if (body != null) {
                    h.setDoOutput(true);
                    h.setRequestProperty("Content-Type", type);
                    h.setFixedLengthStreamingMode(body.length);
                    try (OutputStream out = h.getOutputStream()) {
                        out.write(body);
                    }
                }
                int code = h.getResponseCode();
                InputStream in = code >= 400 ? h.getErrorStream() : h.getInputStream();
                return new Response(code, in == null ? new byte[0] : readAll(in));
            } finally {
                h.disconnect();
            }
        }

        private static String q(String s) {
            try {
                return URLEncoder.encode(s, "UTF-8");
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        }

        /** The app's folder in the Drive: the one it made before, or a new one (when make); null if none. */
        String folder(boolean make) throws NeedsUser, Failed, IOException, JSONException {
            SharedPreferences p = prefs(c);
            String known = p.getString("folder:" + account, null);
            if (known != null) {
                try {
                    JSONObject f = call("GET", FILES + "/" + known + "?fields=id,name,trashed", null, null).json();
                    if (!f.optBoolean("trashed")) {
                        renameOld(known, f.optString("name"), OLD_FOLDER, FOLDER);
                        return known;
                    }
                } catch (Failed e) {
                    if (e.retry || e.setup) throw e; // gone (404): look for it again
                }
            }
            String query = "mimeType='" + FOLDER_TYPE + "' and (" + named(FOLDER, OLD_FOLDER) + ") and trashed=false";
            JSONArray found = call("GET", FILES + "?spaces=drive&pageSize=1&fields=files(id,name)&q=" + q(query), null, null)
                    .json().getJSONArray("files");
            String id = null;
            if (found.length() > 0) {
                id = found.getJSONObject(0).getString("id");
                renameOld(id, found.getJSONObject(0).optString("name"), OLD_FOLDER, FOLDER);
            } else if (make) {
                JSONObject meta = new JSONObject().put("name", FOLDER).put("mimeType", FOLDER_TYPE);
                id = call("POST", FILES + "?fields=id", "application/json; charset=UTF-8",
                        meta.toString().getBytes(StandardCharsets.UTF_8)).json().getString("id");
            }
            if (id != null) p.edit().putString("folder:" + account, id).apply();
            return id;
        }

        /** The backup file in the folder, newest first: {id, size, modifiedTime}, or null. */
        JSONObject find(String folder) throws NeedsUser, Failed, IOException, JSONException {
            String query = "(" + named(FILE, OLD_FILE) + ") and '" + folder + "' in parents and trashed=false";
            JSONArray found = call("GET", FILES + "?spaces=drive&pageSize=1&orderBy=modifiedTime%20desc"
                    + "&fields=files(id,name,size,modifiedTime)&q=" + q(query), null, null).json().getJSONArray("files");
            if (found.length() == 0) return null;
            JSONObject file = found.getJSONObject(0);
            renameOld(file.getString("id"), file.optString("name"), OLD_FILE, FILE);
            return file;
        }

        /** A Drive query's name test: the name, or the old one (if the app had one). */
        private static String named(String name, String old) {
            return "name='" + name + "'" + (old == null ? "" : " or name='" + old + "'");
        }

        /** A folder or file the app made under its old name takes the new one. If Drive won't rename it, it keeps
         *  working under the old name. */
        void renameOld(String id, String name, String old, String now) throws NeedsUser, IOException {
            if (old == null || !old.equals(name)) return;
            try {
                byte[] meta = new JSONObject().put("name", now).toString().getBytes(StandardCharsets.UTF_8);
                call("PATCH", FILES + "/" + id + "?fields=id", "application/json; charset=UTF-8", meta);
            } catch (Failed | JSONException e) {
                // the old name does no harm
            }
        }

        void create(String folder, byte[] data) throws NeedsUser, Failed, IOException, JSONException {
            String boundary = "monthwise-" + UUID.randomUUID();
            JSONObject meta = new JSONObject().put("name", FILE).put("mimeType", "application/json")
                    .put("parents", new JSONArray().put(folder));
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            String head = "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + meta
                    + "\r\n--" + boundary + "\r\nContent-Type: application/json\r\n\r\n";
            body.write(head.getBytes(StandardCharsets.UTF_8));
            body.write(data);
            body.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            call("POST", UPLOAD + "?uploadType=multipart&fields=id", "multipart/related; boundary=" + boundary, body.toByteArray());
        }

        void update(String id, byte[] data) throws NeedsUser, Failed, IOException {
            call("PATCH", UPLOAD + "/" + id + "?uploadType=media&fields=id", "application/json", data);
        }
    }

    static byte[] readAll(InputStream in) throws IOException {
        try (InputStream src = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = src.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }
}
