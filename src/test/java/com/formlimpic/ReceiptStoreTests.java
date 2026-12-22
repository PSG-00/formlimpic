package com.formlimpic;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;

class ReceiptStoreTests {
    @TempDir Path dir;
    static class TestClock extends Clock {
        Instant value = Instant.parse("2026-09-18T07:55:00Z");
        public ZoneId getZone() { return ZoneOffset.UTC; }
        public Clock withZone(ZoneId z) { return this; }
        public Instant instant() { return value; }
    }
    @Test void boundaryRankingIdempotencyAndRestart() throws Exception {
        TestClock clock = new TestClock(); Path path = dir.resolve("journal"); String id; String receiptId;
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            var f = s.create("test", "content", Instant.parse("2026-09-18T08:00:00Z"), Instant.parse("2026-09-18T08:01:00Z")); id = f.id();
            s.ticket(id, "early"); s.ticket(id, "normal"); s.ticket(id, "late");
            clock.value = f.startsAt().minusNanos(1);
            var early = s.submit(id, "early", "fake", "TEST"); assertTrue(early.early());
            clock.value = f.startsAt();
            var normal = s.submit(id, "normal", "fake2", "TEST2"); receiptId = normal.id(); assertFalse(normal.early());
            assertEquals(normal, s.submit(id, "normal", "changed", "changed"));
            assertThrows(IllegalArgumentException.class, () -> s.results(id));
            clock.value = f.expiresAt();
            assertThrows(IllegalArgumentException.class, () -> s.submit(id, "late", "fake", "TEST"));
            clock.value = ReceiptStore.resultsAt(f);
            assertEquals(List.of(normal, early), s.results(id));
        }
        try (ReceiptStore restored = new ReceiptStore(path, clock)) {
            assertEquals(receiptId, restored.mine(id, "normal").id());
            assertEquals(2, restored.results(id).size());
            assertEquals(receiptId, restored.submit(id, "normal", "x", "y").id());
        }
    }
    @Test void ranksByAdmissionTimeNotArrivalOrder() throws Exception {
        TestClock clock = new TestClock(); Path path = dir.resolve("admission_journal"); String id; List<ReceiptStore.Receipt> expected;
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            var f = s.create("t", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120)); id = f.id();
            for (String o : List.of("a", "b", "c", "d", "e")) s.ticket(id, o);
            Instant start = f.startsAt();
            clock.value = start.plusMillis(10);
            // Journal (arrival) order a, b, c, d; admission time = arrival + simulated delay
            var a = s.submit(id, "a", "A", "", "010", "", start.plusMillis(300));
            var b = s.submit(id, "b", "B", "", "010", "", start.plusMillis(150));
            var c = s.submit(id, "c", "C", "", "010", "", start.minusMillis(5));
            var d = s.submit(id, "d", "D", "", "010", "", start.plusMillis(150));
            assertTrue(c.early()); assertFalse(b.early());
            assertThrows(IllegalArgumentException.class, () -> s.submit(id, "e", "E", "", "010", "", f.expiresAt()));
            clock.value = ReceiptStore.resultsAt(f);
            expected = List.of(b, d, a, c); // equal admission time: earlier sequence wins; early submissions go last
            assertEquals(expected, s.results(id));
        }
        try (ReceiptStore restored = new ReceiptStore(path, clock)) {
            assertEquals(expected, restored.results(id));
        }
    }
    @Test void resultsOpenAfterFinalizeDelayAndAreComputedOnce() throws Exception {
        TestClock clock = new TestClock();
        try (ReceiptStore s = new ReceiptStore(dir.resolve("finalize_journal"), clock)) {
            var f = s.create("t", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120)); String id = f.id();
            for (String o : List.of("ontime", "lagged", "tooLate")) s.ticket(id, o);
            clock.value = f.startsAt().plusSeconds(1);
            var ontime = s.submit(id, "ontime", "A", "", "010", "", clock.value);

            // Arrived 10ms before expiry but processed 1s after it (server under load): still admitted
            clock.value = f.expiresAt().plusSeconds(1);
            var lagged = s.submit(id, "lagged", "B", "", "010", "", f.expiresAt().minusMillis(10));
            assertThrows(IllegalArgumentException.class, () -> s.results(id), "still collecting");

            // Once results can be published nothing is admitted any more, whatever its arrival time
            clock.value = ReceiptStore.resultsAt(f);
            assertThrows(IllegalArgumentException.class, () -> s.submit(id, "tooLate", "C", "", "010", "", f.expiresAt().minusMillis(10)));
            ReceiptStore.Ranking ranking = s.ranking(id);
            assertEquals(List.of(ontime, lagged), ranking.receipts());
            assertEquals(2, ranking.rankByTicket().get(lagged.ticketId()));
            assertSame(ranking, s.ranking(id), "cached after the first computation");
            assertEquals(2, s.mySubmissions("lagged").get(0).rank());

            s.deleteForm(id);
            assertThrows(IllegalArgumentException.class, () -> s.ranking(id));
        }
    }
    @Test void writesAreDurableBeforeReturningAndDiskFailureIsNeverAcknowledged() throws Exception {
        TestClock clock = new TestClock(); Path p = dir.resolve("durable_journal");
        try (ReceiptStore s = new ReceiptStore(p, clock)) {
            long before = Files.size(p);
            s.create("kept", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120));
            assertTrue(Files.size(p) > before, "forced to disk before create() returned");

            s.simulateDiskFailureForTest();
            var e = assertThrows(IllegalStateException.class, () -> s.create("lost", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120)));
            assertEquals("접수 기록 장치에 문제가 있습니다. 잠시 후 다시 시도하세요.", e.getMessage());
            assertThrows(IllegalStateException.class, () -> s.registerUser("after_failure", "hash"), "store stops accepting writes");
        }
        try (ReceiptStore restored = new ReceiptStore(p, clock)) {
            assertEquals(List.of("kept"), restored.forms().stream().map(ReceiptStore.Form::title).toList());
        }
    }
    @Test void corruptFrameRepairIsOptInAndKeepsABackup() throws Exception {
        TestClock clock = new TestClock(); Path p = dir.resolve("repair").resolve("journal");
        try (ReceiptStore s = new ReceiptStore(p, clock)) {
            s.create("first", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120));
            s.create("second", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120));
        }
        byte[] bytes = Files.readAllBytes(p); bytes[bytes.length - 1] ^= 1; Files.write(p, bytes);
        assertThrows(java.io.IOException.class, () -> new ReceiptStore(p, clock));
        try (ReceiptStore repaired = new ReceiptStore(p, clock, true)) {
            assertEquals(List.of("first"), repaired.forms().stream().map(ReceiptStore.Form::title).toList());
        }
        try (var files = Files.list(p.getParent())) {
            assertTrue(files.anyMatch(f -> f.getFileName().toString().startsWith("journal.corrupt-")), "original kept as backup");
        }
        try (ReceiptStore reopened = new ReceiptStore(p, clock)) { assertEquals(1, reopened.forms().size()); }
    }
    @Test void durableEventsAreReReadFromTheJournal() throws Exception {
        TestClock clock = new TestClock(); Path p = dir.resolve("reread_journal");
        try (ReceiptStore s = new ReceiptStore(p, clock)) {
            s.registerUser("reader", "hash");
            s.create("one", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120));
            s.create("two", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120));
            assertEquals(3, s.durableSequence());
            var events = s.durableEventsAfter(1, 1000);
            assertEquals(List.of(2L, 3L), events.stream().map(ReceiptStore.Event::sequence).toList());
            assertEquals(List.of("one", "two"), events.stream().map(e -> e.values().getProperty("title")).toList());
            assertEquals(1, s.durableEventsAfter(0, 1).size(), "limit");
            assertTrue(s.durableEventsAfter(3, 1000).isEmpty());
        }
        try (ReceiptStore restored = new ReceiptStore(p, clock)) {
            restored.create("three", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120));
            assertEquals(List.of("two", "three"), restored.durableEventsAfter(2, 1000).stream().map(e -> e.values().getProperty("title")).toList());
        }
    }
    @Test void archivedFormSubmissionsLeaveMemoryAndStayOutOnReplay() throws Exception {
        TestClock clock = new TestClock(); Path p = dir.resolve("archive_journal"); String id;
        try (ReceiptStore s = new ReceiptStore(p, clock)) {
            var u = s.registerUser("archived_user", "hash");
            var f = s.create("old", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(120)); id = f.id();
            var live = s.create("live", "c", clock.value.plusSeconds(60), clock.value.plusSeconds(3600));
            clock.value = f.startsAt();
            s.ticket(id, u.id()); s.submit(id, u.id(), "A", "010");
            s.ticket(live.id(), u.id()); s.submit(live.id(), u.id(), "A", "010");
            clock.value = ReceiptStore.resultsAt(f);
            assertTrue(s.archiveCandidates(clock.value).isEmpty(), "not notified yet");
            s.markFormNotified(id);
            var candidates = s.archiveCandidates(clock.value);
            assertEquals(List.of(id), candidates.stream().map(ReceiptStore.ArchiveCandidate::formId).toList());
            assertEquals(1, candidates.get(0).receipts());

            s.archiveForm(id);
            assertTrue(s.isArchived(id));
            assertNull(s.mine(id, u.id()));
            assertThrows(IllegalStateException.class, () -> s.ranking(id));
            assertEquals(List.of("live"), s.mySubmissions(u.id()).stream().map(x -> x.form().title()).toList());
            assertNotNull(s.mine(live.id(), u.id()), "other forms untouched");
            assertThrows(IllegalStateException.class, () -> s.archiveForm(live.id()), "running forms cannot be archived");
        }
        try (ReceiptStore restored = new ReceiptStore(p, clock)) {
            assertTrue(restored.isArchived(id));
            assertNull(restored.mine(id, restored.findUserByUsername("archived_user").orElseThrow().id()), "not loaded again on replay");
            assertTrue(restored.archiveCandidates(clock.value.plusSeconds(86400)).isEmpty());
            assertEquals("old", restored.form(id).title(), "form itself is kept");
        }
    }
    @Test void concurrentCodesAndReceiptsAreUnique() throws Exception {
        TestClock clock = new TestClock();
        try (ReceiptStore s = new ReceiptStore(dir.resolve("journal"), clock)) {
            var f = s.create("test", "test", clock.value.plusSeconds(1), clock.value.plusSeconds(100));
            ExecutorService pool = Executors.newFixedThreadPool(12);
            try {
                List<Callable<ReceiptStore.Receipt>> tasks = new ArrayList<>();
                for (int i=0;i<80;i++) { String owner = "owner"+i; tasks.add(() -> { s.ticket(f.id(), owner); return s.submit(f.id(), owner, "fake", "TEST"); }); }
                var results = pool.invokeAll(tasks); Set<String> codes = new HashSet<>(); Set<Long> sequences = new HashSet<>();
                for (var result : results) { var r = result.get(); assertTrue(r.code().matches("[A-Z]{6}")); codes.add(r.code()); sequences.add(r.sequence()); }
                assertEquals(80, codes.size()); assertEquals(80, sequences.size());
            } finally { pool.shutdownNow(); }
        }
    }
    @Test void incompleteTailRecoveredButCorruptionFailsClosed() throws Exception {
        TestClock clock = new TestClock(); Path p = dir.resolve("journal");
        try (ReceiptStore s = new ReceiptStore(p, clock)) { s.create("test", "test", clock.value.plusSeconds(1), clock.value.plusSeconds(100)); }
        long size = Files.size(p); Files.write(p, new byte[]{1,2,3}, StandardOpenOption.APPEND);
        try (ReceiptStore s = new ReceiptStore(p, clock)) { assertEquals(1, s.forms().size()); assertEquals(size, Files.size(p)); }
        byte[] bytes = Files.readAllBytes(p); bytes[bytes.length-1] ^= 1; Files.write(p, bytes);
        assertThrows(java.io.IOException.class, () -> new ReceiptStore(p, clock));
    }
    @Test void openingBoundaryAndOneMembershipPerOwner() throws Exception {
        TestClock clock = new TestClock();
        try (ReceiptStore s = new ReceiptStore(dir.resolve("journal"), clock)) {
            var f = s.create("test", "test", clock.value.plusSeconds(601), clock.value.plusSeconds(900));
            assertThrows(IllegalArgumentException.class, () -> s.ticket(f.id(), "owner"));
            clock.value = clock.value.plusSeconds(1);
            assertEquals(s.ticket(f.id(), "owner"), s.ticket(f.id(), "owner"));
        }
    }
    @Test void userRegistrationAndLookupAndDuplication() throws Exception {
        TestClock clock = new TestClock(); Path path = dir.resolve("user_journal");
        String userId;
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            var user = s.registerUser("tester", "encoded_hash_123");
            userId = user.id();
            assertEquals("tester", user.username());
            assertEquals("encoded_hash_123", user.passwordHash());
            assertNotNull(user.membershipCode());
            assertTrue(user.membershipCode().matches("[A-Z]{6}"));
            assertTrue(s.findUserByUsername("tester").isPresent());
            assertTrue(s.findUserById(userId).isPresent());
            assertThrows(IllegalArgumentException.class, () -> s.registerUser("tester", "new_hash"));
        }
        try (ReceiptStore restored = new ReceiptStore(path, clock)) {
            var restoredUser = restored.findUserByUsername("tester");
            assertTrue(restoredUser.isPresent());
            assertEquals(userId, restoredUser.get().id());
            assertEquals("encoded_hash_123", restoredUser.get().passwordHash());
            assertTrue(restoredUser.get().membershipCode().matches("[A-Z]{6}"));
        }
    }
    @Test void myFormsAndMySubmissionsTracking() throws Exception {
        TestClock clock = new TestClock(); Path path = dir.resolve("mypage_journal");
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            var user = s.registerUser("alice", "hash_alice");
            var f = s.create(user.id(), "Alice's Contest", "desc", clock.value.plusSeconds(10), clock.value.plusSeconds(30));
            assertEquals(1, s.myForms(user.id()).size());
            assertEquals("Alice's Contest", s.myForms(user.id()).get(0).title());

            clock.value = clock.value.plusSeconds(10);
            s.ticket(f.id(), user.id());
            s.submit(f.id(), user.id(), "Alice", "010-0000-0000");

            var submissions = s.mySubmissions(user.id());
            assertEquals(1, submissions.size());
            assertEquals("Alice", submissions.get(0).receipt().name());
            assertEquals(user.membershipCode(), submissions.get(0).ticket().code());
            assertEquals(0, submissions.get(0).rank()); // Not expired yet

            clock.value = clock.value.plusSeconds(25); // Expired
            var expiredSubmissions = s.mySubmissions(user.id());
            assertEquals(1, expiredSubmissions.get(0).rank()); // 1st rank
        }
    }
    @Test void updateWebhookAndNotificationTracking() throws Exception {
        TestClock clock = new TestClock(); Path path = dir.resolve("webhook_journal");
        String userId;
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            var user = s.registerUser("bob", "hash");
            userId = user.id();
            assertEquals("", user.discordWebhookUrl());
            assertThrows(IllegalArgumentException.class, () -> s.updateWebhook(userId, "https://invalid-url.com"));

            var updated = s.updateWebhook(userId, "https://discord.com/api/webhooks/123/xyz");
            assertEquals("https://discord.com/api/webhooks/123/xyz", updated.discordWebhookUrl());

            var f = s.create(userId, "Bob's Form", "desc", clock.value.plusSeconds(5), clock.value.plusSeconds(10));
            assertTrue(s.unnotifiedExpiredForms().isEmpty());

            clock.value = clock.value.plusSeconds(15);
            assertEquals(1, s.unnotifiedExpiredForms().size());

            s.markFormNotified(f.id());
            assertTrue(s.unnotifiedExpiredForms().isEmpty());
        }
        try (ReceiptStore restored = new ReceiptStore(path, clock)) {
            var restoredUser = restored.findUserById(userId).orElseThrow();
            assertEquals("https://discord.com/api/webhooks/123/xyz", restoredUser.discordWebhookUrl());
            assertTrue(restored.unnotifiedExpiredForms().isEmpty());
        }
    }
    @Test void bubbleOptionAndBirthDateBubbleSubmissionRecovery() throws Exception {
        TestClock clock = new TestClock(); Path path = dir.resolve("bubble_journal");
        String formWithBubbleId; String formWithoutBubbleId; String userId;
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            var user = s.registerUser("carol", "hash");
            userId = user.id();
            var f1 = s.create(userId, "Bubble Form", "content", clock.value.plusSeconds(5), clock.value.plusSeconds(20), true);
            var f2 = s.create(userId, "Normal Form", "content", clock.value.plusSeconds(5), clock.value.plusSeconds(20), false);
            formWithBubbleId = f1.id();
            formWithoutBubbleId = f2.id();
            assertTrue(f1.hasBubble());
            assertFalse(f2.hasBubble());

            clock.value = clock.value.plusSeconds(10);
            s.ticket(formWithBubbleId, userId);
            var receipt = s.submit(formWithBubbleId, userId, "Carol", "020505", "010-9999-8888", "CarolBubble");
            assertEquals("Carol", receipt.name());
            assertEquals("020505", receipt.birthDate());
            assertEquals("010-9999-8888", receipt.phone());
            assertEquals("CarolBubble", receipt.bubble());
        }
        try (ReceiptStore restored = new ReceiptStore(path, clock)) {
            var restoredF1 = restored.form(formWithBubbleId);
            var restoredF2 = restored.form(formWithoutBubbleId);
            assertTrue(restoredF1.hasBubble());
            assertFalse(restoredF2.hasBubble());

            var restoredReceipt = restored.mine(formWithBubbleId, userId);
            assertNotNull(restoredReceipt);
            assertEquals("Carol", restoredReceipt.name());
            assertEquals("020505", restoredReceipt.birthDate());
            assertEquals("010-9999-8888", restoredReceipt.phone());
            assertEquals("CarolBubble", restoredReceipt.bubble());
        }
    }

    @Test void lightstickOptionAndSubmissionRecovery() throws Exception {
        TestClock clock = new TestClock(); Path path = dir.resolve("lightstick_journal");
        String formWithLightstickId; String formWithoutLightstickId; String userId;
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            var user = s.registerUser("lightstickUser", "hash");
            userId = user.id();
            var f1 = s.create(userId, "Lightstick Form", "content", clock.value.plusSeconds(5), clock.value.plusSeconds(20), false, true, true);
            var f2 = s.create(userId, "No Lightstick Form", "content", clock.value.plusSeconds(5), clock.value.plusSeconds(20), false, false, true);
            formWithLightstickId = f1.id();
            formWithoutLightstickId = f2.id();
            assertTrue(f1.hasLightstick());
            assertFalse(f2.hasLightstick());

            clock.value = clock.value.plusSeconds(10);
            s.ticket(formWithLightstickId, userId);
            var receipt = s.submit(formWithLightstickId, userId, "Eva", "030303", "010-1234-5678", "", "있음");
            assertEquals("Eva", receipt.name());
            assertEquals("030303", receipt.birthDate());
            assertEquals("010-1234-5678", receipt.phone());
            assertEquals("있음", receipt.lightstick());
        }
        try (ReceiptStore restored = new ReceiptStore(path, clock)) {
            var restoredF1 = restored.form(formWithLightstickId);
            var restoredF2 = restored.form(formWithoutLightstickId);
            assertTrue(restoredF1.hasLightstick());
            assertFalse(restoredF2.hasLightstick());

            var restoredReceipt = restored.mine(formWithLightstickId, userId);
            assertNotNull(restoredReceipt);
            assertEquals("Eva", restoredReceipt.name());
            assertEquals("030303", restoredReceipt.birthDate());
            assertEquals("010-1234-5678", restoredReceipt.phone());
            assertEquals("있음", restoredReceipt.lightstick());
        }
    }

    @Test
    void formDelayOption() throws Exception {
        TestClock clock = new TestClock();
        Path path = dir.resolve("delay_journal");
        String formWithDelayId;
        String formWithoutDelayId;
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            var user = s.registerUser("dave", "hash");
            var f1 = s.create(user.id(), "Delay Form", "content", clock.value.plusSeconds(5), clock.value.plusSeconds(20), false, true);
            var f2 = s.create(user.id(), "No Delay Form", "content", clock.value.plusSeconds(5), clock.value.plusSeconds(20), false, false);
            formWithDelayId = f1.id();
            formWithoutDelayId = f2.id();
            assertTrue(f1.hasDelay());
            assertFalse(f2.hasDelay());
        }
        try (ReceiptStore restored = new ReceiptStore(path, clock)) {
            var restoredF1 = restored.form(formWithDelayId);
            var restoredF2 = restored.form(formWithoutDelayId);
            assertTrue(restoredF1.hasDelay());
            assertFalse(restoredF2.hasDelay());
        }
    }

    @Test
    void softDeletedUsersAndFormsCanBeRestoredWithin30DaysAndPurgeAfter() throws Exception {
        TestClock clock = new TestClock();
        Path path = dir.resolve("soft_delete_journal");
        String formId;
        String userId;
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            var u = s.registerUser("alice", "hash");
            userId = u.id();
            var f = s.create(userId, "Recoverable Form", "content", clock.value.plusSeconds(10), clock.value.plusSeconds(20));
            formId = f.id();

            clock.value = f.startsAt();
            s.ticket(formId, userId);
            s.submit(formId, userId, "Alice", "010");

            clock.value = ReceiptStore.resultsAt(f).plusSeconds(1);
            assertEquals(1, s.results(formId).size());

            // Soft-delete form and user
            s.deleteForm(formId);
            s.softDeleteUser(userId);
            assertTrue(s.forms().isEmpty());
            assertTrue(s.mySubmissions(userId).isEmpty());
            assertEquals(1, s.deletedForms().size());
            assertTrue(s.allUsers().isEmpty());
            assertEquals(1, s.deletedUsers().size());
        }

        // Survives restart and can be restored within 30 days
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            assertEquals(1, s.deletedForms().size());
            assertEquals(1, s.deletedUsers().size());

            clock.value = clock.value.plus(Duration.ofDays(29));
            assertEquals(0, s.purgeExpiredTrash());

            s.restoreForm(formId);
            s.restoreUser(userId);
            assertEquals(1, s.forms().size());
            assertEquals(1, s.results(formId).size());
            assertEquals(1, s.allUsers().size());

            // Soft-delete again and advance past 30 days -> auto-purged
            s.deleteForm(formId);
            s.softDeleteUser(userId);
            clock.value = clock.value.plus(Duration.ofDays(30)).plusSeconds(1);
            assertEquals(2, s.purgeExpiredTrash());
            assertTrue(s.deletedForms().isEmpty());
            assertTrue(s.deletedUsers().isEmpty());
        }
    }

    @Test void bubbleDaysAndMemberOptionRecovery() throws Exception {
        TestClock clock = new TestClock();
        Path path = dir.resolve("bubble_opts_journal");
        String f1Id, f2Id;
        try (ReceiptStore s = new ReceiptStore(path, clock)) {
            var u = s.registerUser("bob", "hash");
            var f1 = s.create(u.id(), "무관 폼", "c", clock.value.plusSeconds(10), clock.value.plusSeconds(20), true, 50, "", false, true);
            var f2 = s.create(u.id(), "원이 폼", "c", clock.value.plusSeconds(10), clock.value.plusSeconds(20), true, 100, "원이", false, true);
            f1Id = f1.id();
            f2Id = f2.id();
            assertEquals(50, f1.bubbleDays());
            assertEquals("", f1.bubbleMember());
            assertEquals(100, f2.bubbleDays());
            assertEquals("원이", f2.bubbleMember());
        }
        try (ReceiptStore restored = new ReceiptStore(path, clock)) {
            var r1 = restored.form(f1Id);
            var r2 = restored.form(f2Id);
            assertEquals(50, r1.bubbleDays());
            assertEquals("", r1.bubbleMember());
            assertEquals(100, r2.bubbleDays());
            assertEquals("원이", r2.bubbleMember());
        }
    }
}
