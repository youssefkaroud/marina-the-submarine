/*
 * Module 2 - MPU6050 attitude and QMC5883L magnetic heading.
 * Provides calibrated pitch, roll, yaw and magnetic heading.
 */

#include "module2.h"
#include "attitude_math.h"
#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <QMC5883LCompass.h>


static Adafruit_MPU6050 mpu;
static bool  mpuOk = false;
static float pitchFilt = 0, rollFilt = 0, yawFilt = 0;
static float gyroBiaisX = 0, gyroBiaisY = 0, gyroBiaisZ = 0;
static bool  calibre = false;
static unsigned long lastMpuMs = 0, lastGoodMpuMs = 0;

static unsigned long dernierYawMs = 0;


static const uint16_t MAG_ZERO_MAX = 10;
static uint16_t magZeroConsecutifs = 0;
static bool     magMort = false;


static QMC5883LCompass mag;
static bool  magOk = false;


static float magBH0 = 0, magBH1 = 0, magBH2 = 0;
static float magC[3][3] = { {1,0,0}, {0,1,0}, {0,0,1} };
static float declinaisonDeg = 0.0f;


static const float SEUIL_ROLL_DEG  = 45.0f;
static const float SEUIL_PITCH_DEG = 30.0f;


void module2_calibrer() {
  if (!mpuOk) return;
  Serial.println("[Module2] Gyroscope calibration (2 s, keep the sensor stationary)...");
  delay(500);

  float sx = 0, sy = 0, sz = 0;
  const int N = 100;
  for (int i = 0; i < N; i++) {
    sensors_event_t a, g, t;
    if (mpu.getEvent(&a, &g, &t)) {
      sx += g.gyro.x; sy += g.gyro.y; sz += g.gyro.z;
    }
    delay(20);
  }
  gyroBiaisX = sx / N; gyroBiaisY = sy / N; gyroBiaisZ = sz / N;
  calibre = true;
  yawFilt = pitchFilt = rollFilt = 0;
  dernierYawMs = 0;
  Serial.print("[Module2] Gyroscope bias: ");
  Serial.print(gyroBiaisX, 4); Serial.print(", ");
  Serial.print(gyroBiaisY, 4); Serial.print(", ");
  Serial.println(gyroBiaisZ, 4);
}


void module2_mag_calibrer(
    float bH0, float bH1, float bH2,
    float C00, float C01, float C02,
    float C10, float C11, float C12,
    float C20, float C21, float C22)
{
  magBH0 = bH0; magBH1 = bH1; magBH2 = bH2;
  magC[0][0]=C00; magC[0][1]=C01; magC[0][2]=C02;
  magC[1][0]=C10; magC[1][1]=C11; magC[1][2]=C12;
  magC[2][0]=C20; magC[2][1]=C21; magC[2][2]=C22;
  Serial.println("[Module2] Magnetometer calibration loaded (hard + soft iron)");
}

void module2_set_declinaison(float d) { declinaisonDeg = d; }


void module2_begin() {
  if (mpuOk) return;

  Wire.begin(21, 22);


  if (!mpu.begin(0x68, &Wire)) {
    Serial.println("[Module2] MPU6050 absent");
    mpuOk = false;
  } else {
    mpu.setAccelerometerRange(MPU6050_RANGE_2_G);
    mpu.setGyroRange(MPU6050_RANGE_250_DEG);
    mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);
    mpuOk = true;
    Serial.println("[Module2] MPU6050 OK");
    module2_calibrer();
  }



  mag.init();

  mag.read();
  int mx = mag.getX();
  int my = mag.getY();
  int mz = mag.getZ();
  if (mx == 0 && my == 0 && mz == 0) {
    Serial.println("[Module2] Magnetometer absent -> cap_magnetique not published");
    magOk = false;
  } else {
    magOk = true;
    Serial.println("[Module2] Magnetometer OK (calibration required)");
  }
}


float module2_cap_magnetique() {
  if (!magOk || magMort) return NAN;

  mag.read();
  float mx = (float)mag.getX();
  float my = (float)mag.getY();
  float mz = (float)mag.getZ();



  if (mx == 0.0f && my == 0.0f && mz == 0.0f) {
    if (++magZeroConsecutifs >= MAG_ZERO_MAX) {
      magMort = true;
      Serial.println("[Module2] Magnetometer unresponsive -> cap_magnetique not published");
      return NAN;
    }
    return NAN;
  }
  magZeroConsecutifs = 0;


  float hx = mx - magBH0;
  float hy = my - magBH1;
  float hz = mz - magBH2;


  float cx = magC[0][0]*hx + magC[0][1]*hy + magC[0][2]*hz;
  float cy = magC[1][0]*hx + magC[1][1]*hy + magC[1][2]*hz;
  float cz = magC[2][0]*hx + magC[2][1]*hy + magC[2][2]*hz;


















  float heading;
  bool attitudeFrais = mpuOk && isfinite(pitchFilt) && isfinite(rollFilt) &&
                       (millis() - lastGoodMpuMs <= 1500);
  if (attitudeFrais) {
    float p = pitchFilt * 0.0174533f;
    float r = rollFilt  * 0.0174533f;
    float sp = sinf(p), cp = cosf(p);
    float sr = sinf(r), cr = cosf(r);
    float xh = cx*cp + cy*sr*sp + cz*cr*sp;
    float yh = cy*cr - cz*sr;
    heading = atan2f(yh, xh) * 57.2958f;
  } else {
    heading = atan2f(cy, cx) * 57.2958f;
  }
  if (heading < 0) heading += 360.0f;


  heading += declinaisonDeg;
  if (heading >= 360.0f) heading -= 360.0f;
  if (heading <    0.0f) heading += 360.0f;

  if (!isfinite(heading)) return NAN;
  return heading;
}


String lireGeoposition() {

  if (!mpuOk && !magOk) return "null";

  unsigned long now = millis();


  if (mpuOk && (now - lastMpuMs >= 20)) {
    lastMpuMs = now;















    float dt = (now - dernierYawMs) / 1000.0f;
    if (dernierYawMs == 0 || dt <= 0.0f || dt > 1.0f) dt = 0.020f;

    dernierYawMs = now;

    sensors_event_t a, g, t;
    if (mpu.getEvent(&a, &g, &t)) {
      float ax = a.acceleration.x, ay = a.acceleration.y, az = a.acceleration.z;
      if (isfinite(ax) && isfinite(ay) && isfinite(az)) {
        float pitch = atan2f(-ax, sqrtf(ay*ay + az*az)) * 57.2958f;
        float roll  = atan2f(ay, az) * 57.2958f;

        float gz = g.gyro.z - gyroBiaisZ;
        if (isfinite(gz)) {
          yawFilt += gz * 57.2958f * dt;
          // Robust wrap even after a large rotation or an unusually long dt.
          yawFilt = module2_wrap_yaw_degrees(yawFilt);
        }


        const float TAU = 0.25f;
        float alpha = dt / (TAU + dt);
        if (alpha > 1.0f) alpha = 1.0f;
        pitchFilt = alpha*pitch + (1.0f-alpha)*pitchFilt;
        rollFilt  = alpha*roll  + (1.0f-alpha)*rollFilt;
        if (isfinite(pitchFilt) && isfinite(rollFilt) && isfinite(yawFilt)) {
          lastGoodMpuMs = now;
        }
      }
    }
  }


  bool mpuDispo = mpuOk && (now - lastGoodMpuMs <= 1500);


  float cap = module2_cap_magnetique();
  bool capDispo = magOk && !magMort && isfinite(cap);


  if (!mpuDispo && !capDispo) return "null";



  String out = "{";
  bool first = true;

  if (mpuDispo) {
    char b[80];
    snprintf(b, sizeof(b),
      "\"pitch\":%.1f,\"roll\":%.1f,\"yaw\":%.1f",
      pitchFilt, rollFilt, yawFilt);
    out += b; first = false;
  }
  if (capDispo) {
    if (!first) out += ",";
    char b[40];
    snprintf(b, sizeof(b), "\"cap_magnetique\":%.1f", cap);
    out += b;
  }
  out += "}";
  return out;
}

void module2_loop() {  }

bool module2_alerte_attitude() {
  if (!mpuOk) return false;
  return (fabsf(rollFilt) > SEUIL_ROLL_DEG) ||
         (fabsf(pitchFilt) > SEUIL_PITCH_DEG);
}
