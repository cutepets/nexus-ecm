package com.petshophanoi.hr;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.petshophanoi.hr.integrity.DeviceIntegrityPlugin;
import com.petshophanoi.hr.ota.OtaUpdaterPlugin;
import com.petshophanoi.hr.push.PushBridgePlugin;
import com.petshophanoi.hr.web.FileDownloadPlugin;

public class MainActivity extends BridgeActivity {
    private NexusActivityController controller;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(OtaUpdaterPlugin.class);
        registerPlugin(FileDownloadPlugin.class);
        registerPlugin(DeviceIntegrityPlugin.class);
        registerPlugin(PushBridgePlugin.class);

        controller = new NexusActivityController(this);
        controller.initPermissionLauncher();

        super.onCreate(savedInstanceState);
        controller.configureAfterBridgeReady(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (controller != null) {
            controller.handleNewIntent(intent);
        }
    }
}
