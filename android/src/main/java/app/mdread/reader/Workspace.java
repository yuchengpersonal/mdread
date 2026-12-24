package app.mdread.reader;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.os.CancellationSignal;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.provider.OpenableColumns;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.nio.charset.Charset;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

final class Workspace {
    static final int MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;
    private static final int MAX_ENTRIES = 10_000;
    private static final String[] TREE_COLUMNS = {
        Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
        Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED
    };
    private static final String[] FILE_COLUMNS = {
        OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE, Document.COLUMN_LAST_MODIFIED
    };
    private static final String[] OPENABLE_COLUMNS = {
        OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE
    };
    private static final Set<String> SKIP = new HashSet<>(java.util.Arrays.asList(
        "node_modules", "__pycache__", "venv", "build", ".git"));
    private static final String EXTENSIONS = "md markdown mdown mkd mkdn mdx txt text rst org";
    private static final Map<String, String> IMAGES;
    static {
        Map<String, String> types = new HashMap<>();
        types.put("png", "image/png");
        types.put("jpg", "image/jpeg");
        types.put("jpeg", "image/jpeg");
        types.put("gif", "image/gif");
        types.put("webp", "image/webp");
        types.put("avif", "image/avif");
        types.put("bmp", "image/bmp");
        types.put("svg", "image/svg+xml");
        IMAGES = Collections.unmodifiableMap(types);
    }

    final Uri selection;
    final String name;
    final boolean folder;
    final boolean truncated;
    final List<String> documents;
    private final Map<String, Entry> entries;
    private final Map<String, List<Entry>> children;

    private Workspace(Uri selection, String name, boolean folder, boolean truncated, Map<String, Entry> entries) {
        this.selection = selection;
        this.name = name;
        this.folder = folder;
        this.truncated = truncated;
        this.entries = entries;
        documents = new ArrayList<>();
        children = new HashMap<>();
        for (Entry entry : entries.values()) {
            if (entry.document()) documents.add(entry.path);
            if (entry.directory || entry.document()) {
                children.computeIfAbsent(parent(entry.path), key -> new ArrayList<>()).add(entry);
            }
        }
        Collections.sort(documents);
        for (List<Entry> list : children.values()) {
            list.sort((left, right) -> left.directory != right.directory
                ? (left.directory ? -1 : 1) : left.name.compareToIgnoreCase(right.name));
        }
    }

    static Workspace open(ContentResolver resolver, Uri uri, boolean folder, CancellationSignal signal) throws IOException {
        if (uri == null || !"content".equals(uri.getScheme())) throw new IOException("无法打开该文件来源");
        signal.throwIfCanceled();
        Map<String, Entry> entries = new HashMap<>();
        if (!folder) {
            Stat info = stat(resolver, uri, signal);
            if (info == null) throw new IOException("无法读取所选文件");
            String name = info.name == null || info.name.isEmpty() ? uri.getLastPathSegment() : info.name;
            if (!validName(name) || !isDocument(name)) throw new IOException("请选择 Markdown 或纯文本文档");
            if (info.size > MAX_DOCUMENT_BYTES) throw new TooLarge();
            entries.put(name, new Entry(name, name, false, uri, info.size, info.modified));
            return new Workspace(uri, name, false, false, entries);
        }

        String rootId = DocumentsContract.getTreeDocumentId(uri);
        Uri documentUri = DocumentsContract.buildDocumentUriUsingTree(uri, rootId);
        Stat root = stat(resolver, documentUri, signal);
        String name = root != null && validName(root.name) ? root.name : "已选文件夹";
        ArrayDeque<Directory> pending = new ArrayDeque<>();
        Set<String> visited = new HashSet<>();
        pending.add(new Directory(rootId, ""));
        visited.add(rootId);
        int seen = 0;
        boolean truncated = false;

        while (!pending.isEmpty() && !truncated) {
            signal.throwIfCanceled();
            Directory directory = pending.removeFirst();
            Uri uriChildren = DocumentsContract.buildChildDocumentsUriUsingTree(uri, directory.id);
            try (Cursor cursor = resolver.query(uriChildren, TREE_COLUMNS, null, null, null, signal)) {
                if (cursor == null) {
                    if (directory.path.isEmpty()) throw new IOException("无法读取所选文件夹");
                    continue;
                }
                int idColumn = cursor.getColumnIndex(Document.COLUMN_DOCUMENT_ID);
                int nameColumn = cursor.getColumnIndex(Document.COLUMN_DISPLAY_NAME);
                int mimeColumn = cursor.getColumnIndex(Document.COLUMN_MIME_TYPE);
                int sizeColumn = cursor.getColumnIndex(Document.COLUMN_SIZE);
                int modifiedColumn = cursor.getColumnIndex(Document.COLUMN_LAST_MODIFIED);
                if (idColumn < 0 || nameColumn < 0 || mimeColumn < 0) {
                    if (directory.path.isEmpty()) throw new IOException("文件来源未提供文件夹列表");
                    continue;
                }
                while (cursor.moveToNext()) {
                    signal.throwIfCanceled();
                    if (++seen > MAX_ENTRIES) { truncated = true; break; }
                    String childName = cursor.getString(nameColumn);
                    if (!validName(childName)) continue;
                    boolean isDirectory = Document.MIME_TYPE_DIR.equals(cursor.getString(mimeColumn));
                    if (!isDirectory && !isDocument(childName) && imageType(childName) == null) continue;
                    String path = directory.path.isEmpty() ? childName : directory.path + "/" + childName;
                    String id = cursor.getString(idColumn);
                    if (id == null || entries.containsKey(path)) continue;
                    if (isDirectory && !visited.add(id)) continue;
                    Uri child = DocumentsContract.buildDocumentUriUsingTree(uri, id);
                    entries.put(path, new Entry(path, childName, isDirectory, child,
                        number(cursor, sizeColumn, -1), number(cursor, modifiedColumn, 0)));
                    if (isDirectory) pending.addLast(new Directory(id, path));
                }
            } catch (SecurityException | IllegalArgumentException error) {
                if (directory.path.isEmpty()) throw new IOException("无法读取所选文件夹", error);
            }
        }
        return new Workspace(uri, name, true, truncated, entries);
    }

    JSONObject config(String version) {
        String root = "/Android/" + Integer.toHexString(selection.toString().hashCode()) + "/" + name;
        return object("app", "mdread", "version", version, "root", root,
            "name", name, "rootLabel", name, "empty", false, "singleFile", folder ? "" : name,
            "indexReady", true, "indexCount", documents.size(), "canCreate", false);
    }

    JSONObject dir(String path) throws FileNotFoundException {
        Entry current = entries.get(path);
        if (!path.isEmpty() && (current == null || !current.directory)) throw new FileNotFoundException(path);
        JSONArray result = new JSONArray();
        for (Entry entry : children.getOrDefault(path, Collections.emptyList())) {
            result.put(object("path", entry.path, "name", entry.name,
                "type", entry.directory ? "dir" : "file", "size", entry.size, "mtime", seconds(entry.modified)));
        }
        return object("path", path, "entries", result);
    }

    JSONObject index() {
        return object("ready", true, "files", new JSONArray(documents), "count", documents.size(), "truncated", truncated);
    }

    JSONObject doc(ContentResolver resolver, String path) throws IOException {
        Entry entry = entries.get(path);
        if (entry == null || !entry.document()) throw new FileNotFoundException(path);
        Stat info = stat(resolver, entry.uri, null);
        if (info == null) throw new FileNotFoundException(path);
        if (info.size > MAX_DOCUMENT_BYTES) throw new TooLarge();
        byte[] data;
        try (InputStream stream = resolver.openInputStream(entry.uri)) {
            if (stream == null) throw new FileNotFoundException(path);
            data = readDocument(stream);
        }
        return object("path", path, "name", entry.name, "dir", parent(path), "text", decode(data),
            "mtime", seconds(info.modified), "size", info.size);
    }

    JSONObject watch(ContentResolver resolver, String path) {
        Entry entry = entries.get(path);
        Stat info = entry != null && entry.document() ? stat(resolver, entry.uri, null) : null;
        return info == null ? object("exists", false) :
            object("exists", true, "mtime", seconds(info.modified), "size", info.size);
    }

    JSONObject linkTargets(List<String> paths) throws JSONException {
        JSONObject result = new JSONObject();
        for (String path : paths) {
            Entry entry = entries.get(path);
            if (entry == null || entry.directory) continue;
            if (entry.document() && entry.size <= MAX_DOCUMENT_BYTES) result.put(path, "document");
            else if (imageType(path) != null) result.put(path, "asset");
        }
        return result;
    }

    Entry image(String path) {
        Entry entry = entries.get(path);
        return entry != null && !entry.directory && imageType(path) != null ? entry : null;
    }

    private static Stat stat(ContentResolver resolver, Uri uri, CancellationSignal signal) {
        try {
            return queryStat(resolver, uri, FILE_COLUMNS, signal);
        } catch (IllegalArgumentException | SecurityException unavailableProjection) {
            // Some sharing providers expose only the standard openable columns.
            try {
                return queryStat(resolver, uri, OPENABLE_COLUMNS, signal);
            } catch (IllegalArgumentException | SecurityException ignored) {
                return null;
            }
        }
    }

    private static Stat queryStat(ContentResolver resolver, Uri uri, String[] columns, CancellationSignal signal) {
        try (Cursor cursor = resolver.query(uri, columns, null, null, null, signal)) {
            if (cursor == null || !cursor.moveToFirst()) return null;
            int name = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
            int size = cursor.getColumnIndex(OpenableColumns.SIZE);
            int modified = cursor.getColumnIndex(Document.COLUMN_LAST_MODIFIED);
            return new Stat(name >= 0 ? cursor.getString(name) : null, number(cursor, size, -1), number(cursor, modified, 0));
        }
    }

    private static long number(Cursor cursor, int column, long fallback) {
        return column < 0 || cursor.isNull(column) ? fallback : cursor.getLong(column);
    }

    static byte[] readDocument(InputStream stream) throws IOException {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = stream.read(buffer)) != -1) {
            if (data.size() + count > MAX_DOCUMENT_BYTES) throw new TooLarge();
            data.write(buffer, 0, count);
        }
        return data.toByteArray();
    }

    static String decode(byte[] data) {
        if (data.length >= 2) {
            int header = (data[0] & 255) * 256 + (data[1] & 255);
            if (header == 0xfeff || header == 0xfffe) return new String(data, StandardCharsets.UTF_16);
        }
        int offset = data.length >= 3 && (data[0] & 255) == 239 && (data[1] & 255) == 187 &&
            (data[2] & 255) == 191 ? 3 : 0;
        try {
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data, offset, data.length - offset)).toString();
        } catch (CharacterCodingException ignored) {
            return new String(data, offset, data.length - offset, Charset.forName("GB18030"));
        }
    }

    static String imageType(String path) { return IMAGES.get(extension(path)); }

    private static String extension(String name) {
        return name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
    }

    private static boolean isDocument(String name) {
        return name.contains(".") && (" " + EXTENSIONS + " ").contains(" " + extension(name) + " ");
    }

    private static boolean validName(String name) {
        return name != null && !name.isEmpty() && !name.startsWith(".") && !SKIP.contains(name) &&
            name.indexOf('/') < 0 && name.indexOf('\\') < 0 && name.indexOf(0) < 0;
    }

    static String parent(String path) {
        int boundary = path.lastIndexOf('/');
        return boundary < 0 ? "" : path.substring(0, boundary);
    }

    private static double seconds(long millis) { return millis / 1000.0; }

    static JSONObject object(Object... pairs) {
        JSONObject result = new JSONObject();
        try {
            for (int i = 0; i < pairs.length; i += 2) result.put((String) pairs[i], pairs[i + 1]);
        } catch (JSONException error) {
            throw new IllegalArgumentException(error);
        }
        return result;
    }

    static final class TooLarge extends IOException {
        TooLarge() { super("文档超过 16 MB"); }
    }

    private static final class Directory {
        final String id;
        final String path;
        Directory(String id, String path) { this.id = id; this.path = path; }
    }

    private static final class Stat {
        final String name;
        final long size;
        final long modified;
        Stat(String name, long size, long modified) { this.name = name; this.size = size; this.modified = modified; }
    }

    static final class Entry {
        final String path;
        final String name;
        final boolean directory;
        final Uri uri;
        final long size;
        final long modified;
        Entry(String path, String name, boolean directory, Uri uri, long size, long modified) {
            this.path = path; this.name = name; this.directory = directory;
            this.uri = uri; this.size = size; this.modified = modified;
        }
        boolean document() { return !directory && isDocument(name); }
    }
}
