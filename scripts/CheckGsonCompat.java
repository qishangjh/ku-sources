/*
 * CheckGsonCompat.java
 *
 * Verify that book-source JSON files can be deserialized by the same Gson
 * 2.11.0 LENIENT JsonReader path used by KUreader / CalibreMD3
 * (BookSourceViewModel.parseBookSourceImport).
 *
 * Compile (replace <path-to-gson-jar> with the local gson-2.11.0.jar):
 *     javac -cp <path-to-gson-jar> scripts/CheckGsonCompat.java
 *
 * Run:
 *     java -cp scripts:<path-to-gson-jar> CheckGsonCompat sources/*.json
 *
 * Exit code is 0 only when every input file parses successfully.
 */

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.Strictness;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;

import java.io.File;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

public class CheckGsonCompat {

    /** Compact subset of BookSource.kt covering the fields that broke legacy imports. */
    static class Src {
        String bookSourceUrl;
        String bookSourceName;
        String bookSourceGroup;
        int bookSourceType;
        int customOrder;
        boolean enabled;
        boolean enabledExplore;
        long lastUpdateTime;
        long respondTime;
        int weight;
        String searchUrl;
        String header;
        JsonObject ruleSearch;
        JsonObject ruleExplore;
        JsonObject ruleBookInfo;
        JsonObject ruleToc;
        JsonObject ruleContent;
    }

    private static final Gson GSON = new Gson();

    /**
     * Mirror of BookSourceViewModel.parseBookSourceImport:
     * top-level array is streamed element by element, top-level object is
     * either a single BookSource or a ``sourceUrls`` remote list.
     */
    private static int parseDocument(String raw) throws Exception {
        JsonReader reader = new JsonReader(new StringReader(raw));
        reader.setStrictness(Strictness.LENIENT);
        JsonToken first = reader.peek();
        if (first == JsonToken.BEGIN_ARRAY) {
            int count = 0;
            reader.beginArray();
            while (reader.hasNext()) {
                Src src = GSON.fromJson(reader, Src.class);
                if (src != null) {
                    count++;
                }
            }
            reader.endArray();
            return count;
        }
        if (first == JsonToken.BEGIN_OBJECT) {
            JsonObject root = JsonParser.parseReader(reader).getAsJsonObject();
            JsonElement sourceUrls = root.get("sourceUrls");
            if (sourceUrls != null) {
                if (!sourceUrls.isJsonArray()) {
                    throw new IllegalStateException("sourceUrls 不是数组");
                }
                return sourceUrls.getAsJsonArray().size();
            }
            Src src = GSON.fromJson(root, Src.class);
            return src == null ? 0 : 1;
        }
        throw new IllegalStateException("顶层既不是数组也不是对象");
    }

    public static void main(String[] args) {
        if (args.length == 0) {
            System.err.println("用法: java -cp <classes>:<gson-2.11.0.jar> CheckGsonCompat <json-file> [...]");
            System.exit(2);
        }
        List<String> failed = new ArrayList<>();
        int totalSources = 0;
        for (String path : args) {
            try {
                String raw = new String(Files.readAllBytes(new File(path).toPath()), StandardCharsets.UTF_8);
                int count = parseDocument(raw);
                totalSources += count;
                System.out.println("OK   " + path + " -> count=" + count);
            } catch (Exception e) {
                failed.add(path);
                System.out.println("FAIL " + path + " -> " + e.getClass().getSimpleName() + ": " + e.getMessage());
            }
        }
        System.out.println("汇总: " + (args.length - failed.size()) + "/" + args.length
                + " 个文件解析通过，共 " + totalSources + " 个书源");
        if (!failed.isEmpty()) {
            System.exit(1);
        }
    }
}
