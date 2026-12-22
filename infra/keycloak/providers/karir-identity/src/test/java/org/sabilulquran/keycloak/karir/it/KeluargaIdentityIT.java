package org.sabilulquran.keycloak.karir.it;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.sabilulquran.keycloak.karir.it.Browser.fields;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.jsoup.nodes.Element;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;

/**
 * KEL-IMPL-001 §12, provider bullet, for realm {@code sq-keluarga}: sign-in by WhatsApp number or email (ADR-0010 as
 * amended 2026-11-06) with the nomor KK still accepted, one number on several accounts, duplicate KK registration,
 * several WhatsApp numbers on reset (fake relay with {@code X-Keluarga-*} signature), verified-number bookkeeping,
 * the SPMB title for client {@code spmb-keluarga}, and no KK in tokens or the server log. The sq-karir behaviour is
 * covered unchanged by {@link KarirIdentityIT}. Every KK, name and number here is synthetic.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class KeluargaIdentityIT {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final AtomicInteger IP_COUNTER = new AtomicInteger(RANDOM.nextInt(1 << 22));
    private static final String REALM = "sq-keluarga";

    private static final String MSG_INVALID = "Nomor WhatsApp, email, atau kata sandi salah";
    private static final String MSG_REGISTERED =
            "Nomor KK ini sudah terdaftar. Silakan masuk dengan nomor WhatsApp atau email akun itu.";
    private static final String MSG_NO_PASSWORD = "Akun Anda belum punya kata sandi. Gunakan Lupa kata sandi.";
    private static final String MSG_SHARED = "Nomor atau email ini dipakai lebih dari satu akun keluarga.";

    private KarirKeycloak keycloak;
    private final List<String> kks = new ArrayList<>();
    /** Numbers and emails typed into the forms; none may reach the server log. */
    private final List<String> contacts = new ArrayList<>();

    @BeforeAll
    void startKeycloak() throws Exception {
        keycloak = KarirKeycloak.start(KarirKeycloak.Target.KELUARGA);
    }

    @AfterAll
    void stopKeycloak() {
        if (keycloak != null) {
            keycloak.close();
        }
    }

    @Test
    @Order(1)
    void realmIsConfiguredAsSpecified() throws Exception {
        for (String output : keycloak.reconcileOutputs) {
            assertTrue(output.contains("KELUARGA_REALM_RECONCILE_IDEMPOTENT_PASS"), output);
            assertTrue(output.contains("KELUARGA_STAFF_BROKER_SKIPPED"), output);
        }
        assertFalse(keycloak.reconcileOutputs.get(1).contains("CREATED"), "second run must not create anything");
        JsonNode realm = keycloak.admin("GET", "/admin/realms/" + REALM, null).json();
        assertEquals("keluarga-browser", realm.path("browserFlow").asText());
        assertEquals("keluarga-registration", realm.path("registrationFlow").asText());
        assertEquals("keluarga-reset-credentials", realm.path("resetCredentialsFlow").asText());
        assertEquals("sq-keluarga", realm.path("loginTheme").asText());
        for (String clientId : List.of("keluarga-web", "spmb-keluarga")) {
            JsonNode client = keycloak.admin("GET", "/admin/realms/" + REALM + "/clients?clientId=" + clientId, null).json().get(0);
            assertEquals("S256", client.path("attributes").path("pkce.code.challenge.method").asText(), clientId);
            assertFalse(client.path("fullScopeAllowed").asBoolean(), clientId);
            assertEquals(0, client.path("protocolMappers").size(), clientId);
        }
    }

    @Test
    @Order(10)
    void registerWithKkVerifyWhatsAppThenSignIn() throws Exception {
        String kk = kk();
        String wa = waLocal();
        Browser browser = browser();
        String verifier = verifier();
        Browser.Page form = page(browser, authUrl(verifier, "registrations", "keluarga-web", keycloak.publicBaseUrl), "#kc-register-form");
        assertTrue(form.has("input[name=kk]"), "KK field");
        assertTrue(form.text().contains("Buat akun keluarga"), form.text());
        Browser.Page page = browser.follow(browser.submit(form, "#kc-register-form", fields(
                "kk", kk, "firstName", "Ibu Uji Sintetis", "waNumber", wa, "password", "Sandi-Uji-2026",
                "password-confirm", "Sandi-Uji-2026", "consent", "on", "cf-turnstile-response", FakeServices.TURNSTILE_PASS)),
                keycloak.baseUrl);
        assertTrue(page.has("#kc-otp-code-form"), page.text());
        FakeServices.Delivery delivery = keycloak.fakes.lastDeliveryTo(e164(wa)).orElseThrow();
        assertTrue(delivery.signatureValid(), "X-Keluarga signature");
        assertEquals("verify", delivery.purpose());

        Browser.Page done = browser.follow(browser.submit(page, "#kc-otp-code-form", fields("code", delivery.code())), keycloak.baseUrl);
        assertTokensCarryNoKk(keycloak.exchangeCode(callbackCode(done, keycloak.publicBaseUrl), verifier), kk);

        JsonNode user = userByKk(kk);
        assertTrue(user.path("username").asText().matches("f_[a-z2-7]{20}"), user.path("username").asText());
        assertEquals(List.of(e164(wa)), values(user, "wa_numbers"));
        assertEquals(List.of(e164(wa)), values(user, "wa_verified"));
        assertEquals(List.of("self"), values(user, "keluarga_source"));
        assertTrue(values(user, "nik_hmac").isEmpty(), "no Karir attribute in sq-keluarga");

        Browser second = browser();
        String verifier2 = verifier();
        Browser.Page login = page(second, authUrl(verifier2, "auth", "keluarga-web", keycloak.publicBaseUrl), "#kc-form-login");
        assertTrue(login.text().contains("Masuk ke Keluarga"), login.text());
        assertTrue(login.has("input[name=identifier]") && !login.has("input[name=kk]"), "WhatsApp/email field, no KK field");
        assertTrue(login.text().contains("Nomor WhatsApp atau email"), login.text());
        Browser.Page wrong = second.submit(login, "#kc-form-login", fields("identifier", wa, "password", "salah-sekali-2026"));
        assertTrue(wrong.text().contains(MSG_INVALID), wrong.text());
        String spaced = "+62 " + wa.substring(1, 4) + "-" + wa.substring(4, 8) + " " + wa.substring(8);
        Browser.Page signedIn = second.follow(second.submit(wrong, "#kc-form-login",
                fields("identifier", spaced, "password", "Sandi-Uji-2026")), keycloak.baseUrl);
        assertEquals(user.path("id").asText(), subject(keycloak.exchangeCode(callbackCode(signedIn, keycloak.publicBaseUrl), verifier2)));

        // The nomor KK is no longer offered but still accepted.
        Browser third = browser();
        String verifier3 = verifier();
        Browser.Page byKk = third.follow(third.submit(page(third, authUrl(verifier3, "auth", "keluarga-web", keycloak.publicBaseUrl),
                "#kc-form-login"), "#kc-form-login",
                fields("identifier", kk.substring(0, 4) + "-" + kk.substring(4), "password", "Sandi-Uji-2026")), keycloak.baseUrl);
        assertEquals(user.path("id").asText(), subject(keycloak.exchangeCode(callbackCode(byKk, keycloak.publicBaseUrl), verifier3)));
    }

    @Test
    @Order(15)
    void signInWithEmailIgnoresCase() throws Exception {
        String kk = kk();
        String id = createFamily(kk, List.of(e164(waLocal())), true, "Sandi-Email-2026", "Ortu.Uji@Contoh.test");
        contacts.add("ortu.uji@contoh.test");
        Browser browser = browser();
        String verifier = verifier();
        Browser.Page login = page(browser, authUrl(verifier, "auth", "keluarga-web", keycloak.publicBaseUrl), "#kc-form-login");
        Browser.Page signedIn = browser.follow(browser.submit(login, "#kc-form-login",
                fields("identifier", " ortu.uji@contoh.TEST ", "password", "Sandi-Email-2026")), keycloak.baseUrl);
        assertEquals(id, subject(keycloak.exchangeCode(callbackCode(signedIn, keycloak.publicBaseUrl), verifier)));
    }

    @Test
    @Order(16)
    void oneNumberOnTwoFamiliesIsChosenByKataSandi() throws Exception {
        String shared = waLocal();
        String first = createFamily(kk(), List.of(e164(shared)), true, "Sandi-Pertama-2026", null);
        String second = createFamily(kk(), List.of(e164(waLocal()), e164(shared)), true, "Sandi-Kedua-2026", null);
        assertEquals(first, signInSubject(shared, "Sandi-Pertama-2026"));
        assertEquals(second, signInSubject(shared, "Sandi-Kedua-2026"));

        Browser browser = browser();
        Browser.Page login = page(browser, authUrl(verifier(), "auth", "keluarga-web", keycloak.publicBaseUrl), "#kc-form-login");
        Browser.Page wrong = browser.submit(login, "#kc-form-login", fields("identifier", shared, "password", "salah-sekali-2026"));
        assertTrue(wrong.text().contains(MSG_INVALID), wrong.text());

        // The same kata sandi on both: only the KK can choose, and it still can.
        String samePassword = waLocal();
        String kkA = kk();
        String a = createFamily(kkA, List.of(e164(samePassword)), true, "Sandi-Sama-2026", null);
        createFamily(kk(), List.of(e164(samePassword)), true, "Sandi-Sama-2026", null);
        Browser twice = browser();
        Browser.Page ambiguous = twice.submit(page(twice, authUrl(verifier(), "auth", "keluarga-web", keycloak.publicBaseUrl),
                "#kc-form-login"), "#kc-form-login", fields("identifier", samePassword, "password", "Sandi-Sama-2026"));
        assertTrue(ambiguous.text().contains(MSG_SHARED), ambiguous.text());
        assertEquals(a, signInSubject(kkA, "Sandi-Sama-2026"));

        // "Lupa kata sandi" with a shared number asks for the KK instead of sending a code.
        Browser reset = browser();
        Browser.Page form = resetForm(reset, verifier());
        Browser.Page asked = reset.submit(form, "#kc-reset-password-form",
                fields("identifier", shared, "cf-turnstile-response", FakeServices.TURNSTILE_PASS));
        assertTrue(asked.text().contains(MSG_SHARED), asked.text());
        assertTrue(keycloak.fakes.deliveriesTo(e164(shared)).isEmpty(), "no code to a shared number");
    }

    @Test
    @Order(18)
    void resetByNumberSendsOnlyToThatNumberAndShowsNoOtherContact() throws Exception {
        String father = waLocal();
        String mother = waLocal();
        createFamily(kk(), List.of(e164(father), e164(mother)), true, "Sandi-Lama-2026", "ibu.uji@contoh.test");
        Browser browser = browser();
        String verifier = verifier();
        Browser.Page form = resetForm(browser, verifier);
        Browser.Page codePage = browser.submit(form, "#kc-reset-password-form",
                fields("identifier", mother, "cf-turnstile-response", FakeServices.TURNSTILE_PASS));
        assertTrue(codePage.has("#kc-otp-code-form"), codePage.text());
        assertFalse(codePage.text().contains(maskWa(father)), "the other parent's number is not shown");
        assertFalse(codePage.text().contains("i•••••@contoh.test"), "the email is not shown");
        assertTrue(keycloak.fakes.deliveriesTo(e164(father)).isEmpty(), "nothing to the other number");
        FakeServices.Delivery delivery = keycloak.fakes.lastDeliveryTo(e164(mother)).orElseThrow();
        Browser.Page update = browser.follow(browser.submit(codePage, "#kc-otp-code-form", fields("code", delivery.code())), keycloak.baseUrl);
        Browser.Page done = browser.follow(browser.submit(update, "#kc-passwd-update-form",
                fields("password-new", "Sandi-Baru-2026", "password-confirm", "Sandi-Baru-2026")), keycloak.baseUrl);
        assertNotNull(callbackCode(done, keycloak.publicBaseUrl));

        // Reset without Turnstile is refused in this realm, even on the first attempt from an IP.
        Browser fresh = browser();
        Browser.Page noTurnstile = fresh.submit(resetForm(fresh, verifier()), "#kc-reset-password-form",
                fields("identifier", mother));
        assertFalse(noTurnstile.has("#kc-otp-code-form"), noTurnstile.text());
    }

    @Test
    @Order(19)
    void anAccountRegisteredWithSomeoneElsesNumberNeverCompetes() throws Exception {
        String wa = waLocal();
        String owner = createFamily(kk(), List.of(e164(wa)), true, "Sandi-Pemilik-2026", null);
        // Registered with the owner's number but never verified (the code went to the owner).
        createFamily(kk(), List.of(e164(wa)), false, "Sandi-Penyusup-2026", null);
        assertEquals(owner, signInSubject(wa, "Sandi-Pemilik-2026"));
        Browser browser = browser();
        Browser.Page login = page(browser, authUrl(verifier(), "auth", "keluarga-web", keycloak.publicBaseUrl), "#kc-form-login");
        Browser.Page refused = browser.submit(login, "#kc-form-login", fields("identifier", wa, "password", "Sandi-Penyusup-2026"));
        assertTrue(refused.text().contains(MSG_INVALID), refused.text());

        // Two accounts holding a number neither proved: only the KK chooses, never a kata sandi.
        String unproved = waLocal();
        createFamily(kk(), List.of(e164(unproved)), false, "Sandi-Satu-2026", null);
        createFamily(kk(), List.of(e164(unproved)), false, "Sandi-Dua-2026", null);
        Browser other = browser();
        Browser.Page asked = other.submit(page(other, authUrl(verifier(), "auth", "keluarga-web", keycloak.publicBaseUrl),
                "#kc-form-login"), "#kc-form-login", fields("identifier", unproved, "password", "Sandi-Satu-2026"));
        assertTrue(asked.text().contains(MSG_SHARED), asked.text());
    }

    @Test
    @Order(20)
    void brokeredStaffIdentityIsNeverFoundByEmail() throws Exception {
        String email = "pegawai.uji@contoh.test";
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("username", "s_" + verifier().substring(0, 20).toLowerCase());
        body.put("enabled", true);
        body.put("firstName", "Pegawai Uji Sintetis");
        body.put("email", email);
        body.put("emailVerified", true);
        body.put("attributes", Map.of("keluarga_source", List.of("staff_broker")));
        KarirKeycloak.Response response = keycloak.admin("POST", "/admin/realms/" + REALM + "/users", JSON.writeValueAsString(body));
        assertEquals(201, response.status(), response.body());

        Browser browser = browser();
        Browser.Page login = page(browser, authUrl(verifier(), "auth", "keluarga-web", keycloak.publicBaseUrl), "#kc-form-login");
        Browser.Page result = browser.submit(login, "#kc-form-login", fields("identifier", email, "password", "apa-saja-2026"));
        assertTrue(result.text().contains(MSG_INVALID), result.text());
        assertFalse(result.text().contains(MSG_NO_PASSWORD), result.text());

        Browser reset = browser();
        Browser.Page decoy = reset.submit(resetForm(reset, verifier()), "#kc-reset-password-form",
                fields("identifier", email, "cf-turnstile-response", FakeServices.TURNSTILE_PASS));
        assertTrue(decoy.text().contains("Jika akun ini terdaftar"), decoy.text());
    }

    /** prompt=login, as Keluarga SQ asks before a sensitive change: the session's account may sign in again, no other. */
    @Test
    @Order(20)
    void signingInAgainKeepsTheAccountOfTheSession() throws Exception {
        String waA = waLocal();
        String waB = waLocal();
        String a = createFamily(kk(), List.of(e164(waA)), true, "Sandi-Ulang-A-2026", null);
        String b = createFamily(kk(), List.of(e164(waB)), true, "Sandi-Ulang-B-2026", null);
        Browser browser = browser();
        Browser.Page first = page(browser, authUrl(verifier(), "auth", "keluarga-web", keycloak.publicBaseUrl), "#kc-form-login");
        callbackCode(browser.follow(browser.submit(first, "#kc-form-login",
                fields("identifier", waA, "password", "Sandi-Ulang-A-2026")), keycloak.baseUrl), keycloak.publicBaseUrl);

        String verifier = verifier();
        Browser.Page again = page(browser, authUrl(verifier, "auth", "keluarga-web", keycloak.publicBaseUrl) + "&prompt=login",
                "#kc-form-login");
        Browser.Page other = browser.submit(again, "#kc-form-login",
                fields("identifier", waB, "password", "Sandi-Ulang-B-2026"));
        assertTrue(other.text().contains(MSG_INVALID), other.text());
        Browser.Page done = browser.follow(browser.submit(other, "#kc-form-login",
                fields("identifier", waA, "password", "Sandi-Ulang-A-2026")), keycloak.baseUrl);
        assertEquals(a, subject(keycloak.exchangeCode(callbackCode(done, keycloak.publicBaseUrl), verifier)));
        // Last, because two failures within a second lock the account for a minute (quickLoginCheckMilliSeconds).
        Browser.Page third = page(browser, authUrl(verifier(), "auth", "keluarga-web", keycloak.publicBaseUrl) + "&prompt=login",
                "#kc-form-login");
        Browser.Page wrong = browser.submit(third, "#kc-form-login", fields("identifier", waA, "password", "bukan-sandinya"));
        assertTrue(wrong.text().contains(MSG_INVALID), wrong.text());
        assertEquals(0, keycloak.admin("GET", "/admin/realms/" + REALM + "/attack-detection/brute-force/users/" + b, null)
                .json().path("numFailures").asInt(), "nothing is charged to the other account");
    }

    @Test
    @Order(21)
    void lockedSharedAccountsDoNotRevealTheRightKataSandi() throws Exception {
        String wa = waLocal();
        createFamily(kk(), List.of(e164(wa)), true, "Sandi-Kembar-2026", null);
        createFamily(kk(), List.of(e164(wa)), true, "Sandi-Kembar-2026", null);
        // Five wrong guesses lock both accounts (realm failureFactor 5; each guess counts on both).
        for (int i = 0; i < 5; i++) {
            Browser guess = browser();
            Browser.Page wrong = guess.submit(page(guess, authUrl(verifier(), "auth", "keluarga-web", keycloak.publicBaseUrl),
                    "#kc-form-login"), "#kc-form-login", fields("identifier", wa, "password", "tebakan-salah-" + i));
            assertTrue(wrong.text().contains(MSG_INVALID), wrong.text());
        }
        Browser browser = browser();
        Browser.Page right = browser.submit(page(browser, authUrl(verifier(), "auth", "keluarga-web", keycloak.publicBaseUrl),
                "#kc-form-login"), "#kc-form-login", fields("identifier", wa, "password", "Sandi-Kembar-2026"));
        assertTrue(right.text().contains(MSG_INVALID), right.text());
        assertFalse(right.text().contains(MSG_SHARED), "a locked pair must not confirm the kata sandi");
    }

    @Test
    @Order(17)
    void migratedFamilySigningInWithItsNumberIsSentToReset() throws Exception {
        String wa = waLocal();
        createMigratedFamily(kk(), List.of(e164(wa)));
        Browser browser = browser();
        Browser.Page login = page(browser, authUrl(verifier(), "auth", "keluarga-web", keycloak.publicBaseUrl), "#kc-form-login");
        Browser.Page result = browser.submit(login, "#kc-form-login", fields("identifier", wa, "password", "apa-saja-2026"));
        assertTrue(result.text().contains(MSG_NO_PASSWORD), result.text());

        Browser.Page notAnIdentifier = browser.submit(result, "#kc-form-login", fields("identifier", "bukan nomor", "password", "x"));
        assertTrue(notAnIdentifier.text().contains(MSG_INVALID), notAnIdentifier.text());
    }

    @Test
    @Order(20)
    void duplicateKkOnlySaysAlreadyRegistered() throws Exception {
        String kk = kk();
        createMigratedFamily(kk, List.of(e164(waLocal())));
        Browser browser = browser();
        Browser.Page form = page(browser, authUrl(verifier(), "registrations", "keluarga-web", keycloak.publicBaseUrl), "#kc-register-form");
        Browser.Page result = browser.submit(form, "#kc-register-form", fields(
                "kk", kk, "firstName", "Ayah Uji Sintetis", "waNumber", waLocal(), "password", "Sandi-Uji-2026",
                "password-confirm", "Sandi-Uji-2026", "consent", "on", "cf-turnstile-response", FakeServices.TURNSTILE_PASS));
        assertTrue(result.text().contains(MSG_REGISTERED), result.text());
    }

    @Test
    @Order(30)
    void resetOffersEveryNumberUntilOneIsVerified() throws Exception {
        String kk = kk();
        String father = waLocal();
        String mother = waLocal();
        createMigratedFamily(kk, List.of(e164(father), e164(mother)));

        Browser browser = browser();
        String verifier = verifier();
        Browser.Page channels = startReset(browser, verifier, kk);
        List<String> ids = channelIds(channels);
        assertEquals(List.of("whatsapp", "whatsapp-2"), ids, channels.text());
        assertTrue(channels.text().contains(maskWa(father)) && channels.text().contains(maskWa(mother)), channels.text());

        Browser.Page codePage = browser.submit(channels, "#kc-choose-channel-form", fields("channel", "whatsapp-2"));
        assertTrue(codePage.has("#kc-otp-code-form"), codePage.text());
        assertTrue(keycloak.fakes.deliveriesTo(e164(father)).isEmpty(), "nothing to the first number");
        FakeServices.Delivery delivery = keycloak.fakes.lastDeliveryTo(e164(mother)).orElseThrow();
        assertTrue(delivery.signatureValid());
        assertEquals("reset", delivery.purpose());
        Browser.Page update = browser.follow(browser.submit(codePage, "#kc-otp-code-form", fields("code", delivery.code())), keycloak.baseUrl);
        Browser.Page done = browser.follow(browser.submit(update, "#kc-passwd-update-form",
                fields("password-new", "Sandi-Baru-2026", "password-confirm", "Sandi-Baru-2026")), keycloak.baseUrl);
        assertNotNull(callbackCode(done, keycloak.publicBaseUrl));

        JsonNode user = userByKk(kk);
        assertEquals(List.of(e164(mother)), values(user, "wa_verified"));

        // Now only the verified number is offered.
        Browser again = browser();
        Browser.Page next = startReset(again, verifier(), kk);
        assertEquals(List.of("whatsapp"), channelIds(next), next.text());
        assertTrue(next.text().contains(maskWa(mother)) && !next.text().contains(maskWa(father)), next.text());
    }

    @Test
    @Order(40)
    void spmbClientShowsTheSpmbTitle() throws Exception {
        Browser.Page login = page(browser(), authUrl(verifier(), "auth", "spmb-keluarga", "http://spmb.test"), "#kc-form-login");
        assertTrue(login.text().contains("Masuk ke SPMB"), login.text());
        assertTrue(login.html().contains("sq-keluarga login.ftl"), "sq-keluarga theme");
        assertFalse(login.text().toLowerCase().contains("password"), "always 'kata sandi'");
    }

    @Test
    @Order(90)
    void noKkInTheServerLog() throws Exception {
        String log = keycloak.serverLog();
        for (String kk : kks) {
            assertFalse(log.contains(kk), "the server log contains a KK");
        }
        assertFalse(log.contains("NIK-like value"), "the event listener reported an identifier-like value");
        for (String contact : contacts) {
            assertFalse(log.contains(contact), "the server log contains a typed number or email");
        }
    }

    // ------------------------------------------------------------------------------------------------------------

    private Browser browser() {
        int n = IP_COUNTER.incrementAndGet();
        return new Browser("10." + ((n >> 16) & 255) + "." + ((n >> 8) & 255) + "." + (n & 255));
    }

    private Browser.Page page(Browser browser, String url, String selector) {
        Browser.Page page = browser.get(url);
        assertTrue(page.has(selector), page.text());
        return page;
    }

    private Browser.Page resetForm(Browser browser, String verifier) {
        Browser.Page login = page(browser, authUrl(verifier, "auth", "keluarga-web", keycloak.publicBaseUrl), "#kc-form-login");
        String href = login.document().selectFirst("a[href*=login-actions/reset-credentials]").absUrl("href");
        Browser.Page form = page(browser, href, "#kc-reset-password-form");
        assertTrue(form.has("input[name=identifier]"), form.text());
        return form;
    }

    /** "Lupa kata sandi" up to the channel page; {@code identifier} is a number, an email or the KK. */
    private Browser.Page startReset(Browser browser, String verifier, String identifier) {
        Browser.Page form = resetForm(browser, verifier);
        Browser.Page channels = browser.submit(form, "#kc-reset-password-form",
                fields("identifier", identifier, "cf-turnstile-response", FakeServices.TURNSTILE_PASS));
        assertTrue(channels.has("#kc-choose-channel-form"), channels.text());
        return channels;
    }

    /** Signs in on a fresh browser and returns the token subject. */
    private String signInSubject(String identifier, String password) throws Exception {
        Browser browser = browser();
        String verifier = verifier();
        Browser.Page login = page(browser, authUrl(verifier, "auth", "keluarga-web", keycloak.publicBaseUrl), "#kc-form-login");
        Browser.Page done = browser.follow(browser.submit(login, "#kc-form-login",
                fields("identifier", identifier, "password", password)), keycloak.baseUrl);
        return subject(keycloak.exchangeCode(callbackCode(done, keycloak.publicBaseUrl), verifier));
    }

    private static String subject(JsonNode tokens) throws Exception {
        String token = tokens.path("id_token").asText();
        return JSON.readTree(Base64.getUrlDecoder().decode(token.split("\\.")[1])).path("sub").asText();
    }

    private static List<String> channelIds(Browser.Page page) {
        List<String> ids = new ArrayList<>();
        for (Element input : page.document().select("#kc-choose-channel-form input[name=channel]")) {
            ids.add(input.attr("value"));
        }
        return ids;
    }

    private String kk() {
        String kk;
        do {
            StringBuilder digits = new StringBuilder("32");
            for (int i = 0; i < 14; i++) {
                digits.append(RANDOM.nextInt(10));
            }
            kk = digits.toString();
        } while (kk.chars().distinct().count() == 1);
        kks.add(kk);
        return kk;
    }

    private String waLocal() {
        StringBuilder digits = new StringBuilder("0857");
        for (int i = 0; i < 8; i++) {
            digits.append(RANDOM.nextInt(10));
        }
        contacts.add(digits.toString());
        contacts.add("62" + digits.substring(1));
        return digits.toString();
    }

    private static String e164(String local) {
        return "62" + local.substring(1);
    }

    private static String maskWa(String local) {
        return local.substring(0, 4) + "•".repeat(Math.max(local.length() - 7, 3)) + local.substring(local.length() - 3);
    }

    private String kkHmac(String kk) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(keycloak.pepper.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return HexFormat.of().formatHex(mac.doFinal(("kk:v1:" + kk).getBytes(StandardCharsets.UTF_8)));
    }

    private static String verifier() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private String authUrl(String verifier, String endpoint, String clientId, String publicBase) {
        try {
            String challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(
                    MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
            return keycloak.baseUrl + "/realms/" + REALM + "/protocol/openid-connect/" + endpoint
                    + "?client_id=" + clientId + "&response_type=code&scope=openid"
                    + "&redirect_uri=" + KarirKeycloak.encode(publicBase + "/api/auth/callback")
                    + "&code_challenge=" + challenge + "&code_challenge_method=S256"
                    + "&state=" + verifier.substring(0, 12) + "&nonce=" + verifier.substring(12, 24);
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }

    private static String callbackCode(Browser.Page page, String publicBase) {
        assertNotNull(page.location(), "expected a redirect to the app, got: " + page.text());
        assertTrue(page.location().startsWith(publicBase + "/api/auth/callback"), page.location());
        for (String pair : URI.create(page.location()).getRawQuery().split("&")) {
            if (pair.startsWith("code=")) {
                return java.net.URLDecoder.decode(pair.substring(5), StandardCharsets.UTF_8);
            }
        }
        throw new AssertionError("no code in " + page.location());
    }

    private static void assertTokensCarryNoKk(JsonNode tokens, String kk) throws Exception {
        for (String name : List.of("id_token", "access_token")) {
            String token = tokens.path(name).asText();
            assertFalse(token.isEmpty(), name);
            JsonNode claims = JSON.readTree(Base64.getUrlDecoder().decode(token.split("\\.")[1]));
            assertFalse(claims.toString().contains(kk), name + " carries the KK");
            for (String claim : List.of("preferred_username", "email", "phone_number", "kk", "kk_hmac")) {
                assertFalse(claims.has(claim), name + " has " + claim);
            }
        }
    }

    private JsonNode userByKk(String kk) throws Exception {
        JsonNode users = keycloak.admin("GET", "/admin/realms/" + REALM + "/users?briefRepresentation=false&q="
                + KarirKeycloak.encode("kk_hmac:" + kkHmac(kk)), null).json();
        assertEquals(1, users.size());
        return users.get(0);
    }

    private static List<String> values(JsonNode user, String name) {
        List<String> values = new ArrayList<>();
        user.path("attributes").path(name).forEach(value -> values.add(value.asText()));
        return values;
    }

    /** A family account with a kata sandi, as left by registration plus Keluarga SQ's "Tambah nomor". Returns its id. */
    private String createFamily(String kk, List<String> numbers, boolean verified, String password, String email)
            throws Exception {
        StringBuilder username = new StringBuilder("f_");
        for (int i = 0; i < 20; i++) {
            username.append("abcdefghijklmnopqrstuvwxyz234567".charAt(RANDOM.nextInt(32)));
        }
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("kk_hmac", List.of(kkHmac(kk)));
        attributes.put("keluarga_source", List.of("self"));
        attributes.put("wa_numbers", numbers);
        attributes.put("wa_verified", verified ? numbers : List.of());
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("username", username.toString());
        body.put("enabled", true);
        body.put("firstName", "Keluarga Uji Sintetis");
        if (email != null) {
            body.put("email", email);
            body.put("emailVerified", true);
        }
        body.put("attributes", attributes);
        body.put("credentials", List.of(Map.of("type", "password", "value", password, "temporary", false)));
        KarirKeycloak.Response response = keycloak.admin("POST", "/admin/realms/" + REALM + "/users", JSON.writeValueAsString(body));
        assertEquals(201, response.status(), response.body());
        JsonNode users = keycloak.admin("GET", "/admin/realms/" + REALM + "/users?exact=true&username="
                + username, null).json();
        return users.get(0).path("id").asText();
    }

    /** The request Keluarga SQ's PPDB importer sends with keluarga-identity-admin (KEL-IMPL-001 §9). */
    private void createMigratedFamily(String kk, List<String> numbers) throws Exception {
        StringBuilder username = new StringBuilder("f_");
        for (int i = 0; i < 20; i++) {
            username.append("abcdefghijklmnopqrstuvwxyz234567".charAt(RANDOM.nextInt(32)));
        }
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("kk_hmac", List.of(kkHmac(kk)));
        attributes.put("keluarga_source", List.of("ppdb"));
        attributes.put("wa_numbers", numbers);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("username", username.toString());
        body.put("enabled", true);
        body.put("firstName", "Keluarga PPDB Sintetis");
        body.put("attributes", attributes);
        KarirKeycloak.Response response = keycloak.serviceAccount("POST", "/admin/realms/" + REALM + "/users",
                JSON.writeValueAsString(body));
        assertEquals(201, response.status(), response.body());
    }
}
