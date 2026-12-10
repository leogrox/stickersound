package io.github.leogrox.stickersound;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.webkit.JavascriptInterface;
import java.io.File;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.util.Iterator;
import java.util.Map;
import java.util.TreeMap;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/**
 * android/bridge-api.json es el contrato entre la web y la app. Aquí se comprueba que la app expone
 * exactamente esos métodos (ni más ni menos) con ese número de argumentos de texto. Las pruebas de la web
 * usan el mismo archivo para simular la app.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class BridgeContractTest {
    private static JSONObject contract() throws Exception {
        File f = new File("../bridge-api.json");
        assertTrue("No se encuentra " + f.getAbsolutePath(), f.isFile());
        return new JSONObject(new String(Files.readAllBytes(f.toPath()), "UTF-8"));
    }

    @Test
    public void exposedMethodsMatchTheContract() throws Exception {
        JSONObject c = contract();
        assertEquals(NativeBridge.API, c.getInt("api"));
        Map<String, Integer> expected = new TreeMap<>();
        JSONObject methods = c.getJSONObject("methods");
        for (Iterator<String> it = methods.keys(); it.hasNext(); ) {
            String name = it.next();
            expected.put(name, methods.getJSONObject(name).getJSONArray("args").length());
        }
        Map<String, Integer> actual = new TreeMap<>();
        for (Method m : NativeBridge.class.getDeclaredMethods()) {
            if (m.getAnnotation(JavascriptInterface.class) == null) continue;
            assertTrue(m.getName() + " debe ser público", java.lang.reflect.Modifier.isPublic(m.getModifiers()));
            assertEquals(m.getName() + " debe devolver texto", String.class, m.getReturnType());
            for (Class<?> p : m.getParameterTypes()) assertEquals(m.getName() + ": todos los argumentos son texto", String.class, p);
            actual.put(m.getName(), m.getParameterCount());
        }
        assertEquals(expected, actual);
    }

    @Test
    public void asyncMethodsAreTheOnesThatTakeARequestId() throws Exception {
        JSONObject methods = contract().getJSONObject("methods");
        for (Iterator<String> it = methods.keys(); it.hasNext(); ) {
            String name = it.next();
            JSONObject spec = methods.getJSONObject(name);
            boolean takesId = spec.getJSONArray("args").length() > 0 && "requestId".equals(spec.getJSONArray("args").getString(0));
            assertEquals(name, spec.optBoolean("async", false), takesId);
        }
        assertNotNull(methods.getJSONObject("packAdd"));
    }
}
