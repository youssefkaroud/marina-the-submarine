/*
 * Module 3 - M3-CaptoProf pressure and depth.
 * Reads the ADS1115-compatible converter over I2C and converts pressure into
 * hydrostatic depth using the active surface reference and water density.
 */

#pragma once
#include <Arduino.h>
#include <Wire.h>
#include <math.h>
#include "config_module3.h"


namespace M3 {

constexpr uint8_t ADDR = 0x48, REG_CONV = 0, REG_CONFIG = 1;

constexpr uint8_t REG_DENSITE = 2, REG_SURFACE = 3;

constexpr float G = 9.80665f;

constexpr uint32_t STALE_MS = 1500, TIMEOUT_MS = 100, RETRY_MS = 1000;

constexpr uint16_t CONFIG = 0x8583;

bool enCours = false, echantillonValide = false, tareValide = false, referenceAuto = false;
uint32_t lanceMs = 0, echantillonMs = 0, prochainEssai = 0;
float pressionPa = NAN, surfacePa = NAN, densiteKgM3 = NAN, surfaceScenarioPa = NAN;


bool ecrireReg(uint8_t reg, uint16_t valeur) {
  Wire.beginTransmission(ADDR);
  Wire.write(reg); Wire.write(uint8_t(valeur >> 8)); Wire.write(uint8_t(valeur));
  return Wire.endTransmission() == 0;
}


bool lireReg(uint8_t reg, uint16_t &valeur) {
  Wire.beginTransmission(ADDR); Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(ADDR, uint8_t(2)) != 2) return false;
  int a = Wire.read(), b = Wire.read();
  if (a < 0 || b < 0) return false;
  valeur = (uint16_t(a) << 8) | uint16_t(b);
  return true;
}


void invalider(uint32_t maintenant) {
  enCours = false; echantillonValide = false; pressionPa = NAN;
  tareValide = false; surfacePa = NAN;
  prochainEssai = maintenant + RETRY_MS;
}


bool etalonnageValide() {
  return M3_ETALONNAGE_VALIDE && isfinite(M3_P_REF_PA) &&
      M3_P_REF_PA >= 20000.0f && M3_P_REF_PA <= 3400000.0f &&
      isfinite(M3_COUNTS_REF) && M3_COUNTS_REF > -32768.0f &&
      M3_COUNTS_REF < 32767.0f && isfinite(M3_COUNTS_PAR_PA) &&
      M3_COUNTS_PAR_PA > 0.0f;
}
}


void module3_begin() {
#if M3_INIT_WIRE
  Wire.begin(21, 22);
#endif
  M3::enCours = false; M3::echantillonValide = false;


  M3::tareValide = false; M3::referenceAuto = true;
  M3::pressionPa = NAN; M3::surfacePa = NAN;
  M3::densiteKgM3 = NAN; M3::surfaceScenarioPa = NAN;
  M3::prochainEssai = millis();
}


void module3_tick() {
  using namespace M3;
  uint32_t now = millis();
  if (!etalonnageValide()) { echantillonValide = false; return; }
  if (echantillonValide && uint32_t(now - echantillonMs) > STALE_MS) {


    echantillonValide = false; tareValide = false; surfacePa = NAN;
  }
  if (!enCours) {
    if (int32_t(now - prochainEssai) < 0) return;
    if (!ecrireReg(REG_CONFIG, CONFIG)) { invalider(now); return; }
    enCours = true; lanceMs = now; return;
  }


  if (uint32_t(now - lanceMs) > TIMEOUT_MS) { invalider(now); return; }

  if (uint32_t(now - lanceMs) < 9) return;
  uint16_t statut;
  if (!lireReg(REG_CONFIG, statut)) { invalider(now); return; }
  if (!(statut & 0x8000)) return;

  if ((statut & 0x7fff) != (CONFIG & 0x7fff)) { invalider(now); return; }


  uint16_t brut, rho, surfaceQ;
  if (!lireReg(REG_CONV, brut) || !lireReg(REG_DENSITE, rho) ||
      !lireReg(REG_SURFACE, surfaceQ) || rho < 950 || rho > 1100 ||
      surfaceQ < 3600 || surfaceQ > 4400) { invalider(now); return; }


  int16_t coups = int16_t(brut);
  float pa = M3_P_REF_PA + (float(coups) - M3_COUNTS_REF) / M3_COUNTS_PAR_PA;
  if (coups == 32767 || coups == -32768 || !isfinite(pa) ||
      pa < 20000.0f || pa > 3400000.0f) { invalider(now); return; }
  pressionPa = pa; densiteKgM3 = float(rho); surfaceScenarioPa = float(surfaceQ) * 25.0f;
  if (referenceAuto) { surfacePa = surfaceScenarioPa; tareValide = true; }
  echantillonMs = now; echantillonValide = true;
  enCours = false; prochainEssai = now + 100;
}


bool module3_mesureValide() {
  if (M3::echantillonValide &&
      uint32_t(millis() - M3::echantillonMs) > M3::STALE_MS) {
    M3::echantillonValide = false;
    M3::tareValide = false;
    M3::surfacePa = NAN;
  }
  return M3::echantillonValide;
}


bool module3_tarerSurface() {
  if (!module3_mesureValide()) return false;
  M3::surfacePa = M3::pressionPa; M3::tareValide = true; M3::referenceAuto = false; return true;
}

void module3_effacerTare() { M3::surfacePa = NAN; M3::tareValide = false; M3::referenceAuto = false; }

bool module3_referenceScenario() {
  if (!module3_mesureValide()) return false;
  M3::referenceAuto = true; M3::tareValide = true; M3::surfacePa = M3::surfaceScenarioPa;
  return true;
}

float lirePressionBar() {
  return module3_mesureValide() ? M3::pressionPa / 100000.0f : NAN;
}

float lireProfondeurM() {
  if (!module3_mesureValide() || !M3::tareValide) return NAN;
  float h = (M3::pressionPa - M3::surfacePa) / (M3::densiteKgM3 * M3::G);
  return h < 0.0f ? 0.0f : h;
}
