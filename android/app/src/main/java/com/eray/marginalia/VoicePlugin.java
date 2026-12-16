package com.eray.marginalia;

import android.app.Activity;
import android.content.Intent;
import android.speech.RecognizerIntent;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;

/**
 * Voice questions: opens Android's own speech recogniser (Google voice typing) and returns the text.
 * The system dialog asks for the microphone itself, so the app needs no extra permission.
 */
@CapacitorPlugin(name = "MarginaliaVoice")
public class VoicePlugin extends Plugin {

    @PluginMethod
    public void listen(PluginCall call) {
        String lang = call.getString("lang", "");
        String prompt = call.getString("prompt", "");
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        if (lang != null && !lang.isEmpty()) intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
        if (prompt != null && !prompt.isEmpty()) intent.putExtra(RecognizerIntent.EXTRA_PROMPT, prompt);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        try {
            startActivityForResult(call, intent, "voiceResult");
        } catch (Exception e) {
            call.reject("Speech recognition is not available on this phone");
        }
    }

    @ActivityCallback
    private void voiceResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            ArrayList<String> list = result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            ret.put("text", list != null && !list.isEmpty() ? list.get(0) : "");
        } else {
            ret.put("text", "");
        }
        call.resolve(ret);
    }
}
