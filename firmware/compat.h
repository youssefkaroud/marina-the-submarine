#pragma once

#include <Arduino.h>

// Compatibility helpers are kept outside the .ino so the Arduino prototype
// generator does not rewrite template declarations.
template <typename W>
auto macAddressChaine(W& w, int) -> decltype(w.macAddress()) {
  return w.macAddress();
}
template <typename W>
String macAddressChaine(W&, long) { return String(); }

template <typename Client>
auto mqttSetWill(Client& c, const char* topic, const char* payload,
                 bool retained, int qos, int)
    -> decltype(c.setWill(topic, payload, retained, qos)) {
  c.setWill(topic, payload, retained, qos);
  return true;
}
template <typename Client>
bool mqttSetWill(Client&, const char*, const char*, bool, int, long) {
  return false;
}

template <typename Client>
auto mqttPublierRetenu(Client& c, const char* topic, const char* payload,
                       bool retained, int)
    -> decltype(c.publish(topic, payload, retained)) {
  return c.publish(topic, payload, retained);
}
template <typename Client>
bool mqttPublierRetenu(Client& c, const char* topic, const char* payload,
                       bool, long) {
  return c.publish(topic, payload);
}
