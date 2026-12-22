package com.comicflip.android;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ChatGptOAuthPlugin.class);
        registerPlugin(OnlineBrowserPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
