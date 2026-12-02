package ke.co.tenvik.app;

import android.os.Bundle;
import android.webkit.CookieManager;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeAuthPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        NativeAuthPlugin.handleCallback(this, getIntent());

        // Keep Android's system Back action inside the app's navigation history.
        // If there is no page to return to, close the activity normally.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() != null
                    && getBridge().getWebView() != null
                    && getBridge().getWebView().canGoBack()) {
                    getBridge().getWebView().goBack();
                    return;
                }

                finish();
            }
        });
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        NativeAuthPlugin.handleCallback(this, intent);
    }

    @Override
    public void onPause() {
        super.onPause();

        // Tenvik uses an expiring, HTTP-only server session cookie. WebView
        // persists cookies itself; flush here so a backgrounded or closed
        // activity does not leave the latest cookie update waiting in memory.
        CookieManager.getInstance().flush();
    }
}
