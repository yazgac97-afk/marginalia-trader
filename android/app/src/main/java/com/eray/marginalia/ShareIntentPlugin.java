package com.eray.marginalia;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import androidx.core.content.FileProvider;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

/**
 * Receives Android share / "open with" intents and hands them to the web app:
 *  - text/links (e.g. a Substack post shared from the Substack app) -> { text }
 *  - files (PDF, EPUB, MOBI, AZW3…)                                  -> { name, mime, base64 }
 */
@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {
    private JSObject pending = null;

    @Override
    public void load() {
        Intent intent = getActivity().getIntent();
        JSObject data = extract(intent);
        if (data != null) {
            pending = data;
            // don't re-deliver the same share after rotation/recreation
            intent.setAction(Intent.ACTION_MAIN);
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        JSObject data = extract(intent);
        if (data != null) notifyListeners("shareReceived", data, true);
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        JSObject r = pending != null ? pending : new JSObject();
        pending = null;
        call.resolve(r);
    }

    private JSObject extract(Intent intent) {
        if (intent == null || intent.getAction() == null) return null;
        String action = intent.getAction();
        try {
            if (Intent.ACTION_SEND.equals(action)) {
                Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (stream != null) return readFile(stream, intent.getType());
                String text = intent.getStringExtra(Intent.EXTRA_TEXT);
                String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
                if (text != null) {
                    JSObject o = new JSObject();
                    o.put("text", subject != null && !text.contains(subject) ? subject + " " + text : text);
                    return o;
                }
            } else if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
                Uri uri = intent.getData();
                String scheme = uri.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    JSObject o = new JSObject();
                    o.put("text", uri.toString());
                    return o;
                }
                return readFile(uri, intent.getType());
            }
        } catch (Exception e) {
            JSObject o = new JSObject();
            o.put("text", "");
            o.put("error", e.getMessage());
            return o;
        }
        return null;
    }

    private JSObject readFile(Uri uri, String mime) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
        String name = "book";
        try (Cursor c = cr.query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) name = c.getString(idx);
            }
        } catch (Exception ignored) {}
        if ("book".equals(name) && uri.getLastPathSegment() != null) name = uri.getLastPathSegment();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = cr.openInputStream(uri)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
        JSObject o = new JSObject();
        o.put("name", name);
        o.put("mime", mime != null ? mime : cr.getType(uri));
        o.put("base64", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
        return o;
    }

    /** Share a file (e.g. a PNG figure or a .md export) through the Android share sheet. */
    @PluginMethod
    public void shareFile(PluginCall call) {
        String b64 = call.getString("base64");
        String name = call.getString("name", "marginalia.png");
        String mime = call.getString("mime", "image/png");
        String text = call.getString("text");
        if (b64 == null) { call.reject("base64 missing"); return; }
        try {
            File dir = new File(getContext().getCacheDir(), "share");
            if (!dir.exists()) dir.mkdirs();
            File f = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
            try (FileOutputStream out = new FileOutputStream(f)) { out.write(Base64.decode(b64, Base64.DEFAULT)); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mime);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            if (text != null) send.putExtra(Intent.EXTRA_TEXT, text);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Share");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** Share plain text (answers, LaTeX) — e.g. straight into OneNote or WhatsApp. */
    @PluginMethod
    public void shareText(PluginCall call) {
        String text = call.getString("text", "");
        String title = call.getString("title", "Marginalia");
        try {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_TEXT, text);
            send.putExtra(Intent.EXTRA_SUBJECT, title);
            Intent chooser = Intent.createChooser(send, "Share");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }
}
