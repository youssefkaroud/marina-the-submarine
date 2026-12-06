/* Wokwi custom chip model for the M3-CaptoProf pressure sensor. */

#include "wokwi-api.h"
#include <stdlib.h>
#include <math.h>
#include <stdint.h>
#include <stdbool.h>

#define I2C_ADDRESS 0x48u
#define CONFIG_SUPPORTED 0x8583u
#define CONVERSION_TIME_US 8000u

typedef struct {
  uint32_t profondeur_attr, vitesse_attr, densite_attr, surface_attr, timer;
  uint8_t pointer, write_index, read_index, first_byte;
  uint16_t config, conversion, prochain_resultat;
  uint16_t densite, surface_quarts_hpa, prochaine_densite, prochaine_surface;
  bool occupe, modele_initialise;
  double immersion_m, pression_membrane_pa;
  uint64_t precedent_ns;
} chip_state_t;


static int16_t chaine_capteur(chip_state_t *s, uint16_t *densite, uint16_t *surface_qhpa) {
  float cible = attr_read_float(s->profondeur_attr);
  float vitesse = attr_read_float(s->vitesse_attr);
  uint32_t rho = attr_read(s->densite_attr);
  float surface_hpa = attr_read_float(s->surface_attr);
  uint64_t maintenant = get_sim_nanos();
  double dt = (double)(maintenant - s->precedent_ns) / 1e9;
  s->precedent_ns = maintenant;
  if (!isfinite(cible) || cible < 0 || cible > 300 || !isfinite(vitesse) ||
      vitesse < 0 || vitesse > 20 || rho < 950 || rho > 1100 ||
      !isfinite(surface_hpa) || surface_hpa < 900 || surface_hpa > 1100) return 32767;

  uint16_t surface_q = (uint16_t)floor((double)surface_hpa * 4.0 + 0.5);
  *densite = (uint16_t)rho; *surface_qhpa = surface_q;
  if (vitesse == 0.0f) s->immersion_m = cible;
  else {
    double limite = vitesse * dt;
    double delta = cible - s->immersion_m;
    if (delta > limite) delta = limite;
    if (delta < -limite) delta = -limite;
    s->immersion_m += delta;
  }
  const double pression = (double)surface_q * 25.0 + (double)rho * 9.80665 * s->immersion_m;

  if (!s->modele_initialise) { s->pression_membrane_pa = pression; s->modele_initialise = true; }
  else s->pression_membrane_pa += (pression - s->pression_membrane_pa) * (1.0 - exp(-dt / 0.10));

  const double a = 0.005, t = 0.00070, E = 193e9, nu = 0.30;
  const double facteur = 3.0 * a*a*a*a * (1.0-nu*nu) / (16.0*E*t*t*t);
  const double fleche = facteur * s->pression_membrane_pa;

  const double facteur_reference = 3.0 * 0.005*0.005*0.005*0.005 * (1.0-0.30*0.30)
                                 / (16.0*193e9*0.00070*0.00070*0.00070);

  const double deformation = 20e-6 * fleche / (facteur_reference * 100000.0);
  const double v_pont = 3.3 * 2.0 * deformation;
  const double v_adc = (0.0600 / 0.0001320) * v_pont;
  double coups = v_adc / 0.0000625;
  if (!isfinite(coups) || coups >= 32767.0) return 32767;
  if (coups <= -32768.0) return -32768;
  return (int16_t)(coups >= 0 ? floor(coups + 0.5) : ceil(coups - 0.5));
}

static void conversion_terminee(void *user_data) {
  chip_state_t *s = user_data;
  if (s->occupe) {

    s->conversion = s->prochain_resultat;
    s->densite = s->prochaine_densite; s->surface_quarts_hpa = s->prochaine_surface;
    s->occupe = false; s->config |= 0x8000u;
  }
}
static bool i2c_connect_cb(void *user_data, uint32_t address, bool read) {
  chip_state_t *s = user_data;
  if (address != I2C_ADDRESS) return false;
  if (read) s->read_index = 0; else s->write_index = 0;
  return true;
}
static bool i2c_write_cb(void *user_data, uint8_t data) {
  chip_state_t *s = user_data;
  if (s->write_index == 0u) {
    if (data > 3u) return false;
    s->pointer = data; s->write_index = 1; return true;
  }
  if (s->pointer != 1u) return false;
  if (s->write_index == 1u) { s->first_byte = data; s->write_index = 2; return true; }
  if (s->write_index != 2u) return false;
  uint16_t demande = (uint16_t)(((uint16_t)s->first_byte << 8) | data);
  s->write_index = 3;
  if (demande != CONFIG_SUPPORTED) return false;
  if (s->occupe) return true;
  s->config = (uint16_t)(demande & 0x7fffu); s->occupe = true;
  s->prochain_resultat = (uint16_t)chaine_capteur(s, &s->prochaine_densite, &s->prochaine_surface);
  timer_start(s->timer, CONVERSION_TIME_US, false);
  return true;
}
static uint8_t i2c_read_cb(void *user_data) {
  chip_state_t *s = user_data;
  uint16_t registre;
  if (s->pointer == 0u) registre = s->conversion;
  else if (s->pointer == 1u) registre = s->config;
  else if (s->pointer == 2u) registre = s->densite;
  else registre = s->surface_quarts_hpa;
  uint8_t resultat = (s->read_index % 2u == 0u) ? (uint8_t)(registre >> 8) : (uint8_t)registre;
  s->read_index++; return resultat;
}
void chip_init(void) {
  chip_state_t *s = calloc(1, sizeof(*s));
  if (!s) return;
  s->profondeur_attr = attr_init_float("profondeurSimuleeM", 0.0f);
  s->vitesse_attr = attr_init_float("vitesseMps", 0.0f);
  s->densite_attr = attr_init("densiteKgM3", 1025);
  s->surface_attr = attr_init_float("pressionSurfaceHpa", 1013.25f);
  s->immersion_m = attr_read_float(s->profondeur_attr);
  s->precedent_ns = get_sim_nanos();
  s->config = CONFIG_SUPPORTED;
  const timer_config_t timer_config = { .callback = conversion_terminee, .user_data = s };
  s->timer = timer_init(&timer_config);
  const i2c_config_t i2c_config = {
    .address = I2C_ADDRESS,
    .scl = pin_init("SCL", INPUT_PULLUP), .sda = pin_init("SDA", INPUT_PULLUP),
    .connect = i2c_connect_cb, .read = i2c_read_cb, .write = i2c_write_cb,
    .disconnect = NULL, .user_data = s,
  };
  i2c_init(&i2c_config);
}
