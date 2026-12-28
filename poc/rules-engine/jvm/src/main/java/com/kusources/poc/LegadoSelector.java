package com.kusources.poc;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.nodes.Node;
import org.jsoup.nodes.TextNode;
import org.jsoup.select.Elements;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * POC Legado/KUreader declarative rule evaluator backed by Jsoup.
 * Only implements the subset needed to compare with tools/mvp/src/rules.js + jsonPath.js.
 * Deliberately no network API is referenced.
 */
public class LegadoSelector {
  public static class Result {
    public String value = "";
    public int hits = 0;
    public boolean needsJs = false;
    public String jsCode = null;
    public String jsPrefix = null;
    public String error = null;

    public JsonObject toJson() {
      JsonObject o = new JsonObject();
      o.addProperty("value", value);
      o.addProperty("hits", hits);
      o.addProperty("needsJs", needsJs);
      if (jsCode != null) o.addProperty("jsCode", jsCode);
      if (jsPrefix != null) o.addProperty("jsPrefix", jsPrefix);
      if (error != null) o.addProperty("error", error);
      return o;
    }
  }

  private static final Pattern SCRIPT_START = Pattern.compile("^\\s*(@js:|@webjs:|<js>)", Pattern.CASE_INSENSITIVE);
  private static final Pattern JS_PREFIX = Pattern.compile("^\\s*@js:", Pattern.CASE_INSENSITIVE);
  private static final Pattern JS_BLOCK = Pattern.compile("<js>([\\s\\S]*?)</js>", Pattern.CASE_INSENSITIVE);
  private static final Pattern INLINE_JS = Pattern.compile("@js:\\s*", Pattern.CASE_INSENSITIVE);
  private static final Pattern INLINE_JS_SPLIT = Pattern.compile("@js:", Pattern.CASE_INSENSITIVE);

  public static Result evaluate(String rawExpr, String html, String jsonText, String baseUrl) {
    Result r = new Result();
    String raw = rawExpr == null ? "" : rawExpr.trim();
    if (raw.isEmpty()) return r;
    if (SCRIPT_START.matcher(raw).find()) {
      r.needsJs = true;
      r.jsCode = extractJs(raw);
      return r;
    }
    Document doc = null;
    JsonElement jsonDoc = null;
    try {
      if (html != null && !html.isEmpty()) {
        doc = Jsoup.parse(html, baseUrl == null ? "" : baseUrl);
        doc.outputSettings().prettyPrint(false);
      }
    } catch (Exception e) {
      r.error = "HTML_PARSE_ERROR: " + e.getMessage();
      return r;
    }
    if (jsonText != null && !jsonText.isEmpty()) {
      try { jsonDoc = JsonParser.parseString(jsonText); } catch (Exception ignored) {}
    }
    String stripped = stripReplace(raw);
    String[] fallbackParts = splitTop(stripped, "||");
    String lastErr = null;
    for (String part : fallbackParts) {
      if (part == null || part.trim().isEmpty()) continue;
      if (SCRIPT_START.matcher(part.trim()).find()) {
        r.needsJs = true;
        r.jsCode = extractJs(part.trim());
        return r;
      }
      // Inline @js: anywhere (e.g. `a@href@js:"/book/"+result`) -> hand off to JS, like Node evaluateRule.
      Matcher im = INLINE_JS.matcher(part);
      if (im.find()) {
        int idx = part.toLowerCase().indexOf("@js:");
        String prior = part.substring(0, idx).trim();
        String code = part.substring(idx + 4).trim();
        r.needsJs = true;
        r.jsCode = code;
        r.jsPrefix = prior;
        return r;
      }
      String[] andParts = splitTop(part, "&&");
      List<String> values = new ArrayList<>();
      boolean ok = true;
      for (String sub : andParts) {
        if (sub == null) continue;
        String clean = sub.replaceFirst("(?i)^@css:", "").trim();
        // Legado declarative prefix followed by <js> block: evaluate declarative prefix.
        Matcher block = JS_BLOCK.matcher(clean);
        boolean hasBlock = block.find();
        String blockCode = hasBlock ? block.group(1).trim() : null;
        String head = hasBlock ? clean.substring(0, block.start()).trim() : clean;
        if (head.isEmpty()) { ok = false; break; }
        try {
          Object sel;
          if (isJsonPath(head, jsonDoc)) sel = evalJsonPath(jsonDoc, head, r);
          else if (doc == null) { continue; }
          else sel = applyChain(doc, doc, head);
          if (sel == null) continue;
          String text = toText(sel);
          int hits = sel instanceof Elements ? ((Elements) sel).size() : (sel instanceof String && !((String) sel).trim().isEmpty() ? 1 : 0);
          if (sel instanceof JsonPathValue) {
            text = ((JsonPathValue) sel).text;
            hits = ((JsonPathValue) sel).hits;
          }
          if (hits == 0) continue;
          values.add(text.trim());
          if (hasBlock && blockCode != null && !blockCode.isEmpty()) {
            r.needsJs = true;
            r.jsCode = blockCode;
            r.jsPrefix = head;
            r.value = String.join("\n", values).trim();
            r.hits = hits;
            return r;
          }
        } catch (Exception e) {
          lastErr = e.getMessage();
          ok = false;
          break;
        }
      }
      if (ok && !values.isEmpty()) {
        String joined = applyReplace(String.join("\n", values), raw);
        r.value = joined;
        r.hits = andParts.length;
        return r;
      }
    }
    r.error = lastErr;
    return r;
  }

  public static String extractJs(String expr) {
    String s = expr == null ? "" : expr;
    if (JS_PREFIX.matcher(s).find()) return s.replaceFirst("(?i)^\\s*@js:", "").trim();
    Matcher m = JS_BLOCK.matcher(s);
    if (m.find()) return m.group(1).trim();
    return s.trim();
  }

  private static final class JsonPathValue {
    final String text; final int hits;
    JsonPathValue(String text, int hits) { this.text = text; this.hits = hits; }
  }

  private static boolean isJsonPath(String expr, JsonElement jsonDoc) {
    String s = expr.trim();
    if (s.toLowerCase().startsWith("@json:")) return true;
    if (s.startsWith("$")) return true;
    return jsonDoc != null && s.matches("^[A-Za-z_][\\w-]*(\\..*|\\[.*)?$") && jsonDoc.isJsonObject();
  }

  /** POC subset of tools/mvp/src/jsonPath.js. */
  private static Object evalJsonPath(JsonElement doc, String expr, Result r) {
    if (doc == null) return null;
    String path = expr.trim().replaceFirst("(?i)^@json:", "");
    if (!path.startsWith("$")) path = "$." + path;
    path = path.replace("$.[", "$[");
    Pattern tok = Pattern.compile("\\.\\.([A-Za-z_][\\w-]*|\\*)|\\.([A-Za-z_][\\w-]*|\\*)|\\[([^\\]]+)\\]");
    List<String[]> tokens = new ArrayList<>();
    Matcher m = tok.matcher(path);
    int last = 0;
    while (m.find()) {
      String gap = path.substring(last, m.start());
      if (!gap.isEmpty() && !gap.equals("$")) return null;
      if (m.group(1) != null) tokens.add(new String[]{"recursive", m.group(1)});
      else if (m.group(2) != null) tokens.add(new String[]{"key", m.group(2)});
      else tokens.add(new String[]{"bracket", m.group(3).trim()});
      last = m.end();
    }
    if (last != path.length()) return null;
    List<JsonElement> cur = new ArrayList<>();
    cur.add(doc);
    for (String[] t : tokens) {
      List<JsonElement> next = new ArrayList<>();
      if (t[0].equals("bracket")) {
        String inner = t[1];
        if (inner.equals("*")) {
          for (JsonElement n : cur) {
            if (n.isJsonArray()) for (JsonElement x : n.getAsJsonArray()) next.add(x);
            else if (n.isJsonObject()) for (var e : n.getAsJsonObject().entrySet()) next.add(e.getValue());
          }
        } else if (inner.matches("\\d+")) {
          int idx = Integer.parseInt(inner);
          for (JsonElement n : cur) if (n.isJsonArray() && idx < n.getAsJsonArray().size()) next.add(n.getAsJsonArray().get(idx));
        } else if (inner.matches("(\\d+\\s*,\\s*)+\\d+")) {
          for (String p : inner.split(",")) {
            int idx = Integer.parseInt(p.trim());
            for (JsonElement n : cur) if (n.isJsonArray() && idx < n.getAsJsonArray().size()) next.add(n.getAsJsonArray().get(idx));
          }
        } else {
          String[] keys = inner.split(",");
          for (JsonElement n : cur) collectKeys(n, keys, next);
        }
      } else {
        String key = t[1];
        for (JsonElement n : cur) {
          if (t[0].equals("recursive")) walkRecursive(n, key, next);
          else if (key.equals("*")) {
            if (n.isJsonArray()) for (JsonElement x : n.getAsJsonArray()) next.add(x);
            else if (n.isJsonObject()) for (var e : n.getAsJsonObject().entrySet()) next.add(e.getValue());
          } else collectKey(n, key, next);
        }
      }
      cur = next;
    }
    if (cur.isEmpty()) return null;
    JsonElement out;
    if (cur.size() == 1) out = cur.get(0);
    else { JsonArray arr = new JsonArray(); for (JsonElement x : cur) arr.add(x); out = arr; }
    String text;
    if (out.isJsonPrimitive()) text = out.getAsString();
    else if (out.isJsonNull()) text = "";
    else text = out.toString();
    return new JsonPathValue(text, cur.size());
  }

  private static void collectKey(JsonElement n, String key, List<JsonElement> out) {
    if (n == null) return;
    if (n.isJsonArray()) {
      for (JsonElement item : n.getAsJsonArray()) {
        if (item.isJsonObject() && item.getAsJsonObject().has(key)) out.add(item.getAsJsonObject().get(key));
      }
    } else if (n.isJsonObject() && n.getAsJsonObject().has(key)) {
      out.add(n.getAsJsonObject().get(key));
    }
  }

  private static void collectKeys(JsonElement n, String[] keys, List<JsonElement> out) {
    for (String k : keys) {
      String key = k.trim().replaceAll("^['\"]|['\"]$", "");
      collectKey(n, key, out);
    }
  }

  private static void walkRecursive(JsonElement n, String key, List<JsonElement> out) {
    if (n == null || n.isJsonPrimitive() || n.isJsonNull()) return;
    if (n.isJsonArray()) {
      for (JsonElement x : n.getAsJsonArray()) walkRecursive(x, key, out);
      return;
    }
    JsonObject o = n.getAsJsonObject();
    for (var e : o.entrySet()) {
      if (key.equals("*") || e.getKey().equals(key)) out.add(e.getValue());
      walkRecursive(e.getValue(), key, out);
    }
  }

  public static String stripReplace(String expr) {
    String s = expr.replaceAll("(?s)##.*?##.*?##\\s*$", "");
    s = s.replaceAll("(?s)##.*?##\\s*$", "");
    s = s.replaceAll("(?s)##.+$", "");
    return s.trim();
  }

  public static String applyReplace(String value, String expr) {
    Matcher m3 = Pattern.compile("##(.*?)##(.*?)##\\s*$", Pattern.DOTALL).matcher(expr);
    if (m3.find()) {
      try { return value.replaceAll(m3.group(1), m3.group(2)); } catch (Exception e) { return value; }
    }
    Matcher m2 = Pattern.compile("##(.*?)##\\s*$", Pattern.DOTALL).matcher(expr);
    if (m2.find()) {
      try { return value.replaceAll(m2.group(1), ""); } catch (Exception e) { return value; }
    }
    Matcher m1 = Pattern.compile("##(.+)$", Pattern.DOTALL).matcher(expr);
    if (m1.find()) {
      try { return value.replaceAll(m1.group(1), ""); } catch (Exception e) { return value; }
    }
    return value;
  }

  public static String[] splitTop(String expr, String sep) {
    List<String> parts = new ArrayList<>();
    StringBuilder buf = new StringBuilder();
    boolean inJs = false;
    for (int i = 0; i < expr.length(); i++) {
      String rest = expr.substring(i);
      if (!inJs && rest.regionMatches(true, 0, "<js>", 0, 4)) { inJs = true; }
      if (inJs && rest.regionMatches(true, 0, "</js>", 0, 5)) {
        inJs = false; buf.append("</js>"); i += 4; continue;
      }
      if (!inJs && expr.startsWith(sep, i)) {
        parts.add(buf.toString().trim()); buf.setLength(0); i += sep.length() - 1; continue;
      }
      buf.append(expr.charAt(i));
    }
    if (buf.toString().trim().length() > 0) parts.add(buf.toString().trim());
    return parts.toArray(new String[0]);
  }

  private static class Step {
    String css; Integer index; Integer exclude;
  }

  private static Step parseStep(String token) {
    Step p = new Step();
    String s = token.trim();
    Matcher idx = Pattern.compile("^(.*)\\.(-?\\d+)$").matcher(s);
    if (idx.matches() && !s.toLowerCase().startsWith("class.") && !s.toLowerCase().startsWith("id.")) {
      s = idx.group(1);
      p.index = Integer.parseInt(idx.group(2));
    }
    Matcher bang = Pattern.compile("^(.*)!(-?\\d+)$").matcher(s);
    if (bang.matches()) {
      s = bang.group(1);
      p.exclude = Integer.parseInt(bang.group(2));
    }
    p.css = toCss(s);
    return p;
  }

  private static String toCss(String token) {
    String s = token.trim();
    if (s.isEmpty()) return "*";
    if (s.toLowerCase().startsWith("-class.")) return ":not(." + s.substring(7).trim() + ")";
    if (s.toLowerCase().startsWith("class.")) return "." + s.substring(6).trim().replaceAll("\\s+", ".");
    if (s.toLowerCase().startsWith("id.")) return "#" + s.substring(3).trim();
    if (s.toLowerCase().startsWith("tag.")) {
      return String.join(".", s.substring(4).trim().split("\\s*[.]\\s*"));
    }
    if (s.startsWith(".") || s.startsWith("#")) return s;
    return s;
  }

  private static Elements applyIndex(Elements els, Step p) {
    Elements cur = els;
    if (p.exclude != null) {
      int idx = p.exclude < 0 ? cur.size() + p.exclude : p.exclude;
      Elements out = new Elements();
      for (int i = 0; i < cur.size(); i++) if (i != idx) out.add(cur.get(i));
      cur = out;
    }
    if (p.index != null) {
      int idx = p.index < 0 ? cur.size() + p.index : p.index;
      if (idx >= 0 && idx < cur.size()) cur = new Elements(cur.get(idx));
      else cur = new Elements();
    }
    return cur;
  }

  private static Object applyChain(Document doc, Element root, String expr) {
    String[] toks = expr.split("@");
    if (toks.length == 0) return root;
    String first = toks[0].trim();
    if (first.toLowerCase().startsWith("text.")) {
      Elements found = selectByText(doc, root, first.substring(5));
      Object cur = found;
      for (int i = 1; i < toks.length; i++) cur = applyOp(doc, cur, toks[i].trim());
      return cur;
    }
    if (toks.length == 1 && isBareOp(first)) {
      if (root == doc || root.tagName().equals("#root")) {
        // cheerio 以 XML 片段方式加载单元素 HTML；Jsoup 会补 html/body 包装，故优先取 body 首个子元素。
        Element firstTag = doc.body() != null && !doc.body().children().isEmpty()
            ? doc.body().child(0) : doc.selectFirst("*");
        return applyOp(doc, firstTag == null ? new Elements() : new Elements(firstTag), first);
      }
      return applyOp(doc, new Elements(root), first);
    }
    Step p = parseStep(first);
    Elements cur;
    if (root == doc || root.tagName().equals("#root")) {
      cur = doc.select(p.css);
    } else {
      cur = root.select(p.css);
      if (cur.isEmpty()) {
        Elements self = new Elements(root);
        Elements filtered = new Elements();
        // emulate cur.filter(css) for a single element
        if (root.is(p.css)) filtered.add(root);
        cur = filtered;
      }
    }
    cur = applyIndex(cur, p);
    Object out = cur;
    for (int i = 1; i < toks.length; i++) out = applyOp(doc, out, toks[i].trim());
    return out;
  }

  private static boolean isBareOp(String s) {
    String l = s.toLowerCase();
    return l.equals("text") || l.equals("textnodes") || l.equals("html") || l.equals("outerhtml")
        || l.equals("all") || isBareAttr(s);
  }

  private static boolean isBareAttr(String s) {
    return s.matches("(?i)^(href|src|rel|title|alt|value|style|data-[a-z0-9_-]+|name|id|class|content|type|role)$")
        || s.matches("(?i)^attr\\(([^)]+)\\)$");
  }

  private static Elements selectByText(Document doc, Element root, String keyword) {
    String kw = keyword.trim();
    Elements all = root == doc ? doc.getAllElements() : root.getAllElements();
    Elements matched = new Elements();
    for (Element el : all) {
      if (el.text().contains(kw)) matched.add(el);
    }
    Elements minimal = new Elements();
    for (Element el : matched) {
      boolean hasChild = false;
      for (Element child : el.getAllElements()) {
        if (child != el && child.text().contains(kw)) { hasChild = true; break; }
      }
      if (!hasChild) minimal.add(el);
    }
    return minimal.isEmpty() ? matched : minimal;
  }

  private static Object applyOp(Document doc, Object cur, String op) {
    String l = op.toLowerCase();
    if (l.equals("text")) {
      if (cur instanceof String) return cur;
      StringBuilder sb = new StringBuilder();
      for (Element el : (Elements) cur) sb.append(el.wholeText());
      return sb.toString();
    }
    if (l.equals("textnodes")) return textNodes(cur);
    if (l.equals("html")) {
      if (cur instanceof String) return cur;
      Elements els = (Elements) cur;
      return els.isEmpty() ? "" : els.first().html();
    }
    if (l.equals("outerhtml")) {
      if (cur instanceof String) return cur;
      Elements els = (Elements) cur;
      StringBuilder sb = new StringBuilder();
      for (Element el : els) sb.append(el.outerHtml());
      return sb.toString();
    }
    if (l.equals("all")) {
      if (cur instanceof String) return cur;
      List<String> ss = new ArrayList<>();
      for (Element el : (Elements) cur) ss.add(el.text());
      return String.join("\n", ss);
    }
    if (op.matches("(?i)^attr\\(([^)]+)\\)$")) {
      String name = op.substring(5, op.length() - 1).trim().toLowerCase();
      return attrOf(cur, name);
    }
    if (op.matches("(?i)^(href|src|rel|title|alt|value|style|data-[a-z0-9_-]+|name|id|class|content|type|role)$")) {
      return attrOf(cur, op.toLowerCase());
    }
    Step sub = parseStep(op);
    Elements next = new Elements();
    if (sub.css.equals("*")) {
      return cur;
    }
    if (cur instanceof String) return cur;
    for (Element el : (Elements) cur) {
      next.addAll(el.select(sub.css));
    }
    if (next.isEmpty() && !(cur instanceof String)) {
      for (Element el : (Elements) cur) {
        try { if (el.is(sub.css)) next.add(el); } catch (Exception ignored) {}
      }
    }
    return applyIndex(next, sub);
  }

  private static String attrOf(Object cur, String name) {
    if (cur instanceof String) return "";
    Elements els = (Elements) cur;
    return els.isEmpty() ? "" : els.first().attr(name);
  }

  private static String textNodes(Object cur) {
    if (cur instanceof String) return (String) cur;
    List<String> out = new ArrayList<>();
    for (Element el : (Elements) cur) collectTextNodes(el, out);
    return String.join("\n", out);
  }

  private static void collectTextNodes(Node node, List<String> out) {
    if (node instanceof TextNode) {
      String data = ((TextNode) node).getWholeText();
      if (data != null && !data.isEmpty()) out.add(data);
      return;
    }
    for (Node child : node.childNodes()) collectTextNodes(child, out);
  }

  private static String toText(Object sel) {
    if (sel == null) return "";
    if (sel instanceof String) return (String) sel;
    if (sel instanceof JsonPathValue) return ((JsonPathValue) sel).text;
    if (sel instanceof Elements) {
      Elements els = (Elements) sel;
      List<String> parts = new ArrayList<>();
      for (Element el : els) {
        String t = el.wholeText().trim();
        if (!t.isEmpty()) parts.add(t);
      }
      return String.join("\n", parts);
    }
    if (sel instanceof Element) return ((Element) sel).text();
    return String.valueOf(sel);
  }
}
