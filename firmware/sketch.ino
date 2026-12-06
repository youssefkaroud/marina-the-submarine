/*
 * Sous-marin IoT - Team 4
 * ESP32 firmware for the integrated ROV.
 *
 * Modules:
 *   1. HC-SR04 sonar, servos, buzzer and status LED
 *   2. MPU6050 attitude and QMC5883L magnetic heading
 *   3. M3-CaptoProf pressure and depth
 *   4. NTC water temperature
 *
 * Telemetry is published as JSON over MQTT. Invalid or unavailable values are
 * published as null. Network credentials are configured near the top of this file.
 */

#include <WiFi.h>
#include <PubSubClient.h>
#include <math.h>
#include <ESP32Servo.h>
#include "module2.h"
#include "module3.h"
#include "compat.h"

// Types used by generated Arduino prototypes must be visible at global scope.
enum Niveau : uint8_t { NOMINAL = 0, ALERTE = 1, CRITIQUE = 2, SONAR_PERDU = 3 };
struct Axe {
  float angle = 0.0f;
  float biais = 0.0f;
  float P00 = 1.0f, P01 = 0.0f, P11 = 1.0f;
  float dernierMesure = 0.0f;
  bool pret = false;
};
enum EtatLed { LED_OK, LED_RESEAU, LED_ERREUR };


const char* WIFI_SSID   = "Wokwi-GUEST";
const char* WIFI_PASS   = "";
const char* MQTT_SERVER = "broker.hivemq.com";


const char* MQTT_TOPIC      = "sousmarin_iot_equipe4/telemetrie";

const char* MQTT_TOPIC_DIAG = "sousmarin_iot_equipe4/module1/diag";
const char* MQTT_TOPIC_CMD  = "sousmarin_iot_equipe4/module1/cmd";


const char* MQTT_TOPIC_ETAT = "sousmarin_iot_equipe4/module1/etat";
const char* MQTT_TOPIC_ALARME = "sousmarin_iot_equipe4/module1/alarme";


const char* MQTT_TOPIC_CMD_M2 = "sousmarin_iot_equipe4/module2/cmd";
const char* MQTT_TOPIC_CAL_M2 = "sousmarin_iot_equipe4/module2/cal";
constexpr float DECLINAISON_TUNIS_DEG = 3.3f;


#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif
constexpr uint8_t        PIN_LED_STATUT       = LED_BUILTIN;
constexpr unsigned long  LED_PERIODE_LENTE_MS = 500;
constexpr unsigned long  LED_PERIODE_RAPIDE_MS = 100;


bool journalVerbeux = true;


void journalPeriodique(const String& ligne) {
  if (journalVerbeux) Serial.println(ligne);
}

const char* libelleVerbosite() { return journalVerbeux ? "verbose" : "minimal"; }

const unsigned long PERIODE_ENVOI_MS           = 500;
const unsigned long PERIODE_RECONNEXION_WIFI_MS = 5000;


const unsigned long RECONNEXION_PREMIERE_MS = 1000;
const unsigned long RECONNEXION_MAX_MS     = 8000;
constexpr int       RECONNEXION_PALIERS    = 4;

unsigned long echecsReconnexion = 0;


unsigned long delaiReconnexionMqttMs() {
  unsigned long d = RECONNEXION_PREMIERE_MS;
  for (int i = 0; i < RECONNEXION_PALIERS && (unsigned long)i < echecsReconnexion; i++) {
    d *= 2;
  }
  return (d > RECONNEXION_MAX_MS) ? RECONNEXION_MAX_MS : d;
}


#ifdef ARDUINO_ARCH_ESP32
  #include <esp_task_wdt.h>
#endif

#ifdef USE_TLS
  #include <WiFiClientSecure.h>
  WiFiClientSecure espClient;
  const int MQTT_PORT = 8883;
#else
  WiFiClient espClient;
  const int MQTT_PORT = 1883;
#endif

PubSubClient client(espClient);
// Recursive because MQTT helpers can be called while the connection task already
// holds the lock. Always use xSemaphoreTakeRecursive/xSemaphoreGiveRecursive.
SemaphoreHandle_t mqttMutex = NULL;   // protects PubSubClient across tasks
unsigned long dernierEnvoi          = 0;
unsigned long derniereTentative     = 0;
unsigned long derniereTentativeWifi = 0;


String lireGeoposition();
float  lireProfondeurM();


void   publierEtatEnLigne(bool enLigne);


String fabriquerIdentifiant(const String& macBrut) {
  String mac;
  mac.reserve(macBrut.length());
  for (unsigned i = 0; i < macBrut.length(); i++) {
    const char c = macBrut[i];
    if (c == ':' || c == '-' || c == ' ' || c == '.') continue;
    mac += (char)tolower((unsigned char)c);
  }



  bool hexaValide = (mac.length() >= 8);
  for (unsigned i = 0; hexaValide && i < mac.length(); i++) {
    const char c = mac[i];
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) hexaValide = false;
  }
  if (hexaValide) return "submarin_" + mac;
  return "submarin_" + String(random(0xffffff), HEX);
}




String identifiantClientMqtt() {
  static String memo;
  if (memo.length() == 0) {
    memo = fabriquerIdentifiant(macAddressChaine(WiFi, 0));
    Serial.println("[MQTT] client ID: " + memo);
  }
  return memo;
}


unsigned long chienDeGardeNourri = 0;


void remettreChienDeGarde() {
  chienDeGardeNourri++;
#ifdef ARDUINO_ARCH_ESP32
  esp_task_wdt_reset();
#endif
}


void armerChienDeGarde() {
#ifdef ARDUINO_ARCH_ESP32
  esp_task_wdt_add(NULL);
#endif
}


namespace CalGuidee {
enum Etat { INACTIF, EN_COURS };
void debuter();
float terminer(float& couverture, int& echantillons);
bool enCours();
int  sautsIgnores();
float dureeMesureS();
float vitesseMoyenne();
}

void appliquerCalGuidee(float decalage, float couverture, int echantillons);
void publierCalRefusee(const char* raison, float couverture, int echantillons);
void tacheCalGuidee(const String& geo);

String jsonCoefficients();
void   publierCoefficients();
float  lirePressionBar();
float  lireTemperatureC();


void approcherServo(Servo& servo, float& actuel, int cible, float vitesse, float dt) {
  float delta = (float)cible - actuel;
  float pas   = vitesse * dt;
  if (fabsf(delta) <= pas) actuel = (float)cible;
  else actuel += (delta > 0.0f ? pas : -pas);
  servo.write((int)lroundf(actuel));
}

namespace Actions {

constexpr int RUDDER_PIN = 14;
constexpr int DIVE_PIN   = 27;
constexpr int BUZZER_PIN = 25;


float ALERT_CM        = 50.0f;
float CLEAR_CM        = 60.0f;
constexpr float CRITICAL_CM = 20.0f;


constexpr int RUDDER_NEUTRE = 90, RUDDER_ALERTE = 120, RUDDER_CRITIQUE = 150;
constexpr int DIVE_NEUTRE   = 90, DIVE_ALERTE   = 105, DIVE_CRITIQUE   = 120;


constexpr float VITESSE_RUDDER = 120.0f;
constexpr float VITESSE_DIVE   = 90.0f;


constexpr unsigned long PERIODE_BIP_ALERTE_MS    = 1000;
constexpr unsigned long PERIODE_BIP_CRITIQUE_MS  = 333;
constexpr unsigned long PERIODE_BIP_SONAR_PERDU  = 1000;
constexpr unsigned long DUREE_BIP_MS             = 120;
constexpr unsigned long DUREE_BIP_LONG_MS        = 600;
constexpr unsigned int  FREQ_ALERTE_HZ           = 1400;
constexpr unsigned int  FREQ_CRITIQUE_HZ         = 2600;





constexpr float PROF_MAX_M = 2.0f;


Servo rudder;
Servo dive;

Niveau niveau = SONAR_PERDU;
float  angleRudder = RUDDER_NEUTRE;
float  angleDive   = DIVE_NEUTRE;
unsigned long dernierBipMs    = 0;
unsigned long dernierUpdateMs = 0;
bool bipActif = false;
unsigned long bipFinMs = 0;
uint32_t bipId = 0;
String bipEnAttente = "";

void begin() {
  pinMode(BUZZER_PIN, OUTPUT);
  noTone(BUZZER_PIN);
  rudder.setPeriodHertz(50);
  dive.setPeriodHertz(50);
  rudder.attach(RUDDER_PIN, 500, 2400);
  dive.attach(DIVE_PIN, 500, 2400);
  rudder.write(RUDDER_NEUTRE);
  dive.write(DIVE_NEUTRE);
  dernierUpdateMs = millis();
}


void reglerSeuils(float alertCm, float clearCm) {
  if (!isfinite(alertCm) || !isfinite(clearCm)) return;
  if (alertCm < 5.0f || alertCm > 300.0f) return;
  if (clearCm <= alertCm || clearCm > 400.0f) return;
  ALERT_CM = alertCm;
  CLEAR_CM = clearCm;
}


Niveau niveauCourant()      { return niveau; }
float  angleRudderCourant() { return angleRudder; }
float  angleDiveCourant()   { return angleDive; }
float  seuilAlerte()        { return ALERT_CM; }
float  seuilClear()         { return CLEAR_CM; }


String jsonAlarme() {
  static uint32_t sequence = 0;
  const char* nom = (niveau == NOMINAL) ? "NOMINAL"
                    : (niveau == ALERTE) ? "ALERTE"
                    : (niveau == CRITIQUE) ? "CRITIQUE" : "SONAR_PERDU";
  String json = "{\"niveau\":\"" + String(nom) + "\",";
  json += "\"sequence\":" + String(++sequence) + "}";
  return json;
}




void update(float distanceCm, float profondeurM = NAN,
            bool attitudeExcessive = false) {
  unsigned long maintenant = millis();
  float dt = (maintenant - dernierUpdateMs) / 1000.0f;
  if (!(dt > 0.0f) || dt > 0.5f) dt = 0.01f;
  dernierUpdateMs = maintenant;
  if (bipActif && maintenant >= bipFinMs) bipActif = false;

  const bool valide = isfinite(distanceCm) && distanceCm > 0.0f;



  Niveau niveauSonar;
  if (!valide) {
    niveauSonar = SONAR_PERDU;
  } else if (distanceCm < CRITICAL_CM) {
    niveauSonar = CRITIQUE;
  } else if (niveau == ALERTE || niveau == CRITIQUE) {
    niveauSonar = (distanceCm < CLEAR_CM) ? ALERTE : NOMINAL;
  } else {
    niveauSonar = (distanceCm <= ALERT_CM) ? ALERTE : NOMINAL;
  }





  Niveau sources[3];
  sources[0] = niveauSonar;
  sources[1] = (isfinite(profondeurM) && profondeurM > PROF_MAX_M)
                 ? CRITIQUE : NOMINAL;
  sources[2] = attitudeExcessive ? ALERTE : NOMINAL;
  Niveau voulu = sources[0];
  for (int i = 1; i < 3; i++) if (sources[i] > voulu) voulu = sources[i];

  if (voulu != niveau) {
    niveau = voulu;
    dernierBipMs = maintenant;
    if (valide) {
      const char* cause = (!isfinite(profondeurM) || profondeurM <= PROF_MAX_M)
                              ? (attitudeExcessive ? "ATTITUDE" : "SONAR")
                              : "PROFONDEUR";
      Serial.println("[Actions] niveau " + String((int)niveau) +
                     " cause=" + cause +
                     " (sonar " + String(distanceCm, 1) +
                     " cm, depth " + String(profondeurM, 2) + " m)");
    } else {
      Serial.println("[Actions] sonar lost -> neutral + buzzer off");
    }
  }





  static bool profondeurExcessive = false;
  if (isfinite(profondeurM)) {
    const bool excessive = (profondeurM > PROF_MAX_M);
    if (excessive && !profondeurExcessive) {
      profondeurExcessive = true;
      Serial.println("[Actions] MAX DEPTH " + String(PROF_MAX_M, 1) +
                     " m exceeded (" + String(profondeurM, 2) + " m) -> emergency");
    } else if (!excessive && profondeurExcessive) {
      profondeurExcessive = false;
      Serial.println("[Actions] depth returned below " + String(PROF_MAX_M, 1) +
                     " m -> sonar control resumed");
    }
    if (profondeurExcessive) niveau = CRITIQUE;


  }


  int cibleRudder = RUDDER_NEUTRE;
  int cibleDive   = DIVE_NEUTRE;
  if (niveau == ALERTE)        { cibleRudder = RUDDER_ALERTE;   cibleDive = DIVE_ALERTE; }
  else if (niveau == CRITIQUE) { cibleRudder = RUDDER_CRITIQUE; cibleDive = DIVE_CRITIQUE; }
  approcherServo(rudder, angleRudder, cibleRudder, VITESSE_RUDDER, dt);
  approcherServo(dive,   angleDive,   cibleDive,   VITESSE_DIVE,   dt);




  if (niveau == NOMINAL) {
    bipActif = false;
    noTone(BUZZER_PIN);
  } else {


    unsigned long periode; unsigned long duree; unsigned int freq;
    switch (niveau) {
      case CRITIQUE:    periode = PERIODE_BIP_CRITIQUE_MS;
                        duree   = DUREE_BIP_MS;
                        freq    = FREQ_CRITIQUE_HZ;  break;
      case SONAR_PERDU: periode = PERIODE_BIP_SONAR_PERDU;
                        duree   = DUREE_BIP_LONG_MS;
                        freq    = FREQ_ALERTE_HZ;    break;
      default:          periode = PERIODE_BIP_ALERTE_MS;
                        duree   = DUREE_BIP_MS;
                        freq    = FREQ_ALERTE_HZ;    break;
    }
    if (maintenant - dernierBipMs >= periode) {
      dernierBipMs = maintenant;
      tone(BUZZER_PIN, freq, duree);
      bipActif = true;
      bipFinMs = maintenant + duree;
      ++bipId;
      const char* nomBip = (niveau == CRITIQUE) ? "CRITIQUE"
                           : (niveau == SONAR_PERDU) ? "SONAR_PERDU" : "ALERTE";
      const char* cause = !valide ? "SONAR_PERDU"
                          : (niveau == niveauSonar) ? "SONAR"
                          : ((isfinite(profondeurM) && profondeurM > PROF_MAX_M) || profondeurExcessive)
                              ? "PROFONDEUR" : "ATTITUDE";
      bipEnAttente = "{\"evenement\":\"bip\",\"niveau\":\"" + String(nomBip) +
                     "\",\"cause\":\"" + String(cause) + "\"" +
                     ",\"sonar_cm\":" + (valide ? String(distanceCm, 1) : String("null")) +
                     ",\"seuil_alerte_cm\":" + String(ALERT_CM, 1) +
                     ",\"seuil_clear_cm\":" + String(CLEAR_CM, 1) +
                     ",\"seuil_critique_cm\":" + String(CRITICAL_CM, 1) +
                     ",\"id\":" + String(bipId) +
                     ",\"frequence_hz\":" + String(freq) +
                     ",\"duree_ms\":" + String(duree) + "}";
    }
  }
}


void publierBipSiNouveau() {
  if (bipEnAttente.length() == 0) return;
  if (mqttEstConnecte()) mqttPublier(MQTT_TOPIC_ALARME, bipEnAttente.c_str());
  bipEnAttente = "";
}

}


namespace Sonar {

constexpr int   TRIG_PIN  = 5;
constexpr int   ECHO_PIN  = 18;

constexpr int   NB_ECHANTILLONS     = 5;
constexpr unsigned long PERIODE_PING_MS = 60;
constexpr unsigned long DELAI_PERTE_MS  = 1500;
constexpr float PORTEE_MIN_CM = 2.0f;
constexpr float PORTEE_MAX_CM = 400.0f;
constexpr float TEMP_DEFAUT_C = 20.0f;


constexpr unsigned long DELAI_APRES_PING_MS = 5;

float    tampon[NB_ECHANTILLONS];
int      nbValides      = 0;
int      idxTampon      = 0;
float    dernierBrutCm  = NAN;
unsigned long dernierPingMs   = 0;
unsigned long dernierValideMs = 0;
int      echecsConsecutifs = 0;

void begin() {
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  digitalWrite(TRIG_PIN, LOW);
}


float cmParMicroseconde(float tempC) {
  if (!isfinite(tempC) || tempC < -10.0f || tempC > 60.0f) tempC = TEMP_DEFAUT_C;
  return 331.3f * sqrtf(1.0f + tempC / 273.15f) / 20000.0f;
}


void tick(float tempC) {
  unsigned long maintenant = millis();
  if (maintenant - dernierPingMs < PERIODE_PING_MS) return;
  dernierPingMs = maintenant;

  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);

  unsigned long duree = pulseIn(ECHO_PIN, HIGH, 30000);
  if (duree == 0) {
    echecsConsecutifs++;
    return;
  }

  float cm = duree * cmParMicroseconde(tempC);
  echecsConsecutifs = 0;
  dernierBrutCm     = cm;
  dernierValideMs   = maintenant;
  tampon[idxTampon] = cm;
  idxTampon = (idxTampon + 1) % NB_ECHANTILLONS;
  if (nbValides < NB_ECHANTILLONS) nbValides++;
}


float lireCm() {
  if (nbValides == 0) return NAN;
  if (millis() - dernierValideMs > DELAI_PERTE_MS) return NAN;

  float tmp[NB_ECHANTILLONS];
  for (int i = 0; i < nbValides; i++) tmp[i] = tampon[i];
  for (int i = 1; i < nbValides; i++) {
    float v = tmp[i];
    int j = i - 1;
    while (j >= 0 && tmp[j] > v) { tmp[j + 1] = tmp[j]; j--; }
    tmp[j + 1] = v;
  }
  return tmp[nbValides / 2];
}


bool fiable() {
  float cm = lireCm();
  return isfinite(cm) && cm >= PORTEE_MIN_CM && cm <= PORTEE_MAX_CM;
}


float  dernierBrut() { return dernierBrutCm; }
int    echecs()      { return echecsConsecutifs; }
unsigned long ageMs() {
  if (dernierValideMs == 0) return 0xFFFFFFFFUL;
  return millis() - dernierValideMs;
}


unsigned long depuisPingMs() {
  if (dernierPingMs == 0) return 0;
  return millis() - dernierPingMs;
}

}


bool extraireNombre(const String& src, const char* cle, float& sortie);


bool remplacerNombre(String& json, const char* cle, float valeur, int decimals) {
  if (!isfinite(valeur)) return false;
  String motif = String("\"") + cle + "\"";
  int i = json.indexOf(motif);
  if (i < 0) return false;
  i = json.indexOf(':', i + (int)motif.length());
  if (i < 0) return false;
  int j = i + 1;
  while (j < (int)json.length() && json[j] == ' ') j++;
  int k = j;


  while (k < (int)json.length() &&
         (isdigit((int)json[k]) || json[k] == '+' || json[k] == '-' ||
          json[k] == '.' || json[k] == 'e' || json[k] == 'E')) k++;
  if (k == j) return false;
  json = json.substring(0, j) + String(valeur, decimals) + json.substring(k);
  return true;
}


namespace KalmanAttitude {


constexpr float Q_ANGLE = 0.0015f;
constexpr float Q_BIAS  = 0.0030f;
constexpr float R_MES   = 0.0400f;

Axe axePitch, axeRoll;


float normaliser(float a) {
  while (a >= 180.0f) a -= 360.0f;
  while (a < -180.0f) a += 360.0f;
  return a;
}


void etape(Axe& a, float mesure, float rate, float dt) {
  if (!(dt > 0.0f) || dt > 1.0f) return;


  if (!a.pret) {
    a.angle = normaliser(mesure);
    a.biais = 0.0f;
    a.P00 = 1.0f; a.P01 = 0.0f; a.P11 = 1.0f;
    a.dernierMesure = mesure;
    a.pret = true;
    return;
  }



  a.angle = normaliser(a.angle + (rate - a.biais) * dt);

  float P00 = a.P00 + dt * (dt * a.P11 + Q_ANGLE - 2.0f * a.P01);
  float P01 = a.P01 - dt * a.P11;
  float P11 = a.P11 + Q_BIAS;
  if (P00 < 0.0f) P00 = 0.0f;
  if (P11 < 0.0f) P11 = 0.0f;


  float S = P00 + R_MES;
  if (!(S > 0.0f)) return;
  float K0 = P00 / S;
  float K1 = P01 / S;
  float residu = normaliser(mesure - a.angle);
  a.angle = normaliser(a.angle + K0 * residu);
  a.biais += K1 * residu;

  a.P00 = (1.0f - K0) * P00;
  a.P01 = (1.0f - K0) * P01;
  a.P11 = P11 - K1 * P01;
}


void reinitialiser() {
  axePitch = Axe();
  axeRoll  = Axe();
}

}


namespace RecadrageYaw {


constexpr float ECART_SEUIL_DEG       = 15.0f;
constexpr unsigned long DUREE_STABLE_MS = 2000;
constexpr float VITESSE_RAPPRO_DEG_S  = 3.0f;



constexpr float SEUIL_ROTATION_DEG_S  = 2.0f;


float normaliserCap(float v) {
  while (v >= 360.0f) v -= 360.0f;
  while (v <    0.0f) v += 360.0f;
  if (v == 0.0f) v = 0.0f;


  v = floorf(v * 10.0f + 0.5f) / 10.0f;
  if (v >= 360.0f) v = 359.9f;
  if (v <= 0.0f)   v = 0.0f;
  return v;
}


float         offsetYaw        = 0.0f;

float         dernierYawGyro   = 0.0f;
bool          yawConnu         = false;
float         debutEcartMs     = 0;

void reinitialiser() {
  offsetYaw = 0.0f;
  yawConnu = false;
  debutEcartMs = 0;
}


void appliquer(String& geo, float yaw, float cap, float dt) {
  if (!(dt > 0.0f) || dt > 1.0f) dt = 0.0f;



  if (!yawConnu) {
    dernierYawGyro = yaw;
    yawConnu = true;
    return;
  }


  float vitesse = (dt > 0.0f) ? (yaw - dernierYawGyro) / dt : 0.0f;
  dernierYawGyro = yaw;



  float publie = normaliserCap(yaw + offsetYaw);
  float ecart = cap - publie;
  while (ecart >  180.0f) ecart -= 360.0f;
  while (ecart < -180.0f) ecart += 360.0f;

  unsigned long maintenant = millis();







  bool stable = fabsf(ecart) >= ECART_SEUIL_DEG && fabsf(vitesse) <= SEUIL_ROTATION_DEG_S;
  if (!stable) {
    debutEcartMs = 0;
    remplacerNombre(geo, "yaw", publie, 1);
    return;
  }
  if (debutEcartMs == 0) {
    debutEcartMs = maintenant;
    remplacerNombre(geo, "yaw", publie, 1);
    return;
  }
  if (maintenant - debutEcartMs < DUREE_STABLE_MS) {
    remplacerNombre(geo, "yaw", publie, 1);
    return;
  }





  float pas = VITESSE_RAPPRO_DEG_S * dt;
  offsetYaw += (fabsf(ecart) <= pas) ? ecart : (ecart > 0.0f ? pas : -pas);
  remplacerNombre(geo, "yaw", normaliserCap(yaw + offsetYaw), 1);
}

}


#ifdef ARDUINO_ARCH_ESP32
#include <Preferences.h>
#endif

namespace CalMag {

constexpr int NB_COEFFS = 12;


constexpr float VALEUR_DEFAUT[NB_COEFFS] = {
  0.0f, 0.0f, 0.0f,
  1.0f, 0.0f, 0.0f,
  0.0f, 1.0f, 0.0f,
  0.0f, 0.0f, 1.0f
};


float coefficientsCourants[NB_COEFFS] = {
  0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 1.0f
};


uint32_t sommeControle(const float* c) {
  uint32_t s = 2166136261u;
  const unsigned char* p = (const unsigned char*)c;
  for (unsigned i = 0; i < sizeof(float) * NB_COEFFS; i++) {
    s ^= p[i];
    s *= 16777619u;
  }
  return s ? s : 1u;
}


bool coeffsValides(const float* c) {
  for (int i = 0; i < NB_COEFFS; i++) if (!isfinite(c[i])) return false;

  for (int i = 0; i < 3; i++) {
    if (c[i] < -1000.0f || c[i] > 1000.0f) return false;
  }

  for (int i = 3; i < NB_COEFFS; i++) {
    if (c[i] < -10.0f || c[i] > 10.0f) return false;
  }
  return true;
}


void appliquer(const float* c) {
  for (int i = 0; i < NB_COEFFS; i++) coefficientsCourants[i] = c[i];
  module2_mag_calibrer(c[0],  c[1],  c[2],
                       c[3],  c[4],  c[5],
                       c[6],  c[7],  c[8],
                       c[9],  c[10], c[11]);
}


void lireCoefficients(float* sortie) {
  for (int i = 0; i < NB_COEFFS; i++) sortie[i] = coefficientsCourants[i];
}


bool nonCalibre() {
  for (int i = 0; i < NB_COEFFS; i++) {
    if (fabsf(coefficientsCourants[i] - VALEUR_DEFAUT[i]) > 1e-6f) return false;
  }
  return true;
}


bool restaurer() {
  float c[NB_COEFFS];
  for (int i = 0; i < NB_COEFFS; i++) c[i] = VALEUR_DEFAUT[i];

#ifdef ARDUINO_ARCH_ESP32
  Preferences prefs;
  prefs.begin("magcal", true);
  uint32_t stocke = prefs.getUInt("somme", 0);
  size_t   lus    = prefs.getBytes("coeffs", c, sizeof(c));
  prefs.end();
  if (lus != sizeof(c)) {
    Serial.println("[CAL MAG] NVS: no stored calibration -> identity");
    return false;
  }
  if (stocke == 0 || stocke != sommeControle(c) || !coeffsValides(c)) {


    Serial.println("[CAL MAG] NVS: invalid checksum -> identity");
    return false;
  }
  Serial.printf("[CAL MAG] NVS: calibration restored (checksum %08lX)\n",
                (unsigned long)stocke);
#endif

  appliquer(c);
  return true;
}


bool enregistrer(const float* c) {
  if (!coeffsValides(c)) {
    Serial.println("[CAL MAG] coefficients rejected (outside physical range)");
    return false;
  }
#ifdef ARDUINO_ARCH_ESP32
  Preferences prefs;
  prefs.begin("magcal", false);
  size_t ecrits = prefs.putBytes("coeffs", c, sizeof(float) * NB_COEFFS);
  prefs.putUInt("somme", sommeControle(c));
  prefs.end();
  if (ecrits != sizeof(float) * NB_COEFFS) {
    Serial.println("[CAL MAG] NVS: write failed");
    return false;
  }
  Serial.printf("[CAL MAG] NVS: calibration stored (checksum %08lX)\n",
                (unsigned long)sommeControle(c));
#endif
  appliquer(c);
  return true;
}

}


String jsonCoefficients() {
  float c[CalMag::NB_COEFFS];
  CalMag::lireCoefficients(c);
  String json = "{";
  json += "\"non_calibre\":" + String(CalMag::nonCalibre() ? "true" : "false");
  json += ",\"somme_controle\":\"" +
          String((unsigned long)CalMag::sommeControle(c), HEX) + "\"";
  json += ",\"biais_hard_iron\":[" + String(c[0], 4);
  for (int i = 1; i < 3; i++) json += "," + String(c[i], 4);
  json += "]";
  json += ",\"matrice_soft_iron\":[";
  for (int i = 3; i < CalMag::NB_COEFFS; i++) {
    if (i > 3) json += ",";
    json += String(c[i], 4);
  }
  json += "]";
  json += "}";
  return json;
}


void publierCoefficients() {
  if (!mqttEstConnecte()) return;
  mqttPublier(MQTT_TOPIC_CAL_M2, jsonCoefficients().c_str());
}


String traiterGeo(const String& geoValide, float dt) {
  if (geoValide == "null" || geoValide.length() < 2) {



    KalmanAttitude::reinitialiser();
    RecadrageYaw::reinitialiser();
    return geoValide;
  }

  String geo = geoValide;


  float pitch = NAN, roll = NAN, yaw = NAN, cap = NAN;
  extraireNombre(geo, "pitch", pitch);
  extraireNombre(geo, "roll",  roll);
  extraireNombre(geo, "yaw",   yaw);
  extraireNombre(geo, "cap_magnetique", cap);

  if (isfinite(pitch) && isfinite(roll)) {


    float rateP = 0.0f, rateR = 0.0f;
    if (KalmanAttitude::axePitch.pret && dt > 0.0f) {
      rateP = (pitch - KalmanAttitude::axePitch.dernierMesure) / dt;
      rateR = (roll  - KalmanAttitude::axeRoll.dernierMesure)  / dt;
    }
    KalmanAttitude::etape(KalmanAttitude::axePitch, pitch, rateP, dt);
    KalmanAttitude::etape(KalmanAttitude::axeRoll,  roll,  rateR, dt);
    KalmanAttitude::axePitch.dernierMesure = pitch;
    KalmanAttitude::axeRoll.dernierMesure  = roll;
    remplacerNombre(geo, "pitch", KalmanAttitude::axePitch.angle, 1);
    remplacerNombre(geo, "roll",  KalmanAttitude::axeRoll.angle,  1);
  }



  if (isfinite(yaw) && isfinite(cap)) {
    RecadrageYaw::appliquer(geo, yaw, cap, dt);
  }

  return geo;
}


namespace Module4 {
constexpr int   BROCHE_NTC      = 32;
constexpr float BETA            = 3950.0f;
constexpr float T0_KELVIN       = 298.15f;
constexpr float ADC_MAX         = 4095.0f;
constexpr int   NB_ECHANTILLONS = 16;

constexpr float TEMP_MIN_C = -40.0f;
constexpr float TEMP_MAX_C = 125.0f;


float adcVersCelsius(float adc) {

  if (!(adc > 0.0f) || adc >= ADC_MAX) return NAN;
  float ratio = adc / (ADC_MAX - adc);
  float invT  = logf(ratio) / BETA + 1.0f / T0_KELVIN;
  if (!(invT > 0.0f)) return NAN;
  float celsius = 1.0f / invT - 273.15f;
  if (!isfinite(celsius)) return NAN;
  if (celsius < TEMP_MIN_C || celsius > TEMP_MAX_C) return NAN;
  return celsius;
}
}


static unsigned long module4DernierValideMs = 0;


float lireTemperatureC() {
  long somme   = 0;
  int  valides = 0;
  for (int i = 0; i < Module4::NB_ECHANTILLONS; i++) {
    int brut = analogRead(Module4::BROCHE_NTC);


    if (brut > 0 && brut < (int)Module4::ADC_MAX) { somme += brut; valides++; }
  }

  if (valides < Module4::NB_ECHANTILLONS / 2) return NAN;
  const float t = Module4::adcVersCelsius((float)somme / (float)valides);
  if (isfinite(t)) module4DernierValideMs = millis();
  return t;
}


String nombreOuNull(float v, int decimals = 1) {
  return isfinite(v) ? String(v, decimals) : String("null");
}


String geoOuNull() {
  String geo = lireGeoposition();
  geo.trim();
  if (geo.length() >= 2 && geo.startsWith("{") && geo.endsWith("}")) return geo;
  return "null";
}


constexpr unsigned long PERIODE_ATTITUDE_MS = 20;


static unsigned long attitudeDerniereLectureMs = 0;
static unsigned long attitudeDernierValideMs  = 0;
static String          attitudeGeo             = "null";


static bool            module2DejaRepondu      = false;


unsigned long i2cEchecs = 0;

String lireAttitude() {
  unsigned long maintenant = millis();
  unsigned long dtMs = maintenant - attitudeDerniereLectureMs;
  if (attitudeDerniereLectureMs != 0 && dtMs < PERIODE_ATTITUDE_MS) return attitudeGeo;
  attitudeDerniereLectureMs = maintenant;

  const String brut = geoOuNull();
  if (brut == "null" && module2DejaRepondu) {
    i2cEchecs++;
  }
  attitudeGeo = traiterGeo(brut, dtMs / 1000.0f);
  if (attitudeGeo != "null") {
    module2DejaRepondu     = true;
    attitudeDernierValideMs = maintenant;
  }
  return attitudeGeo;
}


String attitudeCourante() { return attitudeGeo; }


static unsigned long bouclesTotal      = 0;
static unsigned long bouclesFenetre    = 0;
static unsigned long fenetreDebutMs    = 0;
static unsigned long bouclesParSeconde = 0;


void compterBoucle() {
  bouclesTotal++;
  bouclesFenetre++;
  const unsigned long maintenant = millis();
  if (fenetreDebutMs == 0) { fenetreDebutMs = maintenant; return; }
  if (maintenant - fenetreDebutMs >= 1000) {


    const float secondes = (float)(maintenant - fenetreDebutMs) / 1000.0f;
    bouclesParSeconde = (unsigned long)((float)bouclesFenetre / secondes + 0.5f);
    bouclesFenetre = 0;
    fenetreDebutMs = maintenant;
  }
}


unsigned long bouclesParSecondeCourantes() { return bouclesParSeconde; }


unsigned long geoAgeMs() {
  if (attitudeDernierValideMs == 0) return 0xFFFFFFFFUL;
  return millis() - attitudeDernierValideMs;
}


unsigned long i2cEchecsTotal() { return i2cEchecs; }


String modulesActifs(float sonar, const String& geo, float profondeur,
                     float pression, float temperature) {
  String liste = "[";
  bool premier = true;
  auto ajoute = [&liste, &premier](const char* id, bool actif) {
    if (!actif) return;
    if (!premier) liste += ",";
    liste += "\""; liste += id; liste += "\"";
    premier = false;
  };
  ajoute("module1", isfinite(sonar));
  ajoute("module2", geo != "null" && geo.length() >= 2);
  ajoute("module3", isfinite(profondeur) || isfinite(pression));
  ajoute("module4", isfinite(temperature));
  liste += "]";
  return liste;
}


constexpr float SALINITE_MEDITERRANEE = 38.0f;
constexpr float TEMP_REFERENCE_DENSITE = 10.0f;


float densiteEauDeMer(float s, float t) {
  const float t2 = t * t, t3 = t2 * t, t4 = t3 * t, t5 = t4 * t;
  float rho = 999.842594f
            + 6.793952e-2f  * t
            - 9.09529e-3f   * t2
            + 1.001685e-4f  * t3
            - 1.120083e-6f  * t4
            + 6.536332e-9f  * t5;
  rho += s * (0.824493f
            - 4.0899e-3f  * t
            + 7.6438e-5f  * t2
            - 8.2467e-7f  * t3
            + 5.3875e-9f  * t4);
  const float s32 = sqrtf(s) * s;
  rho += s32 * (-5.72466e-3f + 1.0227e-4f * t - 1.6546e-6f * t2);
  rho += 4.8314e-4f * s * s;
  return rho;
}


float densiteCorrigee(float densiteScenario, float tempC) {
  if (!isfinite(densiteScenario) || densiteScenario <= 0.0f) return NAN;
  if (!isfinite(tempC)) return densiteScenario;
  const float rhoT = densiteEauDeMer(SALINITE_MEDITERRANEE, tempC);
  const float rhoRef = densiteEauDeMer(SALINITE_MEDITERRANEE, TEMP_REFERENCE_DENSITE);
  if (!(rhoT > 0.0f) || !(rhoRef > 0.0f)) return densiteScenario;
  return densiteScenario * (rhoT / rhoRef);
}


float profondeurCompenseeM() {
  if (!module3_mesureValide() || !M3::tareValide) return NAN;
  const float rho = densiteCorrigee(M3::densiteKgM3, lireTemperatureC());
  if (!isfinite(rho) || rho <= 0.0f) return NAN;
  float h = (M3::pressionPa - M3::surfacePa) / (rho * M3::G);
  return h < 0.0f ? 0.0f : h;
}

void publierTelemetrie(float distanceCm, const String& geo) {







  const float profondeur   = profondeurCompenseeM();
  const float pression     = lirePressionBar();
  const float temperature  = lireTemperatureC();

  String json = "{";
  json += "\"sonar_cm\":"     + nombreOuNull(distanceCm)          + ",";
  json += "\"geo\":"          + geo                               + ",";
  json += "\"profondeur_m\":" + nombreOuNull(profondeur, 2)       + ",";
  json += "\"pression_bar\":" + nombreOuNull(pression, 3)         + ",";
  json += "\"temp_c\":"       + nombreOuNull(temperature)         + ",";
  json += "\"alarme\":"       + Actions::jsonAlarme()              + ",";
  json += "\"modules_actifs\":" + modulesActifs(distanceCm, geo, profondeur,
                                                pression, temperature);
  json += "}";

  journalPeriodique(json);
  if (mqttEstConnecte()) mqttPublier(MQTT_TOPIC, json.c_str());
}


unsigned long module3AgeMs() {
  if (M3::echantillonMs == 0) return 0xFFFFFFFFUL;
  return millis() - M3::echantillonMs;
}

unsigned long module4AgeMs() {
  if (module4DernierValideMs == 0) return 0xFFFFFFFFUL;
  return millis() - module4DernierValideMs;
}


void publierDiag() {


  auto ageOuMoinsUn = [](unsigned long ms) -> String {
    return (ms == 0xFFFFFFFFUL) ? String("-1") : String(ms);
  };

  String json = "{";
  json += "\"uptime_s\":"      + String(millis() / 1000)                     + ",";
  json += "\"rssi\":"          + String(WiFi.RSSI())                         + ",";
  json += "\"niveau\":"        + String((int)Actions::niveauCourant())       + ",";
  json += "\"rudder_deg\":"    + nombreOuNull(Actions::angleRudderCourant()) + ",";
  json += "\"plongeur_deg\":"  + nombreOuNull(Actions::angleDiveCourant())   + ",";
  json += "\"alert_cm\":"      + nombreOuNull(Actions::seuilAlerte())        + ",";
  json += "\"clear_cm\":"      + nombreOuNull(Actions::seuilClear())         + ",";
  json += "\"sonar_age_ms\":"  + ageOuMoinsUn(Sonar::ageMs())                + ",";
  json += "\"sonar_echecs\":"  + String(Sonar::echecs())                     + ",";
  json += "\"sonar_fiable\":"  + String(Sonar::fiable() ? 1 : 0)             + ",";

  json += "\"geo_age_ms\":"    + ageOuMoinsUn(geoAgeMs())                    + ",";
  json += "\"prof_age_ms\":"   + ageOuMoinsUn(module3AgeMs())                + ",";
  json += "\"temp_age_ms\":"   + ageOuMoinsUn(module4AgeMs())                + ",";

  json += "\"i2c_echecs\":"    + String(i2cEchecsTotal())                + ",";


  json += "\"boucles_s\":"     + String(bouclesParSecondeCourantes());
  json += "}";

  if (mqttEstConnecte()) mqttPublier(MQTT_TOPIC_DIAG, json.c_str());
}


bool extraireNombre(const String& src, const char* cle, float& sortie) {
  String motif = String("\"") + cle + "\"";
  int i = src.indexOf(motif);
  if (i < 0) return false;
  i = src.indexOf(':', i + (int)motif.length());
  if (i < 0) return false;
  int j = i + 1;
  while (j < (int)src.length() && src[j] == ' ') j++;
  int fin = j;
  while (fin < (int)src.length() &&
         (isdigit((int)src[fin]) || src[fin] == '+' || src[fin] == '-' || src[fin] == '.')) fin++;
  if (fin == j) return false;
  sortie = src.substring(j, fin).toFloat();
  return true;
}


bool lireTableauMagCal(const String& msg, float* sortie) {
  int i = msg.indexOf("\"mag_cal\"");
  if (i < 0) return false;
  i = msg.indexOf('[', i);
  if (i < 0) return false;
  i++;
  for (int n = 0; n < CalMag::NB_COEFFS; n++) {
    while (i < (int)msg.length() && msg[i] == ' ') i++;
    int j = i;
    while (j < (int)msg.length() &&
           (isdigit((int)msg[j]) || msg[j] == '+' || msg[j] == '-' ||
            msg[j] == '.' || msg[j] == 'e' || msg[j] == 'E')) j++;
    if (j == i) return false;
    sortie[n] = msg.substring(i, j).toFloat();
    i = j;
    while (i < (int)msg.length() && (msg[i] == ' ' || msg[i] == ',')) i++;
  }
  return true;
}

void onMessageMqtt(char* topic, byte* payload, unsigned int length) {
  String msg;
  msg.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];


  if (String(topic) == MQTT_TOPIC_CMD_M2) {
    if (msg.indexOf("debuter") >= 0 || msg.indexOf("\"cal\":\"start\"") >= 0) {
      CalGuidee::debuter();
    } else if (msg.indexOf("lire") >= 0 ||
               msg.indexOf("coefficients") >= 0) {

      Serial.println("[GUIDED CAL] publishing coefficients");
      publierCoefficients();
    } else if (msg.indexOf("arreter") >= 0 || msg.indexOf("\"cal\":\"stop\"") >= 0) {
      float couverture; int echantillons;
      const float decalage = CalGuidee::terminer(couverture, echantillons);
      if (isfinite(decalage)) {
        appliquerCalGuidee(decalage, couverture, echantillons);
      } else {
        publierCalRefusee("conditions not met (see serial monitor)",
                          couverture, echantillons);
      }
    }
    return;
  }

  if (String(topic) != MQTT_TOPIC_CMD) return;

  float alert = Actions::seuilAlerte();
  float clear = Actions::seuilClear();
  float v;
  if (extraireNombre(msg, "alert_cm", v)) alert = v;
  if (extraireNombre(msg, "clear_cm", v)) clear = v;
  Actions::reglerSeuils(alert, clear);
  Serial.println("[CMD] thresholds -> alert=" + String(alert, 1) +
                 " cm, clear=" + String(clear, 1) + " cm");






  if (msg.indexOf("verbeux") >= 0 || msg.indexOf("verbose") >= 0 ||
      msg.indexOf("minimal") >= 0 || msg.indexOf("\"v\"") >= 0) {


    bool demande = journalVerbeux;
    if (msg.indexOf("minimal") >= 0 ||
        msg.indexOf("\"verbeux\":0") >= 0 || msg.indexOf("\"v\":0") >= 0 ||
        msg.indexOf("verbeux\":false") >= 0) {
      demande = false;
    } else {
      demande = true;
    }
    journalVerbeux = demande;
    Serial.println("[CMD] serial port -> " + String(libelleVerbosite()));
  }



  float coeffs[CalMag::NB_COEFFS];
  if (lireTableauMagCal(msg, coeffs)) {
    if (CalMag::enregistrer(coeffs)) {
      Serial.println("[CMD] magnetic calibration stored in NVS");
    } else {
      Serial.println("[CMD] magnetic calibration REJECTED (invalid values)");
    }
  }
}



bool mqttEstConnecte() {
  if (mqttMutex == NULL) return client.connected();
  if (xSemaphoreTakeRecursive(mqttMutex, pdMS_TO_TICKS(50)) != pdTRUE) return false;
  bool etat = client.connected();
  xSemaphoreGiveRecursive(mqttMutex);
  return etat;
}

bool mqttPublier(const char* topic, const char* payload) {
  if (mqttMutex == NULL) return client.connected() && client.publish(topic, payload);
  if (xSemaphoreTakeRecursive(mqttMutex, pdMS_TO_TICKS(50)) != pdTRUE) return false;
  bool ok = client.connected() && client.publish(topic, payload);
  xSemaphoreGiveRecursive(mqttMutex);
  return ok;
}

void mqttLoop() {
  if (mqttMutex == NULL) {
    if (client.connected()) client.loop();
    return;
  }
  if (xSemaphoreTakeRecursive(mqttMutex, pdMS_TO_TICKS(50)) != pdTRUE) return;
  if (client.connected()) client.loop();
  xSemaphoreGiveRecursive(mqttMutex);
}

// PubSubClient::connect() can block in DNS/TCP/CONNACK. Run only this blocking
// operation in a dedicated task so loopTask can continue feeding its watchdog.
void tacheConnexionMqtt(void*) {
  for (;;) {
    if (WiFi.status() == WL_CONNECTED && !mqttEstConnecte() &&
        millis() - derniereTentative >= delaiReconnexionMqttMs()) {
      if (xSemaphoreTakeRecursive(mqttMutex, portMAX_DELAY) == pdTRUE) {
        if (!client.connected()) connecterMqtt();
        xSemaphoreGiveRecursive(mqttMutex);
      }
    }
    vTaskDelay(pdMS_TO_TICKS(100));
  }
}

void connecterMqtt() {
  Serial.print("Connecting to MQTT at ");
  Serial.print(MQTT_SERVER);
  const String clientId = identifiantClientMqtt();







  mqttSetWill(client, MQTT_TOPIC_ETAT, "{\"en_ligne\":false}", true, 0, 0);

  if (client.connect(clientId.c_str())) {
    Serial.println(" -> OK");

    echecsReconnexion = 0;
    client.subscribe(MQTT_TOPIC_CMD);
    client.subscribe(MQTT_TOPIC_CMD_M2);



    publierEtatEnLigne(true);
  } else {
    Serial.print(" -> failed, code=");
    Serial.println(client.state());
    echecsReconnexion++;
    Serial.println("   next attempt in " +
                   String(delaiReconnexionMqttMs()) + " ms");
  }
  derniereTentative = millis();
}


namespace CalGuidee {

Etat etat = INACTIF;

constexpr unsigned long NB_ECHANTILLONS_MIN = 40;
constexpr float COUVERTURE_MIN_DEG  = 270.0f;
constexpr float VITESSE_MAX_DEG_S   = 10.0f;
constexpr float DUREE_MIN_S         = 2.0f;


constexpr float SAUT_AFFOLE_DEG     = 90.0f;

float     sommeEcart      = 0.0f;
int       nbEchantillons  = 0;
float     cheminParcuDeg  = 0.0f;
float     capPrecedent    = NAN;
float     dernierCap      = NAN;
unsigned long debutMs     = 0;
int       sautsAffoles   = 0;


float ecartCirculaire(float a, float b) {
  float d = a - b;
  while (d >  180.0f) d -= 360.0f;
  while (d < -180.0f) d += 360.0f;
  return d;
}

void debuter() {
  etat = EN_COURS;
  sommeEcart = 0.0f; nbEchantillons = 0; cheminParcuDeg = 0.0f;
  capPrecedent = NAN; dernierCap = NAN; debutMs = millis();
  sautsAffoles = 0;
  Serial.println("[GUIDED CAL] started — rotate slowly through two complete turns");
}


bool accumuler(float cap, float yaw) {
  if (etat != EN_COURS) return false;
  if (debutMs == 0) { debutMs = millis(); capPrecedent = cap; return false; }

  if (isfinite(capPrecedent)) {
    const float diff = fabsf(ecartCirculaire(cap, capPrecedent));
    if (diff > SAUT_AFFOLE_DEG) {
      sautsAffoles++;
      capPrecedent = cap;
      return false;
    }
    cheminParcuDeg += diff;
  }
  capPrecedent = cap;
  dernierCap    = cap;

  sommeEcart += ecartCirculaire(cap, yaw);
  nbEchantillons++;
  return true;
}


float terminer(float& couverture, int& echantillons) {
  couverture   = cheminParcuDeg;
  echantillons = nbEchantillons;
  etat = INACTIF;
  capPrecedent = NAN;
  if (nbEchantillons < (int)NB_ECHANTILLONS_MIN) {
    Serial.println("[GUIDED CAL] rejected: " + String(nbEchantillons) +
                   " sample(s), at least " +
                   String((unsigned long)NB_ECHANTILLONS_MIN));
    return NAN;
  }
  if (cheminParcuDeg < COUVERTURE_MIN_DEG) {
    Serial.println("[GUIDED CAL] rejected: " + String(cheminParcuDeg, 0) +
                   " degrees covered, at least " +
                   String(COUVERTURE_MIN_DEG, 0));
    return NAN;
  }


  const float dureeS = (float)(millis() - debutMs) / 1000.0f;
  if (dureeS < DUREE_MIN_S) {
    Serial.println("[GUIDED CAL] rejected: measurement too short (" +
                   String(dureeS, 1) + " s)");
    return NAN;
  }
  const float vitesse = cheminParcuDeg / dureeS;
  if (vitesse > VITESSE_MAX_DEG_S) {
    Serial.println("[GUIDED CAL] rejected: rotation too fast (" +
                   String(vitesse, 1) + " deg/s average, maximum " +
                   String(VITESSE_MAX_DEG_S, 0) + ")");
    return NAN;
  }


  float decalage = sommeEcart / (float)nbEchantillons;
  while (decalage >  180.0f) decalage -= 360.0f;
  while (decalage < -180.0f) decalage += 360.0f;
  return decalage;
}

bool enCours() { return etat == EN_COURS; }
int  echantillons() { return nbEchantillons; }
float couverture() { return cheminParcuDeg; }
int  sautsIgnores() { return sautsAffoles; }
float dureeMesureS() {
  return (debutMs == 0) ? 0.0f : (float)(millis() - debutMs) / 1000.0f;
}
float vitesseMoyenne() {
  const float d = dureeMesureS();
  return (d > 0.0f) ? cheminParcuDeg / d : 0.0f;
}

}


void appliquerCalGuidee(float decalage, float couverture, int echantillons) {
  const float total = DECLINAISON_TUNIS_DEG + decalage;
  module2_set_declinaison(total);

  Serial.println("[GUIDED CAL] offset " + String(decalage, 2) +
                 " degrees over " + String(echantillons) + " samples, " +
                 String(couverture, 0) + " degrees covered -> declination "
                 "applied " + String(total, 2));

  if (!mqttEstConnecte()) return;
  String json = "{";
  json += "\"statut\":\"ok\"";
  json += ",\"decalage_deg\":"        + String(decalage, 2);
  json += ",\"echantillons\":"        + String(echantillons);
  json += ",\"couverture_deg\":"      + String(couverture, 0);
  json += ",\"declinaison_appliquee_deg\":" + String(total, 2);
  json += ",\"declinaison_geographique_deg\":" + String(DECLINAISON_TUNIS_DEG, 2);
  json += ",\"coefficients\":" + jsonCoefficients();
  json += "}";
  mqttPublier(MQTT_TOPIC_CAL_M2, json.c_str());
}


void publierCalRefusee(const char* raison, float couverture, int echantillons) {
  Serial.println("[GUIDED CAL] " + String(raison));
  if (!mqttEstConnecte()) return;
  String json = "{";
  json += "\"statut\":\"refuse\"";
  json += ",\"raison\":\""          + String(raison) + "\"";
  json += ",\"echantillons\":"       + String(echantillons);
  json += ",\"couverture_deg\":"     + String(couverture, 0);
  json += "}";
  mqttPublier(MQTT_TOPIC_CAL_M2, json.c_str());
}


void tacheCalGuidee(const String& geo) {
  if (!CalGuidee::enCours()) return;
  if (geo == "null" || geo.length() < 2) return;

  float yaw = NAN, cap = NAN;
  extraireNombre(geo, "yaw", yaw);
  extraireNombre(geo, "cap_magnetique", cap);
  if (!isfinite(yaw) || !isfinite(cap)) return;

  CalGuidee::accumuler(cap, yaw);
}


void publierEtatEnLigne(bool enLigne) {
  if (mqttMutex == NULL) {
    if (client.connected()) {
      mqttPublierRetenu(client, MQTT_TOPIC_ETAT,
                        enLigne ? "{\"en_ligne\":true}" : "{\"en_ligne\":false}",
                        true, 0);
    }
    return;
  }
  if (xSemaphoreTakeRecursive(mqttMutex, pdMS_TO_TICKS(50)) != pdTRUE) return;
  if (client.connected()) {
    mqttPublierRetenu(client, MQTT_TOPIC_ETAT,
                      enLigne ? "{\"en_ligne\":true}" : "{\"en_ligne\":false}",
                      true, 0);
  }
  xSemaphoreGiveRecursive(mqttMutex);
}


void superviserWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - derniereTentativeWifi < PERIODE_RECONNEXION_WIFI_MS) return;
  derniereTentativeWifi = millis();
  Serial.println("[WiFi] lost -> retrying");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS, 6);
}


float temperatureModule4() {
  static unsigned long derniereLecture = 0;
  static float cache = NAN;
  if (millis() - derniereLecture >= 200) {
    derniereLecture = millis();
    cache = lireTemperatureC();
  }
  return cache;
}

void setup() {
  Serial.begin(115200);
  Serial.println("\n--- Submarine IoT: start-up ---");

  Sonar::begin();
  Actions::begin();




  pinMode(PIN_LED_STATUT, OUTPUT);
  digitalWrite(PIN_LED_STATUT, LOW);











  Serial.print("Connecting to Wi-Fi");
  WiFi.begin(WIFI_SSID, WIFI_PASS, 6);

  Serial.print(" · gyroscope calibration");
  module2_begin();





  module2_set_declinaison(DECLINAISON_TUNIS_DEG);




  CalMag::restaurer();
  Serial.println(" OK");





  module3_begin();

  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) {
    delay(250);
    Serial.print(".");
  }
  Serial.println(WiFi.status() == WL_CONNECTED ? " OK" : " FAILED");

#ifdef USE_TLS



  espClient.setInsecure();
#endif
  client.setServer(MQTT_SERVER, MQTT_PORT);
  client.setSocketTimeout(2);
  client.setCallback(onMessageMqtt);
  client.setBufferSize(512);

  mqttMutex = xSemaphoreCreateRecursiveMutex();
  if (mqttMutex != NULL) {
    xTaskCreatePinnedToCore(tacheConnexionMqtt, "mqtt_connect", 4096,
                            NULL, 1, NULL, 1);
  }

  // Startup calibration and Wi-Fi wait are complete; protect loopTask now.
  armerChienDeGarde();
}


void gererCommandesModule3() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    switch (c) {
      case 't':
        Serial.println(module3_tarerSurface()
          ? "[M3] manual tare: current pressure = reference"
          : "[M3] tare failed: no valid measurement");
        break;
      case 'r':
        module3_effacerTare();
        Serial.println("[M3] reference cleared (depth = null)");
        break;
      case 's':
        Serial.println(module3_referenceScenario()
          ? "[M3] reference = scenario surface pressure"
          : "[M3] scenario reference failed: invalid measurement");
        break;
      default: break;
    }
  }
}




EtatLed etatLed() {


  if (!Sonar::fiable()) return LED_ERREUR;

  if (WiFi.status() != WL_CONNECTED || !mqttEstConnecte()) return LED_RESEAU;
  return LED_OK;
}

void gererLedStatut() {
  static unsigned long dernierBasculement = 0;
  static bool allumee = false;
  const unsigned long maintenant = millis();

  const EtatLed etat = etatLed();
  if (etat == LED_OK) {
    digitalWrite(PIN_LED_STATUT, HIGH);
    return;
  }
  const unsigned long periode = (etat == LED_ERREUR) ? LED_PERIODE_RAPIDE_MS
                                                     : LED_PERIODE_LENTE_MS;
  if (maintenant - dernierBasculement >= periode) {
    dernierBasculement = maintenant;
    allumee = !allumee;
    digitalWrite(PIN_LED_STATUT, allumee ? HIGH : LOW);
  }
}

void loop() {
  compterBoucle();
  remettreChienDeGarde();
  superviserWifi();
  gererLedStatut();

  mqttLoop();   // non-blocking; reconnect runs in tacheConnexionMqtt


  Sonar::tick(temperatureModule4());
  float distanceCm = Sonar::lireCm();











  String geo = attitudeCourante();
  if (Sonar::depuisPingMs() >= Sonar::DELAI_APRES_PING_MS) {
    geo = lireAttitude();
  }



  tacheCalGuidee(geo);







  Actions::update(distanceCm, lireProfondeurM(),
                  module2_alerte_attitude());
  Actions::publierBipSiNouveau();
  module2_loop();
  module3_tick();
  gererCommandesModule3();

  if (millis() - dernierEnvoi >= PERIODE_ENVOI_MS) {
    dernierEnvoi = millis();
    publierTelemetrie(distanceCm, geo);
    publierDiag();
  }


}
