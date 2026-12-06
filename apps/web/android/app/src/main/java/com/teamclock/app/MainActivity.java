package com.teamclock.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.WebView;

import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Let the website use passkeys (Face ID / fingerprint sign-in) inside the app.
        // The website proves it trusts this app with /.well-known/assetlinks.json.
        WebView webView = getBridge().getWebView();
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            WebSettingsCompat.setWebAuthenticationSupport(
                webView.getSettings(),
                WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP
            );
        }

        askToSkipBatterySaver();
    }

    /**
     * Phones put apps to sleep to save battery, which stops location during a shift.
     * Ask (at most once a day) to let TeamBox keep running.
     */
    @SuppressLint("BatteryLife")
    private void askToSkipBatterySaver() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm == null || pm.isIgnoringBatteryOptimizations(getPackageName())) return;
        SharedPreferences prefs = getSharedPreferences("teambox", MODE_PRIVATE);
        long last = prefs.getLong("batteryAskedAt", 0);
        if (System.currentTimeMillis() - last < 24L * 60 * 60 * 1000) return;
        prefs.edit().putLong("batteryAskedAt", System.currentTimeMillis()).apply();
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getPackageName()));
            startActivity(intent);
        } catch (Exception ignored) {
            // Some phones don't have this screen.
        }
    }
}
