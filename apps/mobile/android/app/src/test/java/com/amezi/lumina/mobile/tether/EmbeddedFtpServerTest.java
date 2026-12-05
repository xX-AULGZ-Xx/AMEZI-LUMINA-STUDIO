package com.amezi.lumina.mobile.tether;

import org.junit.Test;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

public class EmbeddedFtpServerTest {

    @Test
    public void testPassiveFtpUploadSavesFileAtomicallyAndFiresCallback() throws Exception {
        File tmpDir = Files.createTempDirectory("amezi_ftp_test").toFile();
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<File> capturedFile = new AtomicReference<>();
        AtomicReference<String> capturedChannel = new AtomicReference<>();

        EmbeddedFtpServer server = new EmbeddedFtpServer(
            0,
            "amezi",
            "1234",
            tmpDir,
            new TetherCallback() {
                @Override
                public void onPhotoCaptured(File file, String channel, String originalName) {
                    capturedFile.set(file);
                    capturedChannel.set(channel);
                    latch.countDown();
                }

                @Override
                public void onStatusChanged(String status, String detail) {
                }
            }
        );

        server.start();
        try (
            Socket ctrl = new Socket("127.0.0.1", server.getBoundPort());
            BufferedReader in = new BufferedReader(new InputStreamReader(ctrl.getInputStream(), StandardCharsets.UTF_8));
            PrintWriter out = new PrintWriter(new OutputStreamWriter(ctrl.getOutputStream(), StandardCharsets.UTF_8), true)
        ) {
            assertTrue(in.readLine().startsWith("220"));

            out.print("USER amezi\r\n"); out.flush();
            assertTrue(in.readLine().startsWith("331"));

            out.print("PASS 1234\r\n"); out.flush();
            assertTrue(in.readLine().startsWith("230"));

            out.print("TYPE I\r\n"); out.flush();
            assertTrue(in.readLine().startsWith("200"));

            out.print("PASV\r\n"); out.flush();
            String pasvResp = in.readLine();
            assertTrue(pasvResp.startsWith("227"));

            Matcher m = Pattern.compile("\\((\\d+),(\\d+),(\\d+),(\\d+),(\\d+),(\\d+)\\)").matcher(pasvResp);
            assertTrue("Expected PASV port tuple in: " + pasvResp, m.find());
            int dataPort = (Integer.parseInt(m.group(5)) << 8) + Integer.parseInt(m.group(6));

            byte[] payload = "FAKE_JPEG_CAMERA_SHOT_BYTES_123456".getBytes(StandardCharsets.UTF_8);
            try (Socket data = new Socket("127.0.0.1", dataPort)) {
                out.print("STOR DSC_9001.JPG\r\n"); out.flush();
                assertTrue(in.readLine().startsWith("150"));
                OutputStream dos = data.getOutputStream();
                dos.write(payload);
                dos.flush();
            }

            assertTrue(in.readLine().startsWith("226"));
            out.print("QUIT\r\n"); out.flush();

            assertTrue("Callback should fire within 5s", latch.await(5, TimeUnit.SECONDS));
            assertNotNull(capturedFile.get());
            assertEquals("wifi_ftp", capturedChannel.get());
            assertEquals("DSC_9001.JPG", capturedFile.get().getName());
            assertArrayEquals(payload, Files.readAllBytes(capturedFile.get().toPath()));
        } finally {
            server.stop();
        }
    }

    @Test
    public void testMatchesFileFilterAllJpegRaw() {
        assertTrue(EmbeddedFtpServer.matchesFileFilter("DSC_0001.NEF", "all"));
        assertTrue(EmbeddedFtpServer.matchesFileFilter("DSC_0001.JPG", "all"));
        assertTrue(EmbeddedFtpServer.matchesFileFilter("DSC_0001.JPG", "jpeg_only"));
        assertFalse(EmbeddedFtpServer.matchesFileFilter("DSC_0001.NEF", "jpeg_only"));
        assertFalse(EmbeddedFtpServer.matchesFileFilter("IMG_0001.CR3", "jpeg_only"));
        assertTrue(EmbeddedFtpServer.matchesFileFilter("DSC_0001.NEF", "raw_only"));
        assertTrue(EmbeddedFtpServer.matchesFileFilter("IMG_0001.CR3", "raw_only"));
        assertFalse(EmbeddedFtpServer.matchesFileFilter("DSC_0001.JPG", "raw_only"));
        assertFalse(EmbeddedFtpServer.matchesFileFilter("NOTES.TXT", "all"));
    }
}
