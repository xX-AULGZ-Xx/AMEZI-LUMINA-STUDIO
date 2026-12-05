package com.amezi.lumina.mobile;

import android.os.Bundle;
import com.amezi.lumina.mobile.ai.OnnxAiPlugin;
import com.amezi.lumina.mobile.export.ExportFolderPlugin;
import com.amezi.lumina.mobile.raw.RawPreviewPlugin;
import com.amezi.lumina.mobile.tether.MobileTetherPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(MobileTetherPlugin.class);
        registerPlugin(OnnxAiPlugin.class);
        registerPlugin(RawPreviewPlugin.class);
        registerPlugin(ExportFolderPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
