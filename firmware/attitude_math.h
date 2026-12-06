/* Pure attitude helpers, kept independent of Arduino for host regression tests. */
#pragma once
#include <math.h>

static inline float module2_wrap_yaw_degrees(float yaw) {
  if (!isfinite(yaw) || fabsf(yaw) <= 180.0f) return yaw;
  yaw = fmodf(yaw + 180.0f, 360.0f);
  if (yaw < 0.0f) yaw += 360.0f;
  return yaw - 180.0f;
}
