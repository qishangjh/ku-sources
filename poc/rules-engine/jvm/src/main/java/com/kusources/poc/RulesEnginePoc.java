package com.kusources.poc;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.select.Elements;
import org.mozilla.javascript.BaseFunction;
import org.mozilla.javascript.ClassShutter;
import org.mozilla.javascript.Context;
import org.mozilla.javascript.ContextFactory;
import org.mozilla.javascript.EcmaError;
import org.mozilla.javascript.EvaluatorException;
import org.mozilla.javascript.Function;
import org.mozilla.javascript.NativeArray;
import org.mozilla.javascript.NativeObject;
import org.mozilla.javascript.RhinoException;
import org.mozilla.javascript.Scriptable;
import org.mozilla.javascript.ScriptableObject;
import org.mozilla.javascript.Undefined;
import org.mozilla.javascript.WrappedException;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Minimal, isolated JVM POC for ku-sources rules engine comparison.
 *
 * Protocol: NDJSON over stdin/stdout.
 *  - Node -> JVM requests: {id, op: ping|parse|parseBatch|eval|run, ...}
 *  - JVM -> Node responses: {id, ok, ...}
 *  - During JS execution, java.ajax/post/Jsoup.connect emits:
 *      {type:"http_request", id:"http-1", request:{url, method, body, headers, timeoutMs}}
 *    and waits for Node to send back (through the existing Node urlGuard/fetch layer):
 *      {type:"http_response", id:"http-1", response:{ok, status, body, finalUrl, error}}
 *
 * Security model:
 *  - Rhino ClassShutter denies ALL Java class access.
 *  - Context.initSafeStandardObjects + dangerous globals removed.
 *  - Only the explicit bridge objects below are visible to scripts; no direct java.net / file / process API.
 *  - No network code exists in the JVM process: every HTTP call must round-trip through Node.
 *  - Instruction observer enforces wall-clock timeout; request count and stack depth are capped.
 */
public class RulesEnginePoc {
  private static final Gson GSON = new GsonBuilder().serializeNulls().create();
  private static final String VERSION = "poc-0.1.0";
  private static final String[] REMOVED_GLOBALS = {
      "Packages", "java", "javax", "org", "com", "edu", "net", "JavaAdapter", "JavaImporter",
      "importPackage", "importClass", "loadClass", "getClass", "load", "quit", "spawn", "sync",
      "runCommand", "readFile", "writeFile", "help", "print"
  };

  private final BufferedReader in;
  private final PrintWriter out;
  private final HttpBridge httpBridge = new HttpBridge();
  private final List<String> events = new ArrayList<>();
  private volatile long deadlineNanos = Long.MAX_VALUE;

  private RulesEnginePoc(BufferedReader in, PrintWriter out) {
    this.in = in;
    this.out = out;
  }

  public static void main(String[] args) throws Exception {
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    PrintWriter out = new PrintWriter(System.out, true, StandardCharsets.UTF_8);
    RulesEnginePoc app = new RulesEnginePoc(in, out);
    JsonObject ready = new JsonObject();
    ready.addProperty("type", "ready");
    ready.addProperty("version", VERSION);
    ready.addProperty("java", System.getProperty("java.version"));
    out.println(GSON.toJson(ready));
    out.flush();
    app.serve();
  }

  private void serve() throws Exception {
    String line;
    while ((line = in.readLine()) != null) {
      if (line.trim().isEmpty()) continue;
      JsonObject req;
      try { req = JsonParser.parseString(line).getAsJsonObject(); }
      catch (Exception e) { continue; }
      String type = str(req, "type", "");
      if (type.equals("http_response")) continue; // consumed by bridge reader
      String id = str(req, "id", null);
      String op = str(req, "op", "ping");
      JsonObject resp;
      try {
        if (op.equals("ping")) {
          resp = new JsonObject();
          resp.addProperty("ok", true);
          resp.addProperty("version", VERSION);
        } else if (op.equals("parse")) {
          resp = handleParse(req);
        } else if (op.equals("parseBatch")) {
          resp = handleParseBatch(req);
        } else if (op.equals("eval")) {
          resp = handleEval(req);
        } else if (op.equals("run")) {
          resp = handleRun(req);
        } else {
          resp = new JsonObject();
          resp.addProperty("ok", false);
          resp.addProperty("error", "UNKNOWN_OP: " + op);
        }
      } catch (Exception e) {
        resp = new JsonObject();
        resp.addProperty("ok", false);
        resp.addProperty("error", String.valueOf(e.getMessage()));
      }
      if (id != null) resp.addProperty("id", id);
      resp.addProperty("type", "result");
      out.println(GSON.toJson(resp));
      out.flush();
    }
  }

  private static String str(JsonObject o, String key, String def) {
    if (o == null || !o.has(key) || o.get(key).isJsonNull()) return def;
    JsonElement e = o.get(key);
    if (e.isJsonPrimitive()) return e.getAsString();
    return e.toString();
  }

  private static int integer(JsonObject o, String key, int def) {
    try {
      if (o != null && o.has(key) && o.get(key).isJsonPrimitive()) return o.get(key).getAsInt();
    } catch (Exception ignored) {}
    return def;
  }

  private static String errorMessage(Throwable e) {
    Throwable cur = e;
    while (cur instanceof WrappedException && ((WrappedException) cur).getWrappedException() != null) {
      cur = ((WrappedException) cur).getWrappedException();
    }
    String msg = cur.getMessage();
    if (msg == null || msg.isEmpty()) msg = String.valueOf(cur);
    return msg;
  }

  /** Mirror JVM run path: accept raw script, or function-body wrapper used by handleRun. */
  private static String compileAny(Context cx, String code) {
    try { cx.compileString(code, "rule", 1, null); return null; }
    catch (Throwable rawErr) {
      try { cx.compileString("(function(){\n" + code + "\n})", "rule", 1, null); return null; }
      catch (Throwable wrapErr) {
        String m = errorMessage(rawErr);
        return (m == null || m.isEmpty()) ? errorMessage(wrapErr) : m;
      }
    }
  }

  private static JsonObject errorResp(String errorKind, String message) {
    JsonObject resp = new JsonObject();
    resp.addProperty("ok", false);
    resp.addProperty("value", "");
    resp.addProperty("errorKind", errorKind);
    resp.addProperty("error", message);
    return resp;
  }

  // ---------------- parse / parseBatch (syntax compatibility) ----------------

  private JsonObject handleParse(JsonObject req) {
    String code = str(req, "code", "");
    String jsLib = str(req, "jsLib", "");
    Context cx = Context.enter();
    try {
      cx.setOptimizationLevel(-1);
      cx.setLanguageVersion(Context.VERSION_ES6);
      cx.setClassShutter(name -> false);
      JsonObject out = new JsonObject();
      out.addProperty("ok", true);
      JsonArray errs = new JsonArray();
      if (jsLib != null && !jsLib.trim().isEmpty()) {
        try { cx.compileString(jsLib, "jsLib", 1, null); }
        catch (Exception e) { errs.add("jsLib: " + errorMessage(e)); }
      }
      if (code != null && !code.trim().isEmpty()) {
        try { cx.compileString(code, "rule", 1, null); }
        catch (Exception e) { errs.add(errorMessage(e)); }
      }
      out.addProperty("jsLibOk", errs.size() == 0 || jsLib == null || jsLib.trim().isEmpty());
      out.addProperty("codeOk", errs.size() == 0 || errs.get(errs.size() - 1).getAsString().startsWith("jsLib:") == false);
      if (errs.size() > 0) out.addProperty("error", errs.get(0).getAsString());
      out.add("errors", errs);
      return out;
    } finally {
      Context.exit();
    }
  }

  private JsonObject handleParseBatch(JsonObject req) {
    JsonArray items = req.has("items") && req.get("items").isJsonArray() ? req.getAsJsonArray("items") : new JsonArray();
    JsonArray results = new JsonArray();
    Context cx = Context.enter();
    try {
      cx.setOptimizationLevel(-1);
      cx.setLanguageVersion(Context.VERSION_ES6);
      cx.setClassShutter(name -> false);
      for (JsonElement el : items) {
        JsonObject item = el.getAsJsonObject();
        JsonObject r = new JsonObject();
        if (item.has("key")) r.add("key", item.get("key"));
        r.addProperty("ok", true);
        String err = null;
        String jsLib = str(item, "jsLib", "");
        String code = str(item, "code", "");
        if (jsLib != null && !jsLib.trim().isEmpty()) {
          String e1 = compileAny(cx, jsLib);
          if (e1 != null) err = "jsLib: " + e1;
        }
        if (err == null && code != null && !code.trim().isEmpty()) {
          String e1 = compileAny(cx, code);
          if (e1 != null) err = e1;
        }
        if (err != null) { r.addProperty("ok", false); r.addProperty("error", err.length() > 300 ? err.substring(0, 300) : err); }
        results.add(r);
      }
    } finally {
      Context.exit();
    }
    JsonObject out = new JsonObject();
    out.addProperty("ok", true);
    out.add("results", results);
    return out;
  }

  // ---------------- declarative eval ----------------

  private JsonObject handleEval(JsonObject req) {
    String html = str(req, "html", "");
    String baseUrl = str(req, "baseUrl", "");
    String json = req.has("json") && !req.get("json").isJsonNull()
        ? (req.get("json").isJsonPrimitive() ? req.get("json").getAsString() : req.get("json").toString())
        : null;
    JsonObject out = new JsonObject();
    out.addProperty("ok", true);
    if (req.has("expr")) {
      out.add("result", LegadoSelector.evaluate(str(req, "expr", ""), html, json, baseUrl).toJson());
    } else if (req.has("rules") && req.get("rules").isJsonArray()) {
      JsonArray results = new JsonArray();
      JsonArray exprs = req.getAsJsonArray("rules");
      for (int i = 0; i < exprs.size(); i++) {
        JsonElement el = exprs.get(i);
        String expr = el.isJsonPrimitive() ? el.getAsString() : str(el.getAsJsonObject(), "expr", "");
        results.add(LegadoSelector.evaluate(expr, html, json, baseUrl).toJson());
      }
      out.add("results", results);
    } else {
      out.add("result", LegadoSelector.evaluate("", html, json, baseUrl).toJson());
    }
    return out;
  }

  // ---------------- Rhino JS sandbox ----------------

  private JsonObject handleRun(JsonObject req) {
    String code = str(req, "code", "");
    String jsLib = str(req, "jsLib", "");
    String html = str(req, "html", "");
    String baseUrl = str(req, "baseUrl", "");
    String resultInput = str(req, "result", "");
    String jsonText = req.has("json") && !req.get("json").isJsonNull()
        ? (req.get("json").isJsonPrimitive() ? req.get("json").getAsString() : req.get("json").toString())
        : null;
    String key = str(req, "key", "");
    int page = integer(req, "page", 1);
    int timeoutMs = Math.max(50, Math.min(15000, integer(req, "timeoutMs", 3000)));
    int maxRequests = Math.max(1, Math.min(20, integer(req, "maxRequests", 8)));

    Map<String, Object> vars = new LinkedHashMap<>();
    if (req.has("vars") && req.get("vars").isJsonObject()) {
      for (Map.Entry<String, JsonElement> e : req.getAsJsonObject("vars").entrySet()) {
        vars.put(e.getKey(), jsonToJava(e.getValue()));
      }
    }
    JsonObject sourceInput = req.has("source") && req.get("source").isJsonObject()
        ? req.getAsJsonObject("source") : new JsonObject();

    events.clear();
    httpBridge.reset(maxRequests, in, out, events);
    long start = System.currentTimeMillis();
    deadlineNanos = System.nanoTime() + timeoutMs * 1_000_000L;

    PocContextFactory factory = new PocContextFactory(deadlineNanos);
    Context cx = factory.enterContext();
    try {
      cx.setOptimizationLevel(-1);
      cx.setLanguageVersion(Context.VERSION_ES6);
      cx.setInstructionObserverThreshold(5000);
      cx.setMaximumInterpreterStackDepth(800);

      Scriptable scope = cx.initSafeStandardObjects(null, false);
      for (String g : REMOVED_GLOBALS) ScriptableObject.deleteProperty(scope, g);

      Document doc = null;
      try { if (!html.isEmpty()) { doc = Jsoup.parse(html, baseUrl); doc.outputSettings().prettyPrint(false); } } catch (Exception ignored) {}
      RunState state = new RunState(doc, baseUrl, vars);
      JsonObject sourceObj = sourceInput.deepCopy();
      if (!sourceObj.has("bookSourceUrl")) sourceObj.addProperty("bookSourceUrl", baseUrl);
      if (!sourceObj.has("key")) sourceObj.addProperty("key", baseUrl);

      Scriptable javaObj = buildJavaObject(cx, scope, state);
      Scriptable sourceObjJs = buildSourceObject(cx, scope, state, sourceObj);
      Scriptable orgObj = buildOrgObject(cx, scope, state);
      Scriptable cookieObj = buildCookieObject(cx, scope, state);
      Scriptable cacheObj = buildCacheObject(cx, scope, state);

      ScriptableObject.putProperty(scope, "result", resultInput);
      ScriptableObject.putProperty(scope, "baseUrl", baseUrl);
      ScriptableObject.putProperty(scope, "key", key);
      ScriptableObject.putProperty(scope, "page", page);
      ScriptableObject.putProperty(scope, "json", jsonText == null ? Undefined.instance : jsonText);
      ScriptableObject.putProperty(scope, "java", javaObj);
      ScriptableObject.putProperty(scope, "source", sourceObjJs);
      ScriptableObject.putProperty(scope, "org", orgObj);
      ScriptableObject.putProperty(scope, "cookie", cookieObj);
      ScriptableObject.putProperty(scope, "cache", cacheObj);
      if (state.jsonDoc != null) ScriptableObject.putProperty(scope, "Json", jsonToJs(cx, scope, state.jsonDoc));

      // jsLib: evaluate first so its function declarations are visible to the rule script (Legado semantics).
      if (jsLib != null && !jsLib.trim().isEmpty()) {
        try {
          cx.evaluateString(scope, jsLib, "jsLib", 1, null);
        } catch (Exception e) {
          return finishError("JS_LIB_ERROR", "jsLib 执行失败: " + truncate(errorMessage(e), 240), vars, start);
        }
      }
      if (System.nanoTime() > deadlineNanos) return finishError("JS_SANDBOX_TIMEOUT", "JS timeout", vars, start);

      // Try expression mode first (matches Node runJsCore's expression/IIFE behavior).
      String trimmed = code == null ? "" : code.trim();
      Object value = null;
      boolean ok = false;
      String errMsg = null;
      try {
        Object compiled = cx.compileString("(function(){ return (" + trimmed + "); })()", "rule", 1, null);
        value = ((org.mozilla.javascript.Script) compiled).exec(cx, scope);
        ok = true;
      } catch (Exception exprErr) {
        // Fall back to statement/function-body mode, with `result` returned when assigned.
        try {
          String body = "(function(){ " + code + "\n; return (typeof result !== 'undefined' ? result : ''); })()";
          Object compiled = cx.compileString(body, "rule", 1, null);
          value = ((org.mozilla.javascript.Script) compiled).exec(cx, scope);
          ok = true;
        } catch (Exception stmtErr) {
          errMsg = errorMessage(stmtErr);
          // Report timeout if deadline expired, otherwise syntax/runtime error.
          if (System.nanoTime() > deadlineNanos || msg(errMsg).contains("JS_TIMEOUT")) {
            return finishError("JS_SANDBOX_TIMEOUT", "脚本执行超时（Rhino 指令观察器）", vars, start);
          }
        }
      }
      if (!ok) {
        String kind = classifyError(errMsg);
        return finishError(kind, truncate(errMsg == null ? "JS_SANDBOX_ERROR" : errMsg, 240), vars, start);
      }
      String outValue = toOutputString(value);
      events.add("script_probe:" + (System.currentTimeMillis() - start) + "ms");
      JsonObject resp = new JsonObject();
      resp.addProperty("ok", true);
      resp.addProperty("value", outValue);
      resp.addProperty("errorKind", (String) null);
      resp.add("vars", javaToJson(vars));
      resp.add("events", eventsToJson());
      resp.addProperty("elapsedMs", System.currentTimeMillis() - start);
      return resp;
    } catch (Exception e) {
      String msg = errorMessage(e);
      String kind = classifyError(msg);
      if (System.nanoTime() > deadlineNanos) kind = "JS_SANDBOX_TIMEOUT";
      return finishError(kind, truncate(msg, 240), vars, start);
    } finally {
      deadlineNanos = Long.MAX_VALUE;
      httpBridge.reset(0, in, out, events);
      Context.exit();
    }
  }

  private JsonObject finishError(String kind, String message, Map<String, Object> vars, long start) {
    JsonObject resp = new JsonObject();
    resp.addProperty("ok", false);
    resp.addProperty("value", "");
    resp.addProperty("errorKind", kind);
    resp.addProperty("error", message);
    resp.add("vars", javaToJson(vars));
    resp.add("events", eventsToJson());
    resp.addProperty("elapsedMs", System.currentTimeMillis() - start);
    return resp;
  }

  private JsonArray eventsToJson() {
    JsonArray arr = new JsonArray();
    for (String e : events) {
      JsonObject o = new JsonObject();
      o.addProperty("kind", "event");
      o.addProperty("message", e);
      arr.add(o);
    }
    return arr;
  }

  private static String msg(String s) { return s == null ? "" : s; }
  private static String truncate(String s, int max) { return s != null && s.length() > max ? s.substring(0, max) : s; }

  private static String classifyError(String message) {
    String m = msg(message);
    if (m.contains("JS_PROBE_REQUEST_LIMIT")) return "JS_PROBE_REQUEST_LIMIT";
    if (m.contains("JS_PROBE_NETWORK_ERROR")) return "JS_PROBE_NETWORK_ERROR";
    if (m.contains("JS_TIMEOUT")) return "JS_SANDBOX_TIMEOUT";
    if (m.toLowerCase().contains("java class") || m.contains("Packages") || m.contains("java.net") || m.toLowerCase().contains("access to java"))
      return "JS_SANDBOX_JAVA_BLOCKED";
    return "JS_SANDBOX_ERROR";
  }

  private String toOutputString(Object value) {
    if (value == null || value instanceof Undefined || value == NullHolder.NULL) return "";
    if (value instanceof String || value instanceof Number || value instanceof Boolean) return Context.toString(value);
    Object converted = toJava(value);
    if (converted instanceof String || converted instanceof Number || converted instanceof Boolean) return String.valueOf(converted);
    return GSON.toJson(converted);
  }

  private static final class NullHolder { static final Object NULL = new Object(); }

  private static Object jsonToJava(JsonElement e) {
    if (e == null || e.isJsonNull()) return null;
    if (e.isJsonPrimitive()) {
      JsonPrimitive p = e.getAsJsonPrimitive();
      if (p.isBoolean()) return p.getAsBoolean();
      if (p.isNumber()) return p.getAsNumber();
      return p.getAsString();
    }
    if (e.isJsonArray()) {
      List<Object> list = new ArrayList<>();
      for (JsonElement x : e.getAsJsonArray()) list.add(jsonToJava(x));
      return list;
    }
    Map<String, Object> map = new LinkedHashMap<>();
    for (Map.Entry<String, JsonElement> x : e.getAsJsonObject().entrySet()) map.put(x.getKey(), jsonToJava(x.getValue()));
    return map;
  }

  private static JsonElement javaToJson(Object v) {
    if (v == null) return JsonNull.INSTANCE;
    if (v instanceof Boolean) return new JsonPrimitive((Boolean) v);
    if (v instanceof Number) return new JsonPrimitive((Number) v);
    if (v instanceof Map) {
      JsonObject o = new JsonObject();
      for (Map.Entry<?, ?> e : ((Map<?, ?>) v).entrySet()) o.add(String.valueOf(e.getKey()), javaToJson(e.getValue()));
      return o;
    }
    if (v instanceof List) {
      JsonArray a = new JsonArray();
      for (Object x : (List<?>) v) a.add(javaToJson(x));
      return a;
    }
    return new JsonPrimitive(String.valueOf(v));
  }

  private static Object toJava(Object v) {
    if (v == null || v instanceof Undefined) return null;
    if (v instanceof String || v instanceof Number || v instanceof Boolean) return v;
    if (v instanceof NativeArray) {
      List<Object> list = new ArrayList<>();
      NativeArray arr = (NativeArray) v;
      for (int i = 0; i < arr.size(); i++) list.add(toJava(arr.get(i, arr)));
      return list;
    }
    if (v instanceof Scriptable) {
      Scriptable s = (Scriptable) v;
      Map<String, Object> map = new LinkedHashMap<>();
      for (Object id : s.getIds()) {
        if (id instanceof String) {
          Object val = s.get((String) id, s);
          if (!(val instanceof Function)) map.put((String) id, toJava(val));
        } else if (id instanceof Integer) {
          // skip numeric indices to avoid self-referencing collections (Jsoup elements wrappers)
        }
      }
      return map;
    }
    return Context.toString(v);
  }

  private static Object jsonToJs(Context cx, Scriptable scope, Object javaVal) {
    if (javaVal == null) return null;
    if (javaVal instanceof String || javaVal instanceof Number || javaVal instanceof Boolean) return javaVal;
    if (javaVal instanceof List) {
      List<?> list = (List<?>) javaVal;
      Object[] arr = new Object[list.size()];
      for (int i = 0; i < list.size(); i++) arr[i] = jsonToJs(cx, scope, list.get(i));
      return cx.newArray(scope, arr);
    }
    if (javaVal instanceof Map) {
      Scriptable obj = cx.newObject(scope);
      for (Map.Entry<?, ?> e : ((Map<?, ?>) javaVal).entrySet()) {
        ScriptableObject.putProperty(obj, String.valueOf(e.getKey()), jsonToJs(cx, scope, e.getValue()));
      }
      return obj;
    }
    return javaVal;
  }

  private static String trimText(String s) { return s == null ? "" : s.trim(); }

  private static class RunState {
    final Document doc;
    final String baseUrl;
    final Map<String, Object> vars;
    final Map<String, String> cookies = new HashMap<>();
    final Map<String, Object> cache = new HashMap<>();
    JsonObject jsonDoc;
    long lastHttpStatus = 0;
    String lastResponse = "";

    RunState(Document doc, String baseUrl, Map<String, Object> vars) {
      this.doc = doc;
      this.baseUrl = baseUrl;
      this.vars = vars;
    }
  }

  private interface FnBody { Object call(Context cx, Scriptable scope, Object[] args) throws Exception; }

  private static class HostFn extends BaseFunction {
    private final String fnName;
    private final FnBody body;
    private final RunState state;
    HostFn(String name, RunState state, FnBody body) { this.fnName = name; this.state = state; this.body = body; }
    @Override public String getFunctionName() { return fnName; }
    @Override public Object call(Context cx, Scriptable scope, Scriptable thisObj, Object[] args) {
      try { return body.call(cx, scope, args); }
      catch (RuntimeException e) {
        // Convert host/bridge errors into ECMAScript TypeError so script try/catch can handle them
        // (e.g. Legado scripts wrap java.ajax in try/catch), while still propagating kind in message.
        if (e instanceof RhinoException) throw e;
        String m = e.getMessage() == null ? String.valueOf(e) : e.getMessage();
        throw org.mozilla.javascript.ScriptRuntime.typeError(m);
      }
      catch (Exception e) { throw org.mozilla.javascript.ScriptRuntime.typeError(String.valueOf(e.getMessage())); }
    }
  }

  private static String argStr(Object[] args, int i) {
    if (args == null || i >= args.length) return "";
    Object v = args[i];
    if (v == null || v instanceof Undefined) return "";
    return Context.toString(v);
  }

  private static String redactText(String s) {
    return s == null ? "" : s.replaceAll("(?i)(github_pat_[A-Za-z0-9_]{10,}|ghp_[A-Za-z0-9]{20,}|Bearer\\s+[A-Za-z0-9._~+/=-]{8,}|(?:token|key|sign|password|secret)=[^&\\s\"']+)", "[REDACTED]");
  }

  private Scriptable buildJavaObject(Context cx, Scriptable scope, RunState state) {
    NativeObject javaObj = new NativeObject();
    javaObj.setPrototype(null);
    javaObj.setParentScope(scope);
    putFn(javaObj, "log", state, (c, s, a) -> {
      events.add("log:" + redactText(argStr(a, a.length > 1 ? 1 : 0)));
      return Undefined.instance;
    });
    putFn(javaObj, "toast", state, (c, s, a) -> { events.add("toast"); return Undefined.instance; });
    putFn(javaObj, "longToast", state, (c, s, a) -> { events.add("longToast"); return Undefined.instance; });
    putFn(javaObj, "getUrl", state, (c, s, a) -> state.baseUrl);
    putFn(javaObj, "getString", state, (c, s, a) -> {
      String expr = argStr(a, 0);
      if (state.doc == null) return "";
      LegadoSelector.Result r = LegadoSelector.evaluate(expr, state.doc.html(), null, state.baseUrl);
      return r.value == null ? "" : r.value;
    });
    putFn(javaObj, "getElement", state, (c, s, a) -> {
      String selector = argStr(a, 0);
      NativeObject el = new NativeObject();
      el.setParentScope(s);
      putFn(el, "text", state, (c2, s2, a2) -> evalString(selector, state, "text"));
      putFn(el, "html", state, (c2, s2, a2) -> evalString(selector, state, "html"));
      putFn(el, "attr", state, (c2, s2, a2) -> {
        String name = argStr(a2, 0);
        return evalString(selector + "@attr(" + name + ")", state, null);
      });
      putFn(el, "absUrl", state, (c2, s2, a2) -> {
        String name = argStr(a2, 0);
        String raw = evalString(selector + "@attr(" + name + ")", state, null);
        if (raw == null || raw.isEmpty()) return "";
        try { return java.net.URI.create(state.baseUrl).resolve(raw).toString(); }
        catch (Exception e) { return raw; }
      });
      putFn(el, "toString", state, (c2, s2, a2) -> evalString(selector, state, "text"));
      return el;
    });
    putFn(javaObj, "getAllElement", state, (c, s, a) -> {
      String selector = argStr(a, 0);
      String val = state.doc == null ? "" : LegadoSelector.evaluate(selector, state.doc.html(), null, state.baseUrl).value;
      String[] lines = val == null ? new String[0] : val.split("\\n");
      List<Object> out = new ArrayList<>();
      for (String line : lines) {
        if (line.trim().isEmpty()) continue;
        NativeObject el = new NativeObject();
        el.setParentScope(s);
        putFn(el, "text", state, (c2, s2, a2) -> line);
        putFn(el, "toString", state, (c2, s2, a2) -> line);
        out.add(el);
      }
      return cx.newArray(s, out.toArray());
    });
    putFn(javaObj, "getHtml", state, (c, s, a) -> {
      String selector = argStr(a, 0);
      if (state.doc == null) return "";
      String s2 = selector.replaceFirst("^@@", "").trim();
      try {
        Elements els = s2.isEmpty() ? new Elements(state.doc) : state.doc.select(s2);
        return els.isEmpty() ? "" : els.first().html();
      } catch (Exception e) { return ""; }
    });
    putFn(javaObj, "get", state, (c, s, a) -> {
      String key = argStr(a, 0);
      if (key.startsWith("http://") || key.startsWith("https://")) return httpBridge.request(key, optionsArgToJson(a.length > 1 ? a[1] : null, c));
      if (state.vars.containsKey(key)) return jsonToJs(c, s, jsonToJava(javaToJson(state.vars.get(key))));
      return "";
    });
    putFn(javaObj, "put", state, (c, s, a) -> {
      String key = argStr(a, 0);
      Object val = a.length > 1 ? toJava(a[1]) : null;
      state.vars.put(key, val);
      return val;
    });
    putFn(javaObj, "ajax", state, (c, s, a) -> {
      String url = argStr(a, 0);
      return httpBridge.request(url, optionsArgToJson(a.length > 1 ? a[1] : null, c));
    });
    putFn(javaObj, "post", state, (c, s, a) -> {
      String url = argStr(a, 0);
      String body = argStr(a, 1);
      JsonObject opts = parseOptions(a.length > 2 ? a[2] : null, c);
      opts.addProperty("method", "POST");
      if (!opts.has("body")) opts.addProperty("body", body);
      return httpBridge.request(url, opts.toString());
    });
    putFn(javaObj, "getCookie", state, (c, s, a) -> {
      String origin = originOf(argStr(a, 0));
      return state.cookies.getOrDefault(origin, "");
    });
    putFn(javaObj, "putCookie", state, (c, s, a) -> {
      state.cookies.put(originOf(argStr(a, 0)), argStr(a, 1));
      return Undefined.instance;
    });
    putFn(javaObj, "removeCookie", state, (c, s, a) -> {
      state.cookies.remove(originOf(argStr(a, 0)));
      return Undefined.instance;
    });
    putFn(javaObj, "md5Encode", state, (c, s, a) -> md5(argStr(a, 0)));
    putFn(javaObj, "base64Encode", state, (c, s, a) -> Base64.getEncoder().encodeToString(argStr(a, 0).getBytes(StandardCharsets.UTF_8)));
    putFn(javaObj, "base64Decode", state, (c, s, a) -> {
      try { return new String(Base64.getDecoder().decode(argStr(a, 0)), StandardCharsets.UTF_8); }
      catch (Exception e) { return ""; }
    });
    putFn(javaObj, "base64DecodeToByteArray", state, (c, s, a) -> {
      try { return new String(Base64.getDecoder().decode(argStr(a, 0)), StandardCharsets.UTF_8); }
      catch (Exception e) { return ""; }
    });
    putFn(javaObj, "encodeURI", state, (c, s, a) -> encodeComponent(argStr(a, 0)));
    putFn(javaObj, "decodeURI", state, (c, s, a) -> {
      try { return java.net.URLDecoder.decode(argStr(a, 0), StandardCharsets.UTF_8); }
      catch (Exception e) { return argStr(a, 0); }
    });
    putFn(javaObj, "timeFormat", state, (c, s, a) -> argStr(a, 0));
    putFn(javaObj, "t2s", state, (c, s, a) -> argStr(a, 0));
    return javaObj;
  }

  private static String evalString(String expr, RunState state, String suffix) {
    if (state.doc == null) return "";
    String full = expr == null ? "" : expr;
    if (suffix != null && !suffix.isEmpty()) full = full + "@" + suffix;
    LegadoSelector.Result r = LegadoSelector.evaluate(full, state.doc.html(), null, state.baseUrl);
    return r.value == null ? "" : r.value;
  }

  private static void putFn(Scriptable obj, String name, RunState state, FnBody body) {
    ScriptableObject.putProperty(obj, name, new HostFn(name, state, body));
  }

  private static String originOf(String url) {
    try { java.net.URI u = java.net.URI.create(url); return u.getScheme() + "://" + u.getAuthority(); }
    catch (Exception e) { return url == null ? "" : url; }
  }

  private static String md5(String s) {
    try {
      MessageDigest md = MessageDigest.getInstance("MD5");
      byte[] d = md.digest(s.getBytes(StandardCharsets.UTF_8));
      StringBuilder sb = new StringBuilder();
      for (byte b : d) sb.append(String.format("%02x", b));
      return sb.toString();
    } catch (Exception e) { return ""; }
  }

  private static String encodeComponent(String s) {
    StringBuilder sb = new StringBuilder();
    for (byte b : s.getBytes(StandardCharsets.UTF_8)) {
      int c = b & 0xff;
      if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || "-_.!~*'()".indexOf(c) >= 0) sb.append((char) c);
      else sb.append('%').append(String.format("%02X", c));
    }
    return sb.toString();
  }

  private static JsonObject parseOptions(Object arg, Context cx) {
    if (arg == null || arg instanceof Undefined) return new JsonObject();
    try {
      if (arg instanceof String) {
        String s = ((String) arg).trim();
        if (s.startsWith("{")) return JsonParser.parseString(s).getAsJsonObject();
      } else if (arg instanceof Scriptable) {
        Object jsonFn = ScriptableObject.getProperty((Scriptable) arg, "toJSON");
        // Convert via toJava -> JsonElement
        Object j = toJava(arg);
        JsonElement el = javaToJson(j);
        if (el != null && el.isJsonObject()) return el.getAsJsonObject();
      }
    } catch (Exception ignored) {}
    return new JsonObject();
  }

  private static String optionsArgToJson(Object arg, Context cx) {
    // Accept "url,{\"headers\":...}" style: option may be string or object.
    try {
      if (arg == null || arg instanceof Undefined) return "{}";
      JsonObject o = parseOptions(arg, cx);
      return o.toString();
    } catch (Exception e) { return "{}"; }
  }

  private Scriptable buildSourceObject(Context cx, Scriptable scope, RunState state, JsonObject source) {
    NativeObject obj = new NativeObject();
    obj.setParentScope(scope);
    for (Map.Entry<String, JsonElement> e : source.entrySet()) {
      ScriptableObject.putProperty(obj, e.getKey(), jsonToJs(cx, scope, jsonToJava(e.getValue())));
    }
    putFn(obj, "getString", state, (c, s, a) -> {
      String k = argStr(a, 0);
      if (state.vars.containsKey(k)) return jsonToJs(c, s, state.vars.get(k));
      return "";
    });
    putFn(obj, "get", state, (c, s, a) -> {
      String k = argStr(a, 0);
      return state.vars.containsKey(k) ? jsonToJs(c, s, state.vars.get(k)) : "";
    });
    putFn(obj, "getBook", state, (c, s, a) -> cx.newObject(s));
    putFn(obj, "getKey", state, (c, s, a) -> str(source, "key", state.baseUrl));
    return obj;
  }

  private Scriptable buildCookieObject(Context cx, Scriptable scope, RunState state) {
    NativeObject obj = new NativeObject();
    obj.setParentScope(scope);
    putFn(obj, "getCookie", state, (c, s, a) -> state.cookies.getOrDefault(originOf(argStr(a, 0)), ""));
    putFn(obj, "setCookie", state, (c, s, a) -> { state.cookies.put(originOf(argStr(a, 0)), argStr(a, 1)); return Undefined.instance; });
    putFn(obj, "removeCookie", state, (c, s, a) -> { state.cookies.remove(originOf(argStr(a, 0))); return Undefined.instance; });
    return obj;
  }

  private Scriptable buildCacheObject(Context cx, Scriptable scope, RunState state) {
    NativeObject obj = new NativeObject();
    obj.setParentScope(scope);
    putFn(obj, "get", state, (c, s, a) -> {
      String k = argStr(a, 0);
      return state.cache.containsKey(k) ? jsonToJs(c, s, state.cache.get(k)) : Undefined.instance;
    });
    putFn(obj, "put", state, (c, s, a) -> { state.cache.put(argStr(a, 0), a.length > 1 ? toJava(a[1]) : null); return Undefined.instance; });
    putFn(obj, "remove", state, (c, s, a) -> { state.cache.remove(argStr(a, 0)); return Undefined.instance; });
    putFn(obj, "clear", state, (c, s, a) -> { state.cache.clear(); return Undefined.instance; });
    return obj;
  }

  /** Pseudo Java binding for org.jsoup.Jsoup.parse/connect (backed by Jsoup DOM + Node HTTP bridge, no real Java class access). */
  private Scriptable buildOrgObject(Context cx, Scriptable scope, RunState state) {
    NativeObject jsoupNs = new NativeObject();
    jsoupNs.setParentScope(scope);
    NativeObject jsoupClass = new NativeObject();
    jsoupClass.setParentScope(scope);
    putFn(jsoupClass, "parse", state, (c, s, a) -> {
      String input = argStr(a, 0);
      Document d = Jsoup.parse(input, state.baseUrl);
      d.outputSettings().prettyPrint(false);
      return wrapJsoupDoc(c, s, state, d);
    });
    putFn(jsoupClass, "connect", state, (c, s, a) -> {
      String url = argStr(a, 0);
      NativeObject conn = new NativeObject();
      conn.setParentScope(s);
      putFn(conn, "get", state, (c2, s2, a2) -> httpBridge.request(url, "{\"method\":\"GET\"}"));
      putFn(conn, "post", state, (c2, s2, a2) -> httpBridge.request(url, "{\"method\":\"POST\"}"));
      putFn(conn, "header", state, (c2, s2, a2) -> conn);
      putFn(conn, "userAgent", state, (c2, s2, a2) -> conn);
      putFn(conn, "timeout", state, (c2, s2, a2) -> conn);
      return conn;
    });
    ScriptableObject.putProperty(jsoupNs, "Jsoup", jsoupClass);
    NativeObject org = new NativeObject();
    org.setParentScope(scope);
    ScriptableObject.putProperty(org, "jsoup", jsoupNs);
    // Explicitly do NOT expose other org.* / Java classes; ClassShutter also blocks them.
    return org;
  }

  private Scriptable wrapJsoupDoc(Context cx, Scriptable scope, RunState state, Document doc) {
    NativeObject o = new NativeObject();
    o.setParentScope(scope);
    putFn(o, "select", state, (c, s, a) -> wrapJsoupElements(c, s, state, doc.select(argStr(a, 0))));
    putFn(o, "text", state, (c, s, a) -> doc.text());
    putFn(o, "html", state, (c, s, a) -> doc.html());
    return o;
  }

  private Scriptable wrapJsoupElements(Context cx, Scriptable scope, RunState state, Elements els) {
    return wrapJsoupElements(cx, scope, state, els, 0);
  }

  private Scriptable wrapJsoupElements(Context cx, Scriptable scope, RunState state, Elements els, int depth) {
    NativeObject o = new NativeObject();
    o.setParentScope(scope);
    putFn(o, "size", state, (c, s, a) -> els.size());
    putFn(o, "text", state, (c, s, a) -> els.text());
    putFn(o, "html", state, (c, s, a) -> els.isEmpty() ? "" : els.first().html());
    putFn(o, "outerHtml", state, (c, s, a) -> els.isEmpty() ? "" : els.first().outerHtml());
    putFn(o, "attr", state, (c, s, a) -> els.isEmpty() ? "" : els.first().attr(argStr(a, 0)));
    putFn(o, "first", state, (c, s, a) -> wrapJsoupElements(c, s, state, els.isEmpty() ? new Elements() : new Elements(els.first()), depth + 1));
    putFn(o, "eq", state, (c, s, a) -> {
      int i = 0;
      try { i = (int) Context.toNumber(a[0]); } catch (Exception ignored) {}
      return wrapJsoupElements(c, s, state, els.isEmpty() ? new Elements() : new Elements(els.eq(i)), depth + 1);
    });
    putFn(o, "get", state, (c, s, a) -> {
      int i = 0;
      try { i = (int) Context.toNumber(a[0]); } catch (Exception ignored) {}
      return wrapJsoupElements(c, s, state, els.isEmpty() ? new Elements() : new Elements(els.eq(i)), depth + 1);
    });
    putFn(o, "select", state, (c, s, a) -> wrapJsoupElements(c, s, state, els.select(argStr(a, 0)), depth + 1));
    putFn(o, "is", state, (c, s, a) -> !els.isEmpty() && els.first().is(argStr(a, 0)));
    putFn(o, "forEach", state, (c, s, a) -> {
      if (a.length > 0 && a[0] instanceof Function) {
        Function fn = (Function) a[0];
        for (int i = 0; i < els.size(); i++) {
          fn.call(c, s, s, new Object[]{wrapJsoupElements(c, s, state, new Elements(els.get(i)), depth + 1), i});
        }
      }
      return Undefined.instance;
    });
    putFn(o, "each", state, (c, s, a) -> {
      if (a.length > 0 && a[0] instanceof Function) {
        Function fn = (Function) a[0];
        for (int i = 0; i < els.size(); i++) {
          fn.call(c, s, s, new Object[]{i, wrapJsoupElements(c, s, state, new Elements(els.get(i)), depth + 1)});
        }
      }
      return Undefined.instance;
    });
    // Numeric index properties (first level only) for a[i].text() compatibility.
    if (depth == 0) {
      for (int i = 0; i < els.size() && i < 200; i++) {
        ScriptableObject.putProperty(o, i, wrapJsoupElements(cx, scope, state, new Elements(els.get(i)), depth + 1));
      }
    }
    return o;
  }

  /** Rhino ContextFactory enforcing a wall-clock deadline via instruction observer. */
  private static class PocContextFactory extends ContextFactory {
    private final long deadlineNanos;
    PocContextFactory(long deadlineNanos) { this.deadlineNanos = deadlineNanos; }
    @Override protected Context makeContext() {
      Context cx = super.makeContext();
      cx.setOptimizationLevel(-1);
      cx.setInstructionObserverThreshold(5000);
      cx.setMaximumInterpreterStackDepth(800);
      cx.setClassShutter(name -> false);
      return cx;
    }
    @Override protected void observeInstructionCount(Context cx, int instructionCount) {
      if (System.nanoTime() > deadlineNanos) throw new RuntimeException("JS_TIMEOUT");
    }
    @Override protected boolean hasFeature(Context cx, int featureIndex) {
      if (featureIndex == Context.FEATURE_E4X) return false;
      return super.hasFeature(cx, featureIndex);
    }
  }

  /** HTTP bridge: emits NDJSON request to Node and blocks until Node returns a response through safe network layer. */
  private class HttpBridge {
    private final Gson gson = GSON;
    private int maxRequests = 8;
    private int count = 0;
    private int seq = 0;
    private BufferedReader inRef;
    private PrintWriter outRef;
    private List<String> eventList;

    void reset(int maxRequests, BufferedReader in, PrintWriter out, List<String> events) {
      this.maxRequests = maxRequests;
      this.count = 0;
      this.inRef = in;
      this.outRef = out;
      this.eventList = events;
    }

    String request(String url, String optionsJson) {
      if (maxRequests <= 0) throw new RuntimeException("HTTP_BRIDGE_UNINITIALIZED");
      if (count >= maxRequests) throw new RuntimeException("JS_PROBE_REQUEST_LIMIT: 脚本请求次数超限（上限 " + maxRequests + " 次）");
      if (System.nanoTime() > deadlineNanos) throw new RuntimeException("JS_TIMEOUT");
      count++;
      JsonObject opts;
      try { opts = optionsJson == null || optionsJson.trim().isEmpty() ? new JsonObject() : JsonParser.parseString(optionsJson).getAsJsonObject(); }
      catch (Exception e) { opts = new JsonObject(); }
      // Support "url,{options}" merged syntax.
      String actualUrl = url == null ? "" : url.trim();
      int comma = findUrlOptionsComma(actualUrl);
      if (comma > 0) {
        String maybe = actualUrl.substring(comma + 1).trim();
        if (maybe.startsWith("{")) {
          try {
            JsonObject merged = JsonParser.parseString(maybe).getAsJsonObject();
            for (Map.Entry<String, JsonElement> e : merged.entrySet()) if (!opts.has(e.getKey())) opts.add(e.getKey(), e.getValue());
            actualUrl = actualUrl.substring(0, comma).trim();
          } catch (Exception ignored) {}
        }
      }
      if (!actualUrl.startsWith("http://") && !actualUrl.startsWith("https://")) {
        try { actualUrl = java.net.URI.create(stateBaseForResolve()).resolve(actualUrl).toString(); } catch (Exception ignored) {}
      }
      String reqId = "http-" + (++seq);
      JsonObject request = new JsonObject();
      request.addProperty("url", actualUrl);
      request.addProperty("method", opts.has("method") ? opts.get("method").getAsString() : "GET");
      if (opts.has("body") && !opts.get("body").isJsonNull()) request.add("body", opts.get("body"));
      if (opts.has("headers")) request.add("headers", opts.get("headers"));
      request.addProperty("timeoutMs", Integer.parseInt(str(opts, "timeoutMs", "6000")));
      JsonObject msg = new JsonObject();
      msg.addProperty("type", "http_request");
      msg.addProperty("id", reqId);
      msg.add("request", request);
      outRef.println(gson.toJson(msg));
      outRef.flush();
      try {
        while (true) {
          String line = inRef.readLine();
          if (line == null) throw new RuntimeException("JS_PROBE_NETWORK_ERROR: 桥接进程已关闭");
          if (line.trim().isEmpty()) continue;
          JsonObject m = JsonParser.parseString(line).getAsJsonObject();
          if (!"http_response".equals(str(m, "type", ""))) continue;
          if (!reqId.equals(str(m, "id", ""))) continue;
          JsonObject resp = m.has("response") && m.get("response").isJsonObject() ? m.getAsJsonObject("response") : new JsonObject();
          boolean ok = resp.has("ok") && resp.get("ok").getAsBoolean();
          int status = resp.has("status") ? resp.get("status").getAsInt() : 0;
          String body = str(resp, "body", "");
          String err = str(resp, "error", "");
          eventList.add("script_http:" + status + ":" + (ok ? "ok" : "fail") + ":" + truncate(actualUrl, 120));
          if (!ok) throw new RuntimeException("JS_PROBE_NETWORK_ERROR: java.ajax 请求失败: " + (err.isEmpty() ? "HTTP " + status : err));
          return body;
        }
      } catch (RuntimeException e) {
        throw e;
      } catch (Exception e) {
        throw new RuntimeException("JS_PROBE_NETWORK_ERROR: " + e.getMessage());
      }
    }

    private String stateBaseForResolve() {
      // The run's baseUrl is not stored on bridge; relative URLs in POC fixtures use absolute URLs.
      return "http://127.0.0.1/";
    }

    private int findUrlOptionsComma(String url) {
      // Find `,{...}` suffix outside query string from the end.
      int idx = url.indexOf(",{");
      return idx;
    }
  }
}
