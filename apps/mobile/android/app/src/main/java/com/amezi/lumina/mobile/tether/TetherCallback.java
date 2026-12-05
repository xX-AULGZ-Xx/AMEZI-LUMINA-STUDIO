package com.amezi.lumina.mobile.tether;

import java.io.File;

public interface TetherCallback {
    void onPhotoCaptured(File file, String channel, String originalName);
    void onStatusChanged(String status, String detail);
}
