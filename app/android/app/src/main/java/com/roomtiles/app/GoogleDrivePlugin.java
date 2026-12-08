package com.roomtiles.app;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationClient;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

/**
 * A Google Drive token for the house kept in the user's Drive
 * (frontend/src/data/drive.ts): the narrow drive.file permission - only the
 * files Room Tiles made. The Drive calls themselves are the page's.
 */
@CapacitorPlugin(name = "GoogleDrive")
public class GoogleDrivePlugin extends Plugin {

    private static final Scope DRIVE_FILE = new Scope("https://www.googleapis.com/auth/drive.file");

    /** {interactive}: may show Google's screens (turning sync on); else fails with "consent" instead. Resolves {token}. */
    @PluginMethod
    public void token(PluginCall call) {
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        AuthorizationClient client = Identity.getAuthorizationClient(getActivity());
        AuthorizationRequest req = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(DRIVE_FILE))
            // (else Google adds the Home permission given before, and refuses
            // the two together: "scopes cannot be requested together")
            .setOptOutIncludingGrantedScopes(true)
            .build();
        client
            .authorize(req)
            .addOnSuccessListener(r -> {
                if (!r.hasResolution()) {
                    done(call, r);
                    return;
                }
                if (!interactive || r.getPendingIntent() == null) {
                    call.reject("consent", "consent");
                    return;
                }
                final ActivityResultLauncher<IntentSenderRequest>[] launcher = new ActivityResultLauncher[1];
                launcher[0] = getActivity()
                    .getActivityResultRegistry()
                    .register("rt-google-drive", new ActivityResultContracts.StartIntentSenderForResult(), res -> {
                        launcher[0].unregister();
                        try {
                            done(call, client.getAuthorizationResultFromIntent(res.getData()));
                        } catch (Exception e) {
                            call.reject("cancelled", "cancelled");
                        }
                    });
                launcher[0].launch(new IntentSenderRequest.Builder(r.getPendingIntent().getIntentSender()).build());
            })
            .addOnFailureListener(e -> call.reject(e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
    }

    // (getGrantedScopes() holds the scope strings, not Scope objects)
    private static void done(PluginCall call, AuthorizationResult r) {
        if (r.getAccessToken() == null || !String.valueOf(r.getGrantedScopes()).contains(DRIVE_FILE.getScopeUri())) {
            call.reject("consent", "consent");
            return;
        }
        call.resolve(new JSObject().put("token", r.getAccessToken()));
    }
}
