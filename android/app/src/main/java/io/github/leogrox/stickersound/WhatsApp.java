package io.github.leogrox.stickersound;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.net.Uri;

/** Comunicación con WhatsApp y WhatsApp Business según el contrato oficial de apps de stickers. */
final class WhatsApp {
    private WhatsApp() {}

    static final String CONSUMER = "com.whatsapp";
    static final String BUSINESS = "com.whatsapp.w4b";
    static final String ACTION_ENABLE = "com.whatsapp.intent.action.ENABLE_STICKER_PACK";
    static final String EXTRA_ID = "sticker_pack_id";
    static final String EXTRA_AUTHORITY = "sticker_pack_authority";
    static final String EXTRA_NAME = "sticker_pack_name";
    static final String EXTRA_VALIDATION_ERROR = "validation_error";

    static boolean installed(PackageManager pm, String pkg) {
        try {
            ApplicationInfo info = pm.getApplicationInfo(pkg, 0);
            return info != null && info.enabled;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    /** ¿Ese WhatsApp está instalado y ya tiene este pack? */
    static boolean hasPack(Context c, String pkg, String authority, String id) {
        PackageManager pm = c.getPackageManager();
        if (!installed(pm, pkg)) return false;
        String whitelist = pkg + ".provider.sticker_whitelist_check";
        ProviderInfo provider = pm.resolveContentProvider(whitelist, PackageManager.GET_META_DATA);
        if (provider == null) return false; // WhatsApp antiguo: no sabe de packs de terceros.
        Uri q = new Uri.Builder().scheme(ContentResolver.SCHEME_CONTENT).authority(whitelist).appendPath("is_whitelisted")
                .appendQueryParameter("authority", authority).appendQueryParameter("identifier", id).build();
        try (Cursor cursor = c.getContentResolver().query(q, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) return cursor.getInt(cursor.getColumnIndexOrThrow("result")) == 1;
        } catch (RuntimeException e) {
            return false;
        }
        return false;
    }

    static Intent enableIntent(String authority, String id, String name) {
        Intent i = new Intent();
        i.setAction(ACTION_ENABLE);
        i.putExtra(EXTRA_ID, id);
        i.putExtra(EXTRA_AUTHORITY, authority);
        i.putExtra(EXTRA_NAME, name);
        return i;
    }
}
