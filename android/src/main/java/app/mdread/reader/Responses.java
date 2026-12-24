package app.mdread.reader;

import android.content.res.AssetManager;
import android.webkit.WebResourceResponse;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

final class Responses {
    private static final String PAGE_POLICY =
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

    static WebResourceResponse asset(AssetManager manager, String route) throws IOException {
        if ("/".equals(route)) {
            return response("text/html", "UTF-8", 200, manager.open("reader/view/index.html"), PAGE_POLICY);
        }
        if ("/view/icon.svg".equals(route) || "/favicon.ico".equals(route)) {
            return response("image/svg+xml", "UTF-8", 200, manager.open("reader/view/icon.svg"), null);
        }
        if (!route.startsWith("/view/") || route.indexOf('\\') >= 0) throw new FileNotFoundException();
        for (String segment : route.substring(1).split("/", -1)) {
            if (segment.isEmpty() || segment.startsWith(".")) throw new FileNotFoundException();
        }
        String ext = route.substring(route.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String mime;
        String encoding = null;
        switch (ext) {
            case "css": mime = "text/css"; encoding = "UTF-8"; break;
            case "js": mime = "text/javascript"; encoding = "UTF-8"; break;
            case "woff": mime = "font/woff"; break;
            case "woff2": mime = "font/woff2"; break;
            case "ttf": mime = "font/ttf"; break;
            default: throw new FileNotFoundException();
        }
        return response(mime, encoding, 200, manager.open("reader" + route), null);
    }

    static WebResourceResponse image(String mime, InputStream data) {
        return response(mime, null, 200, data, "sandbox; default-src 'none'; style-src 'unsafe-inline'");
    }

    static WebResourceResponse json(JSONObject value) { return json(value, 200); }

    static WebResourceResponse error(int status, String message) {
        return json(Workspace.object("error", message, "code", status), status);
    }

    private static WebResourceResponse json(JSONObject value, int status) {
        byte[] bytes = value.toString().getBytes(StandardCharsets.UTF_8);
        return response("application/json", "UTF-8", status, new ByteArrayInputStream(bytes), null);
    }

    private static WebResourceResponse response(String mime, String encoding, int status,
            InputStream data, String policy) {
        Map<String, String> headers = new HashMap<>();
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Referrer-Policy", "no-referrer");
        headers.put("Cache-Control", "no-store");
        if (policy != null) headers.put("Content-Security-Policy", policy);
        return new WebResourceResponse(mime, encoding, status, status == 200 ? "OK" : "Error", headers, data);
    }
}
