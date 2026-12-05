package com.amezi.lumina.mobile.ai;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class AiModelCatalogTest {
    @Test
    public void testCatalogEntriesAndLookup() {
        assertEquals(3, AiModelCatalog.MODELS.size());
        for (AiModelCatalog.ModelSpec spec : AiModelCatalog.MODELS) {
            assertTrue(spec.url.startsWith("https://"));
            assertTrue(spec.inputSize >= 256);
            assertTrue(spec.approxMb > 0);
            assertNotNull(AiModelCatalog.findById(spec.id));
        }
        assertNull(AiModelCatalog.findById("non_existent_model"));
    }
}
