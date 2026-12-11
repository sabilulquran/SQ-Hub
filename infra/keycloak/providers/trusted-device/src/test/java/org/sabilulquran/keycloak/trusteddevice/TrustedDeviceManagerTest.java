package org.sabilulquran.keycloak.trusteddevice;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class TrustedDeviceManagerTest {
    private static final byte[] KEY = "0123456789abcdef0123456789abcdef".getBytes();
    private static final Instant NOW = Instant.parse("2026-09-08T00:00:00Z");

    @Test
    void uncheckedOrInvalidOtpNeverIssuesTrust() {
        assertFalse(TrustedDeviceDecision.shouldIssue(false, true));
        assertFalse(TrustedDeviceDecision.shouldIssue(true, false));
        assertTrue(TrustedDeviceDecision.shouldIssue(true, true));
    }

    @Test
    void checkedValidOtpIssuesProofAndSameDeviceValidatesThenRotates() {
        TrustedDeviceManager manager = managerAt(NOW);
        TrustedDeviceManager.Issue issue = manager.issue("realm", "user", "credentials", List.of());
        TrustedDeviceManager.Validation accepted = manager.validateAndRotate(
                issue.cookie(), "realm", "user", "credentials", issue.records());

        assertTrue(accepted.trusted());
        assertNotEquals(issue.cookie(), accepted.rotatedCookie());

        TrustedDeviceManager later = managerAt(NOW.plusSeconds(TrustedDeviceManager.ROTATION_GRACE_SECONDS + 1L));
        TrustedDeviceManager.Validation replay = later.validateAndRotate(
                issue.cookie(), "realm", "user", "credentials", accepted.records());
        assertFalse(replay.trusted());
    }

    @Test
    void aSecondRequestWithinTheRotationGraceKeepsTheTrust() {
        TrustedDeviceManager manager = managerAt(NOW);
        TrustedDeviceManager.Issue issue = manager.issue("realm", "user", "credentials", List.of());
        TrustedDeviceManager.Validation first = manager.validateAndRotate(
                issue.cookie(), "realm", "user", "credentials", issue.records());
        assertTrue(first.trusted());

        // The same browser presents the copy it had before the rotation reached it. The jar already
        // holds the rotated proof, so nothing is issued again.
        TrustedDeviceManager.Validation concurrent = manager.validateAndRotate(
                issue.cookie(), "realm", "user", "credentials", first.records());
        assertTrue(concurrent.trusted());
        assertNull(concurrent.rotatedCookie());
        assertEquals(first.records().size(), concurrent.records().size());

        // Any further stale copy inside the window is accepted too, without growing the device list.
        TrustedDeviceManager.Validation repeated = manager.validateAndRotate(
                issue.cookie(), "realm", "user", "credentials", concurrent.records());
        assertTrue(repeated.trusted());
        assertEquals(first.records().size(), repeated.records().size());

        // The rotated proof still works afterwards, so the trust is not lost either way.
        assertTrue(manager.validateAndRotate(
                first.rotatedCookie(), "realm", "user", "credentials", repeated.records()).trusted());
    }

    @Test
    void graceDoesNotOutliveItsWindowAndNeverPushesOutATrustedDevice() {
        TrustedDeviceManager manager = managerAt(NOW);
        TrustedDeviceManager.Issue issue = manager.issue("realm", "user", "credentials", List.of());
        TrustedDeviceManager.Validation accepted = manager.validateAndRotate(
                issue.cookie(), "realm", "user", "credentials", issue.records());

        // One live record plus one record inside its grace window.
        assertEquals(2, accepted.records().size());

        List<String> crowded = new ArrayList<>(accepted.records());
        TrustedDeviceManager.Issue latest = null;
        StringBuilder trace = new StringBuilder("sizes start=" + crowded.size());
        for (int device = 0; device < TrustedDeviceManager.MAX_DEVICES; device++) {
            latest = manager.issue("realm", "user", "credentials", crowded);
            crowded = new ArrayList<>(latest.records());
            trace.append(" -> ").append(crowded.size());
        }

        List<String> finalRecords = List.copyOf(crowded);
        String report = trace + " | max=" + TrustedDeviceManager.MAX_DEVICES
                + " | distinct=" + Set.copyOf(finalRecords).size();
        // Ten devices, and the grace record is still there: it is not a device and is not
        // counted as one, so it is never the price of trusting a tenth device.
        assertEquals(TrustedDeviceManager.MAX_DEVICES, devicesIn(finalRecords), () -> report);
        assertEquals(TrustedDeviceManager.MAX_DEVICES + 1, finalRecords.size(), () -> report);
        assertTrue(manager.validateAndRotate(
                latest.cookie(), "realm", "user", "credentials", crowded).trusted());

        // The grace record goes on its own once its window closes; nothing had to evict it.
        TrustedDeviceManager afterGrace =
                managerAt(NOW.plusSeconds(TrustedDeviceManager.ROTATION_GRACE_SECONDS + 1L));
        List<String> pruned = afterGrace.issue("realm", "user", "credentials", crowded).records();
        assertEquals(TrustedDeviceManager.MAX_DEVICES, pruned.size(), () -> report);
    }

    @Test
    void aFullAccountDropsItsOldestRecordWhateverOrderKeycloakReturnsThemIn() {
        TrustedDeviceManager.Issue active = tenDevicesTrustedOnTenDifferentDays();
        List<String> records = active.records();
        assertEquals(TrustedDeviceManager.MAX_DEVICES, records.size());

        // Keycloak does not define the order of a multi-valued user attribute, and in production
        // the stored order was not the order the records were issued in. Put the device that is
        // about to sign in first, exactly where the cap used to look for its victim.
        String newest = records.stream().max(Comparator.comparingLong(TrustedDeviceManagerTest::expiryOf)).orElseThrow();
        List<String> asKeycloakReturnsThem = new ArrayList<>();
        asKeycloakReturnsThem.add(newest);
        records.stream().filter(record -> !record.equals(newest)).forEach(asKeycloakReturnsThem::add);

        TrustedDeviceManager manager = managerAt(
                NOW.plusSeconds(TrustedDeviceManager.MAX_DEVICES * 86_400L), TrustedDeviceManager.MAX_DEVICES * 7);
        TrustedDeviceManager.Issue eleventh = manager.issue("realm", "user", "credentials", asKeycloakReturnsThem);
        assertEquals(TrustedDeviceManager.MAX_DEVICES, eleventh.records().size());

        // The device at the front of the list keeps its trust ...
        assertTrue(manager.validateAndRotate(
                active.cookie(), "realm", "user", "credentials", eleventh.records()).trusted());

        // ... and the record that went is the oldest one.
        long oldest = records.stream().mapToLong(TrustedDeviceManagerTest::expiryOf).min().orElseThrow();
        assertTrue(eleventh.records().stream().noneMatch(record -> expiryOf(record) == oldest));
    }

    @Test
    void aFullAccountKeepsTheRotationGraceOfTheDeviceSigningIn() {
        TrustedDeviceManager.Issue active = tenDevicesTrustedOnTenDifferentDays();
        TrustedDeviceManager manager = managerAt(
                NOW.plusSeconds(TrustedDeviceManager.MAX_DEVICES * 86_400L), TrustedDeviceManager.MAX_DEVICES * 7);

        TrustedDeviceManager.Validation rotated = manager.validateAndRotate(
                active.cookie(), "realm", "user", "credentials", active.records());
        assertTrue(rotated.trusted());
        assertNotNull(rotated.rotatedCookie());

        // The copy the browser still had in flight when the rotation happened - a reload, a retried
        // step, two applications authenticating at once. A full account used to refuse it, because
        // the grace record was the first thing the cap dropped.
        TrustedDeviceManager.Validation inFlight = manager.validateAndRotate(
                active.cookie(), "realm", "user", "credentials", rotated.records());
        assertTrue(inFlight.trusted());
        assertNull(inFlight.rotatedCookie());

        // The rotated proof keeps working, and the account still holds ten devices, no more.
        assertTrue(manager.validateAndRotate(
                rotated.rotatedCookie(), "realm", "user", "credentials", inFlight.records()).trusted());
        assertEquals(TrustedDeviceManager.MAX_DEVICES, devicesIn(rotated.records()));
        assertEquals(TrustedDeviceManager.MAX_DEVICES, devicesIn(inFlight.records()));
    }

    @Test
    void aBurstOfRotationsInOneWindowStopsAtTheGraceCeiling() {
        TrustedDeviceManager.Issue active = tenDevicesTrustedOnTenDifferentDays();
        Instant moment = NOW.plusSeconds(TrustedDeviceManager.MAX_DEVICES * 86_400L);
        List<String> records = active.records();
        String cookie = active.cookie();

        // Every rotation inside one grace window leaves a grace record behind. Without a ceiling
        // of their own the stored attribute would grow with the burst.
        int rotations = TrustedDeviceManager.MAX_GRACE_RECORDS + 5;
        for (int round = 0; round < rotations; round++) {
            TrustedDeviceManager.Validation rotated = managerAt(moment.plusSeconds(round), 500 + round * 7)
                    .validateAndRotate(cookie, "realm", "user", "credentials", records);
            assertTrue(rotated.trusted());
            assertNotNull(rotated.rotatedCookie());
            cookie = rotated.rotatedCookie();
            records = rotated.records();
        }

        List<String> finalRecords = List.copyOf(records);
        assertEquals(TrustedDeviceManager.MAX_DEVICES, devicesIn(finalRecords));
        assertEquals(TrustedDeviceManager.MAX_DEVICES + TrustedDeviceManager.MAX_GRACE_RECORDS,
                finalRecords.size(), () -> "rotations=" + rotations + " size=" + finalRecords.size());
    }

    @Test
    void aProofRotatedInItsLastMinutesStillLeavesAGrace() {
        // The device that signs in was trusted first, so its expiry is the nearest of the ten and
        // the cap would reach for it. The other nine are trusted an hour apart after it and are
        // all still live when it reaches its last minute.
        TrustedDeviceManager.Issue active = managerAt(NOW, 0).issue("realm", "user", "credentials", List.of());
        List<String> records = new ArrayList<>(active.records());
        for (int device = 1; device < TrustedDeviceManager.MAX_DEVICES; device++) {
            records = new ArrayList<>(managerAt(NOW.plusSeconds(device * 3600L), device * 7)
                    .issue("realm", "user", "credentials", records).records());
        }
        // The device signing in is sixty seconds from the end of its thirty days: less than the
        // rotation grace. A window written past that expiry does not read as a grace record, so a
        // full account used to drop it as its nearest-expiry device and refuse the in-flight copy.
        Instant lastMinute = Instant.ofEpochSecond(active.expiresAt() - 60L);
        TrustedDeviceManager manager = managerAt(lastMinute, 900);

        TrustedDeviceManager.Validation rotated = manager.validateAndRotate(
                active.cookie(), "realm", "user", "credentials", records);
        assertTrue(rotated.trusted());
        assertEquals(TrustedDeviceManager.MAX_DEVICES, devicesIn(rotated.records()));

        TrustedDeviceManager.Validation inFlight = manager.validateAndRotate(
                active.cookie(), "realm", "user", "credentials", rotated.records());
        assertTrue(inFlight.trusted());
        assertNull(inFlight.rotatedCookie());
        assertEquals(TrustedDeviceManager.MAX_DEVICES, devicesIn(inFlight.records()));
    }

    @Test
    void recordsWrittenBeforeTheGraceWindowStillValidate() {
        TrustedDeviceManager manager = managerAt(NOW);
        TrustedDeviceManager.Issue issue = manager.issue("realm", "user", "credentials", List.of());
        List<String> legacy = issue.records().stream()
                .map(record -> {
                    String[] fields = record.split("\\|", -1);
                    return String.join("|", "v1", fields[1], fields[2], fields[3]);
                })
                .toList();

        assertTrue(manager.validateAndRotate(
                issue.cookie(), "realm", "user", "credentials", legacy).trusted());
    }

    @Test
    void anotherBrowserWithoutProofAndAnotherUserOrRealmRequireTotp() {
        TrustedDeviceManager manager = managerAt(NOW);
        TrustedDeviceManager.Issue issue = manager.issue("realm", "user", "credentials", List.of());

        assertFalse(manager.validateAndRotate(null, "realm", "user", "credentials", issue.records()).trusted());
        assertFalse(manager.validateAndRotate(issue.cookie(), "realm", "other", "credentials", issue.records()).trusted());
        assertFalse(manager.validateAndRotate(issue.cookie(), "other", "user", "credentials", issue.records()).trusted());
    }

    @Test
    void expiredTamperedAndCredentialResetProofsRequireTotp() {
        TrustedDeviceManager manager = managerAt(NOW);
        TrustedDeviceManager.Issue issue = manager.issue("realm", "user", "credentials-v1", List.of());
        char last = issue.cookie().charAt(issue.cookie().length() - 1);
        String tampered = issue.cookie().substring(0, issue.cookie().length() - 1) + (last == 'A' ? 'B' : 'A');

        assertFalse(manager.validateAndRotate(tampered, "realm", "user", "credentials-v1", issue.records()).trusted());
        assertFalse(manager.validateAndRotate(issue.cookie(), "realm", "user", "credentials-v2", issue.records()).trusted());

        TrustedDeviceManager later = managerAt(NOW.plusSeconds(TrustedDeviceManager.LIFETIME_SECONDS + 1L));
        assertFalse(later.validateAndRotate(issue.cookie(), "realm", "user", "credentials-v1", issue.records()).trusted());
    }

    @Test
    void signingKeyMustContainAtLeast256Bits() {
        assertThrows(IllegalArgumentException.class, () -> new TrustedDeviceManager(new byte[31]));
        String encoded = Base64.getEncoder().encodeToString(KEY);
        assertTrue(TrustedDeviceManager.decodeSigningKey(encoded).length >= 32);
    }

    /** Ten devices trusted on ten different days; the issue returned is the last, the one signing in. */
    private static TrustedDeviceManager.Issue tenDevicesTrustedOnTenDifferentDays() {
        List<String> records = new ArrayList<>();
        TrustedDeviceManager.Issue latest = null;
        for (int day = 0; day < TrustedDeviceManager.MAX_DEVICES; day++) {
            latest = managerAt(NOW.plusSeconds(day * 86_400L), day * 7)
                    .issue("realm", "user", "credentials", records);
            records = new ArrayList<>(latest.records());
        }
        return latest;
    }

    /** Records that are devices: a record inside its rotation grace stops being accepted long before it expires. */
    private static long devicesIn(List<String> records) {
        return records.stream().filter(record -> validUntilOf(record) >= expiryOf(record)).count();
    }

    private static long validUntilOf(String record) {
        String[] fields = record.split("\\|", -1);
        return Long.parseLong(fields[fields.length == 5 ? 4 : 1]);
    }

    /** When a record stops being a proof: issue time plus {@link TrustedDeviceManager#LIFETIME_SECONDS}. */
    private static long expiryOf(String record) {
        return Long.parseLong(record.split("\\|", -1)[1]);
    }

    private static TrustedDeviceManager managerAt(Instant instant) {
        return managerAt(instant, 0);
    }

    /**
     * {@code nonceSeed} keeps the nonces distinct across managers. Each manager starts its own
     * counter, so two managers built for two different moments would otherwise mint the same
     * nonce, and the second issue would replace the first record instead of adding one.
     */
    private static TrustedDeviceManager managerAt(Instant instant, int nonceSeed) {
        SecureRandom deterministic = new SecureRandom() {
            private int call = nonceSeed;

            @Override
            public void nextBytes(byte[] bytes) {
                // One distinct nonce per call: byte 0 carries the call counter, so a 32-byte nonce
                // no longer repeats every eight calls (the old per-byte counter wrapped at 256 and
                // could only produce eight distinct 32-byte values). Production uses a real
                // SecureRandom; the tests only need enough distinct nonces to fill the device list.
                call++;
                for (int index = 0; index < bytes.length; index++) {
                    bytes[index] = (byte) (call + index);
                }
            }
        };
        return new TrustedDeviceManager(KEY, Clock.fixed(instant, ZoneOffset.UTC), deterministic);
    }
}
