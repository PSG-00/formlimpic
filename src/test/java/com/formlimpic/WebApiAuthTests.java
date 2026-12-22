package com.formlimpic;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class WebApiAuthTests {
    @TempDir
    Path dir;

    @Test
    void authFlowAndMyPage() throws Exception {
        ReceiptStore store = new ReceiptStore(dir.resolve("auth_journal"), Clock.systemUTC());
        BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
        DiscordWebhookService discordService = new DiscordWebhookService(store);
        WebApi api = new WebApi(store, encoder, discordService);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(api).build();

        MockHttpSession session = new MockHttpSession();

        // 1. Initially unauthenticated
        mockMvc.perform(get("/api/auth/me").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.loggedIn").value(false));

        // 2. Signup
        mockMvc.perform(post("/api/auth/signup")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"john_doe\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.username").value("john_doe"))
                .andExpect(jsonPath("$.user.membershipCode").isString());

        // 3. Authenticated check
        mockMvc.perform(get("/api/auth/me").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.loggedIn").value(true))
                .andExpect(jsonPath("$.user.username").value("john_doe"))
                .andExpect(jsonPath("$.user.membershipCode").isString());

        // 4. Update Webhook URL
        mockMvc.perform(put("/api/my/webhook")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"webhookUrl\":\"https://discord.com/api/webhooks/123/abc\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.discordWebhookUrl").value("https://discord.com/api/webhooks/123/abc"));

        // 4-1. Delete Webhook URL
        mockMvc.perform(delete("/api/my/webhook")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.discordWebhookUrl").value(""));

        // Re-set for later steps if needed
        mockMvc.perform(put("/api/my/webhook")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"webhookUrl\":\"https://discord.com/api/webhooks/123/abc\"}"))
                .andExpect(status().isOk());

        // 5. Create Form (authorized)
        String nowPlus1h = Instant.now().plusSeconds(3600).toString();
        String nowPlus2h = Instant.now().plusSeconds(7200).toString();
        mockMvc.perform(post("/api/forms")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"선착순 이벤트\",\"content\":\"상세 설명\",\"startsAt\":\"" + nowPlus1h + "\",\"expiresAt\":\"" + nowPlus2h + "\",\"hasBubble\":true,\"hasLightstick\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("선착순 이벤트"))
                .andExpect(jsonPath("$.hasBubble").value(true))
                .andExpect(jsonPath("$.hasLightstick").value(true));

        // 6. My forms
        mockMvc.perform(get("/api/my/forms").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.forms[0].title").value("선착순 이벤트"));

        // 7. Logout
        mockMvc.perform(post("/api/auth/logout")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic"))
                .andExpect(status().isOk());

        // 7. Login with valid password
        mockMvc.perform(post("/api/auth/login")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"john_doe\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.username").value("john_doe"));

        // 8. Login with wrong password
        mockMvc.perform(post("/api/auth/login")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"john_doe\",\"password\":\"wrongpw\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("아이디 또는 비밀번호가 일치하지 않습니다."));
    }

    @Test
    void rateLimiterBlocksExcessiveRequests() throws Exception {
        ReceiptStore store = new ReceiptStore(dir.resolve("ratelimit_journal"), Clock.systemUTC());
        BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
        DiscordWebhookService discordService = new DiscordWebhookService(store);
        WebApi api = new WebApi(store, encoder, discordService);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(api).addFilters(new RateLimitFilter("")).build();

        String clientIp = "192.168.1.100";
        boolean rateLimited = false;
        for (int i = 0; i < 30; i++) {
            var result = mockMvc.perform(get("/api/forms").with(req -> {
                req.setRemoteAddr(clientIp);
                return req;
            })).andReturn();
            if (result.getResponse().getStatus() == 429) {
                rateLimited = true;
                assertTrue(result.getResponse().getContentAsString().contains("요청이 너무 많습니다"));
                break;
            }
        }
        assertTrue(rateLimited, "Rate limiter should have triggered 429 within 30 rapid requests");
    }

    @Test
    void delayedSubmissionIsAdmittedAtArrivalPlusDelayWithoutBlocking() throws Exception {
        ReceiptStoreTests.TestClock clock = new ReceiptStoreTests.TestClock();
        ReceiptStore store = new ReceiptStore(dir.resolve("delay_api_journal"), clock);
        WebApi api = new WebApi(store, new BCryptPasswordEncoder(), new DiscordWebhookService(store));
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(api).build();
        MockHttpSession session = new MockHttpSession();
        mockMvc.perform(post("/api/auth/signup")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"delay_user\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk());
        String userId = store.findUserByUsername("delay_user").orElseThrow().id();
        Instant start = clock.value.plusSeconds(60);
        var delayed = store.create(userId, "delay", "c", start, start.plusSeconds(60), false, true);
        var noDelay = store.create(userId, "no delay", "c", start, start.plusSeconds(60), false, false);
        for (var f : List.of(delayed, noDelay)) {
            mockMvc.perform(post("/api/forms/" + f.id() + "/ticket").session(session).header("X-Formlimpic", "formlimpic"))
                    .andExpect(status().isOk());
        }
        String body = "{\"name\":\"홍길동\",\"birthDate\":\"000101\",\"phone\":\"01012345678\",\"bubble\":\"\",\"lightstick\":\"있음\"}";

        // Clicked 50ms before start: simulated delay 130~170ms lands it after start (선입력 성공)
        Instant arrival = start.minusMillis(50);
        clock.value = arrival;
        MvcResult pending = mockMvc.perform(post("/api/forms/" + delayed.id() + "/submissions")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(request().asyncStarted())
                .andReturn();
        mockMvc.perform(asyncDispatch(pending))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.early").value(false))
                .andExpect(jsonPath("$.lightstick").value("있음"));
        assertEquals("있음", store.mine(delayed.id(), userId).lightstick());
        long admittedAfterArrival = Duration.between(arrival, store.mine(delayed.id(), userId).receivedAt()).toMillis();
        assertTrue(admittedAfterArrival >= 130 && admittedAfterArrival <= 170, "admitted " + admittedAfterArrival + "ms after arrival");

        // No-delay form answers synchronously and is admitted at arrival
        mockMvc.perform(post("/api/forms/" + noDelay.id() + "/submissions")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(request().asyncNotStarted())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.early").value(true));
        assertEquals(arrival, store.mine(noDelay.id(), userId).receivedAt());
    }

    @Test
    void rankingIsPagedAndIncludesCallersOwnRow() throws Exception {
        ReceiptStoreTests.TestClock clock = new ReceiptStoreTests.TestClock();
        ReceiptStore store = new ReceiptStore(dir.resolve("ranking_journal"), clock);
        WebApi api = new WebApi(store, new BCryptPasswordEncoder(), new DiscordWebhookService(store));
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(api).build();
        MockHttpSession session = new MockHttpSession();
        mockMvc.perform(post("/api/auth/signup")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"rank_me\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk());
        String me = store.findUserByUsername("rank_me").orElseThrow().id();
        var f = store.create(me, "rank", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120), false, false);
        clock.value = f.startsAt();
        for (int i = 0; i < 150; i++) {
            String owner = store.registerUser("u" + i, "hash").id();
            store.ticket(f.id(), owner);
            store.submit(f.id(), owner, "참가자" + i, "", "010", "", f.startsAt().plusMillis(i));
        }
        store.ticket(f.id(), me);
        store.submit(f.id(), me, "나", "", "010", "", f.startsAt().plusMillis(500)); // last: rank 151

        clock.value = f.expiresAt();
        mockMvc.perform(get("/api/forms/" + f.id() + "/ranking"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("결과를 집계하고 있습니다. 잠시 후 다시 확인하세요."));
        mockMvc.perform(get("/api/forms/" + f.id()))
                .andExpect(jsonPath("$.resultsAt").value(ReceiptStore.resultsAt(f).toString()));

        clock.value = ReceiptStore.resultsAt(f);
        mockMvc.perform(get("/api/forms/" + f.id() + "/ranking").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(151))
                .andExpect(jsonPath("$.rows.length()").value(100))
                .andExpect(jsonPath("$.rows[0].rank").value(1))
                .andExpect(jsonPath("$.mine.rank").value(151));
        mockMvc.perform(get("/api/forms/" + f.id() + "/ranking?offset=100&limit=100"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.offset").value(100))
                .andExpect(jsonPath("$.rows.length()").value(51))
                .andExpect(jsonPath("$.rows[50].rank").value(151))
                .andExpect(jsonPath("$.mine").isEmpty());
    }

    @Test
    void simulatedDelayFollowsPhaseTable() {
        long[][] phases = {{-1000, 70, 85}, {-300, 80, 100}, {-100, 100, 130}, {-1, 130, 170}, {0, 190, 260}, {99, 190, 260},
                {100, 280, 420}, {2000, 190, 260}, {4000, 120, 170}, {6000, 80, 100}};
        for (long[] p : phases) {
            for (int i = 0; i < 500; i++) {
                int d = WebApi.simulatedDelayMs(p[0]);
                assertTrue(d >= p[1] && d <= p[2], p[0] + "ms from start -> " + d + "ms");
            }
        }
    }

    @Test
    void anonymousReadsDoNotCreateSessions() throws Exception {
        ReceiptStore store = new ReceiptStore(dir.resolve("session_journal"), Clock.systemUTC());
        WebApi api = new WebApi(store, new BCryptPasswordEncoder(), new DiscordWebhookService(store));
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(api).build();

        var me = mockMvc.perform(get("/api/auth/me"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.loggedIn").value(false))
                .andReturn();
        assertNull(me.getRequest().getSession(false));

        var mine = mockMvc.perform(get("/api/my/forms"))
                .andExpect(status().isBadRequest())
                .andReturn();
        assertNull(mine.getRequest().getSession(false));
    }

    @Test
    void webhookTestRejectsNonDiscordUrls() throws Exception {
        ReceiptStore store = new ReceiptStore(dir.resolve("ssrf_journal"), Clock.systemUTC());
        WebApi api = new WebApi(store, new BCryptPasswordEncoder(), new DiscordWebhookService(store));
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(api).build();
        MockHttpSession session = new MockHttpSession();
        mockMvc.perform(post("/api/auth/signup")
                        .session(session)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"ssrf_user\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk());

        for (String url : new String[]{"http://169.254.169.254/computeMetadata/v1/", "http://127.0.0.1:5432/", "https://discord.com.evil.example/api/webhooks/1/x"}) {
            mockMvc.perform(post("/api/my/webhook/test")
                            .session(session)
                            .header("X-Formlimpic", "formlimpic")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"webhookUrl\":\"" + url + "\"}"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("올바른 디스코드 웹훅 URL을 입력해주세요."));
        }
    }

    @Test
    void adminFeaturesRoleToggleAndDelete() throws Exception {
        ReceiptStore store = new ReceiptStore(dir.resolve("admin_journal"), Clock.systemUTC());
        BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
        DiscordWebhookService discordService = new DiscordWebhookService(store);
        WebApi api = new WebApi(store, encoder, discordService);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(api).build();

        MockHttpSession normalSession = new MockHttpSession();
        MockHttpSession adminSession = new MockHttpSession();

        // 1. Normal user signup -> role is USER
        mockMvc.perform(post("/api/auth/signup")
                        .session(normalSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"regular_user\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.username").value("regular_user"))
                .andExpect(jsonPath("$.user.role").value("USER"));

        // 2. Signup with reserved username 'admin' -> 400 Bad Request
        mockMvc.perform(post("/api/auth/signup")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("해당 아이디는 시스템 예약어로 사용할 수 없습니다."));

        // 2-1. Admin account initialized via AdminInitializer with Google-style random password
        AdminInitializer initializer = new AdminInitializer(store, encoder);
        String randomPassword = initializer.generateGoogleStylePassword();
        assertTrue(randomPassword.matches("^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$"));
        store.registerUser("admin", encoder.encode(randomPassword));

        // 2-2. Admin login with generated password
        mockMvc.perform(post("/api/auth/login")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"" + randomPassword + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.username").value("admin"))
                .andExpect(jsonPath("$.user.role").value("ADMIN"));

        // 3. Normal user creates form when toggle is OFF (adminCreated should be false)
        String start = Instant.now().plusSeconds(3600).toString();
        String end = Instant.now().plusSeconds(7200).toString();
        mockMvc.perform(post("/api/forms")
                        .session(normalSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"유저 폼\",\"content\":\"설명\",\"startsAt\":\"" + start + "\",\"expiresAt\":\"" + end + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("유저 폼"))
                .andExpect(jsonPath("$.adminCreated").value(false));

        String formId = store.forms().get(0).id();

        // 4. Normal user tries to toggle setting -> 400 Bad Request
        mockMvc.perform(put("/api/admin/settings/form-creation")
                        .session(normalSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"adminOnly\":true}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("관리자 권한이 필요합니다."));

        // 5. Admin toggles setting to ON
        mockMvc.perform(put("/api/admin/settings/form-creation")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"adminOnly\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.adminOnlyFormCreation").value(true));

        // 6. Check /api/forms returns adminOnlyFormCreation: true
        mockMvc.perform(get("/api/forms"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.adminOnlyFormCreation").value(true));

        // 7. Normal user tries to create form when toggle is ON -> 400 Bad Request
        mockMvc.perform(post("/api/forms")
                        .session(normalSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"차단될 폼\",\"content\":\"설명\",\"startsAt\":\"" + start + "\",\"expiresAt\":\"" + end + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("현재 관리자만 폼림픽을 개설할 수 있습니다."));

        // 8. Admin creates form when toggle is ON (adminCreated should be true)
        mockMvc.perform(post("/api/forms")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"관리자 폼\",\"content\":\"설명\",\"startsAt\":\"" + start + "\",\"expiresAt\":\"" + end + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("관리자 폼"))
                .andExpect(jsonPath("$.adminCreated").value(true));

        // 9. Normal user tries to delete form -> 400 Bad Request
        mockMvc.perform(delete("/api/forms/" + formId)
                        .session(normalSession)
                        .header("X-Formlimpic", "formlimpic"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("관리자 권한이 필요합니다."));

        // 10. Admin deletes form -> 200 OK
        mockMvc.perform(delete("/api/forms/" + formId)
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.deletedFormId").value(formId));

        // 11. Verify form is deleted
        assertEquals(1, store.forms().size());
        assertEquals("관리자 폼", store.forms().get(0).title());
        String adminFormId = store.forms().get(0).id();

        // 12. Security Audit 1: Normal user tries to delete admin's form -> 400 Bad Request
        mockMvc.perform(delete("/api/forms/" + adminFormId)
                        .session(normalSession)
                        .header("X-Formlimpic", "formlimpic"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("관리자 권한이 필요합니다."));

        // 13. Security Audit 2: Normal user attempts to spoof adminCreated badge via raw JSON payload
        // First admin turns creation toggle OFF to allow normal user creation
        mockMvc.perform(put("/api/admin/settings/form-creation")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"adminOnly\":false}"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/forms")
                        .session(normalSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"사칭 시도 폼\",\"content\":\"설명\",\"startsAt\":\"" + start + "\",\"expiresAt\":\"" + end + "\",\"adminCreated\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("사칭 시도 폼"))
                .andExpect(jsonPath("$.adminCreated").value(false)); // Forced false by server!
    }

    @Test
    void formListsCarryNoBodyTextOrOwnerButDetailStillDoes() throws Exception {
        ReceiptStore store = new ReceiptStore(dir.resolve("list_journal"), Clock.systemUTC());
        var owner = store.registerUser("lister", "hash");
        var form = store.create(owner.id(), "목록 폼", "아주 긴 본문", Instant.now().plusSeconds(60), Instant.now().plusSeconds(120), false, true);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new WebApi(store, new BCryptPasswordEncoder(), new DiscordWebhookService(store))).build();
        MockHttpSession session = new MockHttpSession();
        session.setAttribute("auth_user", new WebApi.UserProfile(owner.id(), owner.username(), owner.membershipCode(), "", "USER"));

        mockMvc.perform(get("/api/forms"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.forms[0].id").value(form.id()))
                .andExpect(jsonPath("$.forms[0].title").value("목록 폼"))
                .andExpect(jsonPath("$.forms[0].hasDelay").value(true))
                .andExpect(jsonPath("$.forms[0].content").doesNotExist())
                .andExpect(jsonPath("$.forms[0].owner").doesNotExist());
        mockMvc.perform(get("/api/my/forms").session(session))
                .andExpect(jsonPath("$.forms[0].title").value("목록 폼"))
                .andExpect(jsonPath("$.forms[0].content").doesNotExist());
        mockMvc.perform(get("/api/forms/" + form.id()))
                .andExpect(jsonPath("$.form.content").value("아주 긴 본문"))
                .andExpect(header().doesNotExist("Set-Cookie")); // visitors are no longer tagged with a guest cookie
        store.close();
    }

    @Test
    void loginBurstBeyondTheHashingQueueIsTurnedAwayInsteadOfHoldingThreads() throws Exception {
        ReceiptStore store = new ReceiptStore(dir.resolve("burst_journal"), Clock.systemUTC());
        store.registerUser("burst", "hash");
        java.util.concurrent.CountDownLatch release = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.atomic.AtomicInteger hashing = new java.util.concurrent.atomic.AtomicInteger();
        org.springframework.security.crypto.password.PasswordEncoder slow = new org.springframework.security.crypto.password.PasswordEncoder() {
            public String encode(CharSequence raw) { return "hash"; }
            public boolean matches(CharSequence raw, String encoded) {
                hashing.incrementAndGet();
                try { release.await(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                return true;
            }
        };
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new WebApi(store, slow, new DiscordWebhookService(store))).build();
        var login = post("/api/auth/login").header("X-Formlimpic", "formlimpic")
                .contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"burst\",\"password\":\"secret123\"}");

        int admitted = WebApi.PASSWORD_WORKERS + WebApi.PASSWORD_MAX_WAITING;
        var pool = java.util.concurrent.Executors.newFixedThreadPool(admitted);
        List<java.util.concurrent.Future<Integer>> waiting = new java.util.ArrayList<>();
        for (int i = 0; i < admitted; i++) waiting.add(pool.submit(() -> mockMvc.perform(login).andReturn().getResponse().getStatus()));
        long deadline = System.currentTimeMillis() + 5000;
        while (hashing.get() < WebApi.PASSWORD_WORKERS && System.currentTimeMillis() < deadline) Thread.sleep(10);
        Thread.sleep(200); // let the rest reach the queue
        assertEquals(WebApi.PASSWORD_WORKERS, hashing.get(), "only the permitted number hash at once");

        mockMvc.perform(login).andExpect(status().isServiceUnavailable());

        release.countDown();
        for (var f : waiting) assertEquals(200, f.get(10, java.util.concurrent.TimeUnit.SECONDS));
        pool.shutdown();
        store.close();
    }

    @Test
    void adminUsersEndpointListsUsersAndWebhookStatusOnlyForAdmin() throws Exception {
        ReceiptStore store = new ReceiptStore(dir.resolve("admin_users_journal"), Clock.systemUTC());
        var admin = store.registerUser("admin", "secretHash");
        var normal = store.registerUser("fan1", "secretHash");
        var kakao = store.registerOrFindOauthUser("kakao_998877", "secretHash");
        store.updateWebhook(normal.id(), "https://discord.com/api/webhooks/12345/secret-token");

        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new WebApi(store, new BCryptPasswordEncoder(), new DiscordWebhookService(store))).build();
        MockHttpSession adminSession = new MockHttpSession();
        adminSession.setAttribute("auth_user", new WebApi.UserProfile(admin.id(), admin.username(), admin.membershipCode(), "", "ADMIN"));
        MockHttpSession userSession = new MockHttpSession();
        userSession.setAttribute("auth_user", new WebApi.UserProfile(normal.id(), normal.username(), normal.membershipCode(), "", "USER"));

        // Non-admin is rejected
        mockMvc.perform(get("/api/admin/users").session(userSession))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("관리자 권한이 필요합니다."));

        // Admin receives summary and user list without exposing passwordHash or raw webhook URL
        mockMvc.perform(get("/api/admin/users").session(adminSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalUsers").value(3))
                .andExpect(jsonPath("$.webhookRegisteredCount").value(1))
                .andExpect(jsonPath("$.kakaoUsersCount").value(1))
                .andExpect(jsonPath("$.users[?(@.username=='fan1')].hasDiscordWebhook").value(org.hamcrest.Matchers.contains(true)))
                .andExpect(jsonPath("$.users[?(@.username=='kakao_998877')].isKakao").value(org.hamcrest.Matchers.contains(true)))
                .andExpect(jsonPath("$.users[0].passwordHash").doesNotExist())
                .andExpect(jsonPath("$.users[0].discordWebhookUrl").doesNotExist());

        store.close();
    }

    @Test
    void adminRolePromotionSoftDeleteRestoreAndBulkCleanup() throws Exception {
        ReceiptStoreTests.TestClock clock = new ReceiptStoreTests.TestClock();
        ReceiptStore store = new ReceiptStore(dir.resolve("admin_cleanup_journal"), clock);
        BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
        var admin = store.registerUser("admin", encoder.encode("adminpw"));
        var normal = store.registerUser("member1", encoder.encode("memberpw"));
        var activeBot = store.registerUser("u_active_1", "hash");
        var idleBot1 = store.registerUser("u_idle_1", "hash");
        var idleBot2 = store.registerUser("u_idle_2", "hash");
        var u3 = store.registerUser("fan3", "hash");
        var u4 = store.registerUser("fan4", "hash");

        var smallClosed = store.create(admin.id(), "소규모 마감 폼", "c", clock.value.plusSeconds(10), clock.value.plusSeconds(20), false, false);
        var bigClosed = store.create(admin.id(), "대규모 마감 폼", "c", clock.value.plusSeconds(10), clock.value.plusSeconds(20), false, false);
        var stillOpen = store.create(admin.id(), "진행 중인 폼", "c", clock.value.plusSeconds(10), clock.value.plusSeconds(300), false, false);

        clock.value = clock.value.plusSeconds(12);
        // smallClosed has 2 submissions (<= 3)
        store.ticket(smallClosed.id(), normal.id());
        store.submit(smallClosed.id(), normal.id(), "M1", "010");
        store.ticket(smallClosed.id(), u3.id());
        store.submit(smallClosed.id(), u3.id(), "F3", "010");

        // bigClosed has 4 submissions (> 3), including activeBot
        for (var u : List.of(normal, activeBot, u3, u4)) {
            store.ticket(bigClosed.id(), u.id());
            store.submit(bigClosed.id(), u.id(), u.username(), "010");
        }

        // Advance past smallClosed & bigClosed resultsAt, while stillOpen remains open (0 submissions)
        clock.value = clock.value.plusSeconds(20);

        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new WebApi(store, encoder, new DiscordWebhookService(store))).build();
        MockHttpSession adminSession = new MockHttpSession();
        adminSession.setAttribute("auth_user", new WebApi.UserProfile(admin.id(), admin.username(), admin.membershipCode(), "", "ADMIN"));
        MockHttpSession memberSession = new MockHttpSession();
        memberSession.setAttribute("auth_user", new WebApi.UserProfile(normal.id(), normal.username(), normal.membershipCode(), "", "USER"));

        // 1. Promote member1 to ADMIN -> memberSession immediately gains admin access
        mockMvc.perform(put("/api/admin/users/" + normal.id() + "/role")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"role\":\"ADMIN\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.role").value("ADMIN"));

        mockMvc.perform(get("/api/admin/settings").session(memberSession))
                .andExpect(status().isOk());

        // Demote member1 back to USER -> immediately loses admin access
        mockMvc.perform(put("/api/admin/users/" + normal.id() + "/role")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"role\":\"USER\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/admin/settings").session(memberSession))
                .andExpect(status().isBadRequest());

        // Cannot demote or delete root admin
        mockMvc.perform(delete("/api/admin/users/" + admin.id())
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic"))
                .andExpect(status().isBadRequest());

        // 2. Soft-delete member1 -> login blocked, then restore -> login works again
        mockMvc.perform(delete("/api/admin/users/" + normal.id())
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/auth/login")
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"member1\",\"password\":\"memberpw\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("삭제 대기 중인 계정입니다. 관리자에게 복구를 문의하세요."));

        mockMvc.perform(post("/api/admin/users/" + normal.id() + "/restore")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/auth/login")
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"member1\",\"password\":\"memberpw\"}"))
                .andExpect(status().isOk());

        // 3. Bulk cleanup: small closed forms (<= 3 participants) -> deletes smallClosed only, keeps bigClosed & stillOpen
        mockMvc.perform(post("/api/admin/cleanup/small-forms")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"maxParticipants\":3}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deletedCount").value(1));

        assertEquals(2, store.forms().size());
        assertEquals(1, store.deletedForms().size());

        // Restore deleted form from admin trash -> back to 3 active forms with intact submissions!
        mockMvc.perform(post("/api/admin/forms/" + smallClosed.id() + "/restore")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic"))
                .andExpect(status().isOk());
        assertEquals(3, store.forms().size());
        assertEquals(2, store.results(smallClosed.id()).size());

        // 4. Bulk cleanup: idle u_* loadtest users -> deletes idleBot1 & idleBot2, keeps activeBot
        mockMvc.perform(post("/api/admin/cleanup/loadtest-users")
                        .session(adminSession)
                        .header("X-Formlimpic", "formlimpic"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deletedCount").value(2));

        assertTrue(store.isUserDeleted(idleBot1.id()));
        assertTrue(store.isUserDeleted(idleBot2.id()));
        assertFalse(store.isUserDeleted(activeBot.id()));

        store.close();
    }
}
