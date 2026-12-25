/**
 * Klenium Key v2 — Clé matérielle de déverrouillage pour Glimium (ESP32-C3).
 *
 * - Génère une clé secrète 256 bits via le TRNG matériel et la stocke en flash NVS.
 *   Le secret ne quitte JAMAIS la puce.
 * - Protocole JSON sur 2 transports identiques :
 *     1. USB-C Série (115200 bauds, 1 JSON par ligne)
 *     2. Bluetooth Low Energy GATT (service UUID 4b4c454e-4955-4d31-8000-00805f9b34fb)
 * - Présence physique obligatoire : chaque défi `unlock2` exige un appui réel sur le
 *   bouton BOOT (GPIO 9) dans les 15 s, avec retour LED (GPIO 8).
 * - Réinitialisation physique uniquement : maintenir BOOT 10 s au repos.
 */

#include <Arduino.h>
#include <Preferences.h>
#include <esp_random.h>
#include <bootloader_random.h>
#include <sodium.h>
#include <mbedtls/md.h>
#include <mbedtls/sha256.h>

#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

#ifndef KLENIUM_BTN_PIN
#define KLENIUM_BTN_PIN 9
#endif
#ifndef KLENIUM_LED_PIN
#define KLENIUM_LED_PIN 8
#endif
#ifndef KLENIUM_LED_ACTIVE_LOW
#define KLENIUM_LED_ACTIVE_LOW 1
#endif

static const char* FW_VERSION = "2.0.0";
static const char* PROTO_VERSION = "klenium-v2";
static const char* SERVICE_UUID = "4b4c454e-4955-4d31-8000-00805f9b34fb";
static const char* CHAR_RX_UUID = "4b4c454e-4955-4d31-8001-00805f9b34fb";
static const char* CHAR_TX_UUID = "4b4c454e-4955-4d31-8002-00805f9b34fb";

static const uint32_t TOUCH_TIMEOUT_MS = 15000;
static const uint32_t RESET_HOLD_MS = 10000;

static Preferences prefs;
static uint8_t deviceSecret[32];
static char keyIdHex[17]; // 8 octets = 16 hex + NUL

// État BLE
static BLECharacteristic* txChar = nullptr;
static volatile bool bleConnected = false;
static String bleRxQueue;
static portMUX_TYPE bleMux = portMUX_INITIALIZER_UNLOCKED;

// Tampon USB Série
static String serialBuf;

static void ledSet(bool on) {
#if KLENIUM_LED_ACTIVE_LOW
  digitalWrite(KLENIUM_LED_PIN, on ? LOW : HIGH);
#else
  digitalWrite(KLENIUM_LED_PIN, on ? HIGH : LOW);
#endif
}

static bool btnPressed() {
  return digitalRead(KLENIUM_BTN_PIN) == LOW;
}

static void toHex(const uint8_t* data, size_t len, char* out) {
  static const char HEXC[] = "0123456789abcdef";
  for (size_t i = 0; i < len; i++) {
    out[i * 2] = HEXC[(data[i] >> 4) & 0x0F];
    out[i * 2 + 1] = HEXC[data[i] & 0x0F];
  }
  out[len * 2] = '\0';
}

static bool fromHex(const String& hex, uint8_t* out, size_t expectedBytes) {
  if (hex.length() != expectedBytes * 2) return false;
  for (size_t i = 0; i < expectedBytes; i++) {
    auto nib = [](char c) -> int {
      if (c >= '0' && c <= '9') return c - '0';
      if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
      if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
      return -1;
    };
    int hi = nib(hex[i * 2]);
    int lo = nib(hex[i * 2 + 1]);
    if (hi < 0 || lo < 0) return false;
    out[i] = static_cast<uint8_t>((hi << 4) | lo);
  }
  return true;
}

static void computeKeyId() {
  const char* domain = "klenium-key-id-v1:";
  uint8_t digest[32];
  mbedtls_sha256_context ctx;
  mbedtls_sha256_init(&ctx);
  mbedtls_sha256_starts(&ctx, 0);
  mbedtls_sha256_update(&ctx, reinterpret_cast<const uint8_t*>(domain), strlen(domain));
  mbedtls_sha256_update(&ctx, deviceSecret, sizeof(deviceSecret));
  mbedtls_sha256_finish(&ctx, digest);
  mbedtls_sha256_free(&ctx);
  toHex(digest, 8, keyIdHex);
}

static void loadOrCreateSecret(bool forceRegen = false) {
  if (!prefs.begin("klenium", false)) abort();
  bool have = !forceRegen && prefs.isKey("secret");
  if (have) {
    if (prefs.getBytesLength("secret") != sizeof(deviceSecret) ||
        prefs.getBytes("secret", deviceSecret, sizeof(deviceSecret)) != sizeof(deviceSecret)) abort();
  } else {
    esp_fill_random(deviceSecret, sizeof(deviceSecret));
    if (prefs.putBytes("secret", deviceSecret, sizeof(deviceSecret)) != sizeof(deviceSecret)) abort();
  }
  prefs.end();
  computeKeyId();
}

// Keep the enrolled vault key stable. Only its encrypted envelope goes on the wire.
static bool sealUnlock(const uint8_t salt[32], const uint8_t recipient[32], char out[161]) {
  constexpr char domain[] = "klenium-unlock-v1:";
  uint8_t input[sizeof(domain) - 1 + 32];
  memcpy(input, domain, sizeof(domain) - 1);
  memcpy(input + sizeof(domain) - 1, salt, 32);
  uint8_t plain[72] = {};
  uint8_t sealed[sizeof(plain) + crypto_box_SEALBYTES];
  static_assert(sizeof(sealed) == 120, "unexpected sealed box size");
  memcpy(plain + 32, salt, 32);
  const auto *md = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  bool ok = md && fromHex(String(keyIdHex), plain + 64, 8)
      && mbedtls_md_hmac(md, deviceSecret, sizeof(deviceSecret), input, sizeof(input), plain) == 0
      && crypto_box_seal(sealed, plain, sizeof(plain), recipient) == 0;
  sodium_memzero(plain, sizeof(plain));
  return ok && sodium_bin2base64(out, 161, sealed, sizeof(sealed), sodium_base64_VARIANT_ORIGINAL);
}

static void sendReply(const String& line, bool viaBle) {
  if (viaBle) {
    if (bleConnected && txChar != nullptr) {
      String payload = line + "\n";
      txChar->setValue(const_cast<uint8_t*>(reinterpret_cast<const uint8_t*>(payload.c_str())), payload.length());
      txChar->notify();
    }
  } else {
    Serial.println(line);
    Serial.flush();
  }
}

static String extractJsonString(const String& json, const char* key) {
  String needle = String("\"") + key + "\"";
  int kpos = json.indexOf(needle);
  if (kpos < 0) return "";
  int colon = json.indexOf(':', kpos + needle.length());
  if (colon < 0) return "";
  int q1 = json.indexOf('"', colon + 1);
  if (q1 < 0) return "";
  int q2 = json.indexOf('"', q1 + 1);
  if (q2 < 0) return "";
  return json.substring(q1 + 1, q2);
}

static bool waitForPhysicalTouch(uint32_t timeoutMs) {
  // Attend que le bouton soit relâché s'il était déjà appuyé avant le défi
  uint32_t start = millis();
  while (btnPressed() && (millis() - start < 1500)) {
    delay(10);
  }
  if (btnPressed()) return false;
  uint32_t t0 = millis();
  bool ledState = false;
  uint32_t lastBlink = 0;
  while (millis() - t0 < timeoutMs) {
    if (millis() - lastBlink >= 140) {
      lastBlink = millis();
      ledState = !ledState;
      ledSet(ledState);
    }
    if (btnPressed()) {
      delay(35); // anti-rebond
      if (btnPressed()) {
        ledSet(true);
        // Attend le relâchement pour éviter de déclencher un reset
        uint32_t hold = millis();
        while (btnPressed() && (millis() - hold < 2000)) {
          delay(10);
        }
        delay(250);
        ledSet(false);
        return true;
      }
    }
    delay(10);
  }
  ledSet(false);
  return false;
}

static void handleCommand(const String& rawLine, bool viaBle) {
  String line = rawLine;
  line.trim();
  if (line.isEmpty()) return;

  String cmd = extractJsonString(line, "cmd");
  if (cmd == "info" || cmd == "ping") {
    String resp = String("{\"ok\":true,\"proto\":\"") + PROTO_VERSION +
                  "\",\"id\":\"" + keyIdHex +
                  "\",\"fw\":\"" + FW_VERSION + "\"}";
    sendReply(resp, viaBle);
    return;
  }

  if (cmd == "unlock2") {
    uint8_t recipient[32];
    if (!fromHex(extractJsonString(line, "pk"), recipient, sizeof(recipient))) {
      sendReply("{\"ok\":false,\"error\":\"invalid_recipient\"}", viaBle);
      return;
    }
    String saltHex = extractJsonString(line, "salt");
    uint8_t salt[32];
    if (!fromHex(saltHex, salt, 32)) {
      sendReply("{\"ok\":false,\"error\":\"invalid_salt\"}", viaBle);
      return;
    }
    sendReply("{\"ok\":true,\"status\":\"touch\"}", viaBle);
    if (!waitForPhysicalTouch(TOUCH_TIMEOUT_MS)) {
      sendReply("{\"ok\":false,\"error\":\"timeout\"}", viaBle);
      return;
    }
    char box[161];
    if (!sealUnlock(salt, recipient, box)) {
      sendReply("{\"ok\":false,\"error\":\"seal_failed\"}", viaBle);
      return;
    }
    String resp = String("{\"ok\":true,\"id\":\"") + keyIdHex +
                  "\",\"box\":\"" + box + "\"}";
    sendReply(resp, viaBle);
    return;
  }

  sendReply("{\"ok\":false,\"error\":\"unknown_cmd\"}", viaBle);
}

class KleniumServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* s) override {
    bleConnected = true;
  }
  void onDisconnect(BLEServer* s) override {
    bleConnected = false;
    s->getAdvertising()->start();
  }
};

class KleniumRxCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) override {
    std::string val = c->getValue();
    if (val.empty() || val.size() > 512) return;
    portENTER_CRITICAL(&bleMux);
    bleRxQueue = String(val.c_str());
    portEXIT_CRITICAL(&bleMux);
  }
};

static void initBle() {
  String devName = String("Klenium-") + String(keyIdHex).substring(0, 4);
  devName.toUpperCase();
  BLEDevice::init(devName.c_str());
  BLEDevice::setMTU(247);

  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new KleniumServerCallbacks());

  BLEService* service = server->createService(SERVICE_UUID);
  txChar = service->createCharacteristic(CHAR_TX_UUID, BLECharacteristic::PROPERTY_NOTIFY);
  txChar->addDescriptor(new BLE2902());

  BLECharacteristic* rxChar = service->createCharacteristic(
      CHAR_RX_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rxChar->setCallbacks(new KleniumRxCallbacks());

  service->start();
  BLEAdvertising* adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_UUID);
  adv->setScanResponse(true);
  adv->start();
}

void setup() {
  pinMode(KLENIUM_BTN_PIN, INPUT_PULLUP);
  pinMode(KLENIUM_LED_PIN, OUTPUT);
  ledSet(false);

  Serial.begin(115200);
  // Enable hardware entropy until the BLE radio takes over.
  bootloader_random_enable();
  loadOrCreateSecret(false);
  if (sodium_init() < 0) abort();
  bootloader_random_disable();
  initBle();

  // Double flash discret au démarrage pour signaler que la clé est prête
  for (int i = 0; i < 2; i++) {
    ledSet(true);
    delay(80);
    ledSet(false);
    delay(80);
  }
}

static uint32_t idleHoldStart = 0;

void loop() {
  // 1) Commandes USB-C Série
  while (Serial.available()) {
    char c = static_cast<char>(Serial.read());
    if (c == '\r') continue;
    if (c == '\n') {
      String line = serialBuf;
      serialBuf = "";
      handleCommand(line, false);
    } else if (serialBuf.length() < 512) {
      serialBuf += c;
    }
  }

  // 2) Commandes BLE
  String bleCmd;
  portENTER_CRITICAL(&bleMux);
  if (!bleRxQueue.isEmpty()) {
    bleCmd = bleRxQueue;
    bleRxQueue = "";
  }
  portEXIT_CRITICAL(&bleMux);
  if (!bleCmd.isEmpty()) {
    handleCommand(bleCmd, true);
  }

  // 3) Reset usine physique (maintenir BOOT 10 s au repos)
  if (btnPressed()) {
    if (idleHoldStart == 0) idleHoldStart = millis();
    uint32_t held = millis() - idleHoldStart;
    if (held > 3000) {
      ledSet(((held / 100) % 2) == 0);
    }
    if (held >= RESET_HOLD_MS) {
      loadOrCreateSecret(true);
      for (int i = 0; i < 6; i++) {
        ledSet(true);
        delay(60);
        ledSet(false);
        delay(60);
      }
      ESP.restart();
    }
  } else {
    if (idleHoldStart != 0) {
      idleHoldStart = 0;
      ledSet(false);
    }
  }

  delay(10);
}
