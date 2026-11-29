package com.vaanee.app;

import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "AudioRoute")
public class AudioRoutePlugin extends Plugin {
    private AudioManager audioManager;
    private int previousAudioMode = AudioManager.MODE_NORMAL;
    private boolean hasSavedAudioMode = false;

    @PluginMethod
    public void setRoute(PluginCall call) {
        String route = call.getString("route");
        if (!"speaker".equals(route) && !"earpiece".equals(route)) {
            call.reject("Audio route must be 'speaker' or 'earpiece'.");
            return;
        }

        try {
            AudioManager manager = getAudioManager();
            saveAudioMode(manager);
            manager.setMode(AudioManager.MODE_IN_COMMUNICATION);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                AudioDeviceInfo target = findCommunicationDevice(
                    manager,
                    "speaker".equals(route)
                        ? AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                        : AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                );
                if (target == null || !manager.setCommunicationDevice(target)) {
                    throw new IllegalStateException("This device does not provide the requested audio route.");
                }
            } else {
                manager.setSpeakerphoneOn("speaker".equals(route));
            }

            JSObject result = new JSObject();
            result.put("route", route);
            call.resolve(result);
        } catch (Exception error) {
            restoreAudioMode();
            call.reject("Could not switch audio route: " + error.getMessage(), error);
        }
    }

    @PluginMethod
    public void reset(PluginCall call) {
        restoreAudioMode();
        call.resolve();
    }

    private AudioManager getAudioManager() {
        if (audioManager == null) {
            audioManager = (AudioManager) getContext().getSystemService(android.content.Context.AUDIO_SERVICE);
        }
        return audioManager;
    }

    private void saveAudioMode(AudioManager manager) {
        if (!hasSavedAudioMode) {
            previousAudioMode = manager.getMode();
            hasSavedAudioMode = true;
        }
    }

    private AudioDeviceInfo findCommunicationDevice(AudioManager manager, int type) {
        for (AudioDeviceInfo device : manager.getAvailableCommunicationDevices()) {
            if (device.getType() == type) {
                return device;
            }
        }
        return null;
    }

    private void restoreAudioMode() {
        if (!hasSavedAudioMode || audioManager == null) {
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            audioManager.clearCommunicationDevice();
        } else {
            audioManager.setSpeakerphoneOn(false);
        }
        audioManager.setMode(previousAudioMode);
        hasSavedAudioMode = false;
    }
}
