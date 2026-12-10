package io.github.leogrox.stickersound;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.UriMatcher;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.Collections;
import java.util.List;

/**
 * Proveedor de contenido que WhatsApp lee para obtener los packs (contrato oficial de apps de stickers,
 * repositorio WhatsApp/stickers). Los nombres de columnas, las rutas y los tipos NO se pueden cambiar:
 * son la interfaz con WhatsApp. A diferencia del ejemplo oficial, los packs no vienen empaquetados en la
 * app: son los que la web entregó y {@link PackStore} guardó en el teléfono.
 */
public class StickerContentProvider extends ContentProvider {
    // Columnas de "metadata" (nombres fijados por WhatsApp).
    static final String STICKER_PACK_IDENTIFIER_IN_QUERY = "sticker_pack_identifier";
    static final String STICKER_PACK_NAME_IN_QUERY = "sticker_pack_name";
    static final String STICKER_PACK_PUBLISHER_IN_QUERY = "sticker_pack_publisher";
    static final String STICKER_PACK_ICON_IN_QUERY = "sticker_pack_icon";
    static final String ANDROID_APP_DOWNLOAD_LINK_IN_QUERY = "android_play_store_link";
    static final String IOS_APP_DOWNLOAD_LINK_IN_QUERY = "ios_app_download_link";
    static final String PUBLISHER_EMAIL = "sticker_pack_publisher_email";
    static final String PUBLISHER_WEBSITE = "sticker_pack_publisher_website";
    static final String PRIVACY_POLICY_WEBSITE = "sticker_pack_privacy_policy_website";
    static final String LICENSE_AGREEMENT_WEBSITE = "sticker_pack_license_agreement_website";
    static final String IMAGE_DATA_VERSION = "image_data_version";
    static final String AVOID_CACHE = "whatsapp_will_not_cache_stickers";
    static final String ANIMATED_STICKER_PACK = "animated_sticker_pack";
    // Columnas de "stickers/<id>".
    static final String STICKER_FILE_NAME_IN_QUERY = "sticker_file_name";
    static final String STICKER_FILE_EMOJI_IN_QUERY = "sticker_emoji";
    static final String STICKER_FILE_ACCESSIBILITY_TEXT_IN_QUERY = "sticker_accessibility_text";

    static final String METADATA = "metadata";
    static final String STICKERS = "stickers";
    static final String STICKERS_ASSET = "stickers_asset";

    static final String[] PACK_COLUMNS = {
            STICKER_PACK_IDENTIFIER_IN_QUERY, STICKER_PACK_NAME_IN_QUERY, STICKER_PACK_PUBLISHER_IN_QUERY,
            STICKER_PACK_ICON_IN_QUERY, ANDROID_APP_DOWNLOAD_LINK_IN_QUERY, IOS_APP_DOWNLOAD_LINK_IN_QUERY,
            PUBLISHER_EMAIL, PUBLISHER_WEBSITE, PRIVACY_POLICY_WEBSITE, LICENSE_AGREEMENT_WEBSITE,
            IMAGE_DATA_VERSION, AVOID_CACHE, ANIMATED_STICKER_PACK};
    static final String[] STICKER_COLUMNS = {
            STICKER_FILE_NAME_IN_QUERY, STICKER_FILE_EMOJI_IN_QUERY, STICKER_FILE_ACCESSIBILITY_TEXT_IN_QUERY};

    private static final int METADATA_CODE = 1;
    private static final int METADATA_CODE_FOR_SINGLE_PACK = 2;
    private static final int STICKERS_CODE = 3;
    private static final int STICKERS_ASSET_CODE = 4;

    private UriMatcher matcher;
    private PackStore store;

    @Override
    public boolean onCreate() {
        String authority = BuildConfig.STICKER_AUTHORITY;
        matcher = new UriMatcher(UriMatcher.NO_MATCH);
        matcher.addURI(authority, METADATA, METADATA_CODE);
        matcher.addURI(authority, METADATA + "/*", METADATA_CODE_FOR_SINGLE_PACK);
        matcher.addURI(authority, STICKERS + "/*", STICKERS_CODE);
        matcher.addURI(authority, STICKERS_ASSET + "/*/*", STICKERS_ASSET_CODE);
        store = new PackStore(getContext().getFilesDir());
        return true;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        switch (matcher.match(uri)) {
            case METADATA_CODE:
                return packCursor(uri, store.list());
            case METADATA_CODE_FOR_SINGLE_PACK: {
                PackStore.Pack p = store.get(uri.getLastPathSegment());
                return packCursor(uri, p == null ? Collections.<PackStore.Pack>emptyList() : Collections.singletonList(p));
            }
            case STICKERS_CODE:
                return stickerCursor(uri, store.get(uri.getLastPathSegment()));
            default:
                throw new IllegalArgumentException("Unknown URI: " + uri);
        }
    }

    @Override
    public AssetFileDescriptor openAssetFile(Uri uri, String mode) throws FileNotFoundException {
        if (matcher.match(uri) != STICKERS_ASSET_CODE) throw new FileNotFoundException("Unknown URI: " + uri);
        if (!"r".equals(mode)) throw new FileNotFoundException("Solo lectura");
        List<String> seg = uri.getPathSegments();
        File f = store.fileFor(seg.get(1), seg.get(2));
        if (f == null) throw new FileNotFoundException("No existe: " + uri);
        return new AssetFileDescriptor(ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY), 0, f.length());
    }

    @Override
    public String getType(Uri uri) {
        String a = BuildConfig.STICKER_AUTHORITY;
        switch (matcher.match(uri)) {
            case METADATA_CODE:
                return "vnd.android.cursor.dir/vnd." + a + "." + METADATA;
            case METADATA_CODE_FOR_SINGLE_PACK:
                return "vnd.android.cursor.item/vnd." + a + "." + METADATA;
            case STICKERS_CODE:
                return "vnd.android.cursor.dir/vnd." + a + "." + STICKERS;
            case STICKERS_ASSET_CODE:
                return uri.getLastPathSegment().endsWith(".png") ? "image/png" : "image/webp";
            default:
                throw new IllegalArgumentException("Unknown URI: " + uri);
        }
    }

    private Cursor packCursor(Uri uri, List<PackStore.Pack> packs) {
        MatrixCursor c = new MatrixCursor(PACK_COLUMNS);
        for (PackStore.Pack p : packs) {
            c.newRow().add(p.id).add(p.name).add(p.publisher).add(p.tray)
                    .add("").add("").add("").add(p.website).add("").add("")
                    .add(p.version).add(0).add(p.animated ? 1 : 0);
        }
        c.setNotificationUri(getContext().getContentResolver(), uri);
        return c;
    }

    private Cursor stickerCursor(Uri uri, PackStore.Pack p) {
        MatrixCursor c = new MatrixCursor(STICKER_COLUMNS);
        if (p != null) for (PackStore.Sticker s : p.stickers) c.addRow(new Object[] {s.file, String.join(",", s.emojis), s.alt});
        c.setNotificationUri(getContext().getContentResolver(), uri);
        return c;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Not supported");
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Not supported");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Not supported");
    }
}
