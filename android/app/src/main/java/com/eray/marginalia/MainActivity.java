package com.eray.marginalia;

import android.os.Bundle;
import android.view.ActionMode;
import android.view.Menu;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int ASK_ID = 0x4d4101;
    private static final int EXPLAIN_ID = 0x4d4102;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShareIntentPlugin.class);
        registerPlugin(VoicePlugin.class);
        super.onCreate(savedInstanceState);
    }

    /** Adds "Ask AI" and "Explain" to Android's text-selection menu (the long-press menu). */
    @Override
    public void onActionModeStarted(ActionMode mode) {
        super.onActionModeStarted(mode);
        try {
            Menu menu = mode.getMenu();
            if (menu == null || menu.findItem(ASK_ID) != null) return;
            menu.add(Menu.NONE, ASK_ID, 0, "Ask AI").setOnMenuItemClickListener(item -> {
                runSelectionAction("ask");
                mode.finish();
                return true;
            });
            menu.add(Menu.NONE, EXPLAIN_ID, 1, "Explain").setOnMenuItemClickListener(item -> {
                runSelectionAction("explain");
                mode.finish();
                return true;
            });
        } catch (Exception ignored) {
        }
    }

    private void runSelectionAction(String kind) {
        try {
            if (getBridge() == null) return;
            WebView web = getBridge().getWebView();
            if (web == null) return;
            web.evaluateJavascript("window.marginaliaSelectionAction && window.marginaliaSelectionAction('" + kind + "')", null);
        } catch (Exception ignored) {
        }
    }
}
