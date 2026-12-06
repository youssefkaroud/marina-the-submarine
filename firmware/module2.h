/* Module 2 public interface: attitude and magnetic heading. */

#pragma once
#include <Arduino.h>

void   module2_begin();


String lireGeoposition();

void   module2_loop();


void   module2_calibrer();


void   module2_mag_calibrer(
         float bH0, float bH1, float bH2,
         float C00, float C01, float C02,
         float C10, float C11, float C12,
         float C20, float C21, float C22);


float  module2_cap_magnetique();


void   module2_set_declinaison(float declinaison_deg);
bool   module2_alerte_attitude();
