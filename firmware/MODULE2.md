# Module 2 — attitude and magnetic heading

Module 2 combines an MPU6050 and a QMC5883L on the shared I²C bus. It provides pitch, roll, yaw and, when the magnetometer is available and calibrated, magnetic heading.

## MPU6050 configuration

| Parameter | Value |
|---|---|
| I²C address | `0x68` |
| Accelerometer range | ±2 g |
| Gyroscope range | ±250 °/s |
| Internal low-pass filter | 21 Hz |
| Update period | 20 ms |

At startup, the firmware estimates gyroscope bias from 100 samples. The sensor must remain stationary for about 2.5 seconds. The bias is subtracted from later angular-rate readings.

Pitch and roll are calculated from the accelerometer and filtered. Yaw is integrated from the gyroscope. A valid reading refreshes the module freshness timestamp; stale readings are not presented as current.

## QMC5883L configuration

| Parameter | Value |
|---|---|
| I²C address | `0x0D` |
| Measurement | Three-axis magnetic field |
| Hard-iron correction | Three offsets |
| Soft-iron correction | 3 × 3 matrix |
| Local declination | +3.3° for Tunis |

The magnetic vector is projected into the horizontal plane using the measured pitch and roll before the heading is calculated. Calibration coefficients are stored in NVS with a checksum and can be loaded after a restart.

Ten consecutive all-zero magnetic readings declare the sensor unavailable. The firmware then omits `cap_magnetique` instead of publishing a false zero heading.

## Wokwi limitation

The supplied Wokwi diagram does not simulate the QMC5883L. The startup message:

```text
[Module2] Magnetometer absent -> cap_magnetique not published
```

is therefore expected. Pitch, roll and yaw still come from the simulated MPU6050.

## Public interface

```cpp
void module2_begin();
String lireGeoposition();
void module2_loop();
bool module2_alerte_attitude();
void module2_calibrer();
void module2_mag_calibrer(float bH0, float bH1, float bH2,
                         float C00, float C01, float C02,
                         float C10, float C11, float C12,
                         float C20, float C21, float C22);
float module2_cap_magnetique();
void module2_set_declinaison(float declinaison_deg);
```

The French function names are kept for compatibility with the original module interface.

## Calibration procedure

1. Mount the sensor in its final position.
2. Power the vehicle with the propellers and high-current actuators off if possible.
3. Rotate the vehicle slowly through several orientations.
4. Apply the measured hard-iron and soft-iron coefficients, or use the guided declination procedure.
5. Repeat the calibration after changing the mounting, nearby steel parts or power wiring.

## Important limits

Magnetic heading is easily distorted by motors, servos, steel fasteners and power cables. It should be treated as a relative heading aid unless it has been calibrated in the final assembly. The physical basin test must include a heading check against a known reference.
