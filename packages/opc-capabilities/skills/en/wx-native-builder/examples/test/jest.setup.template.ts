/**
 * Global Jest setup, run once before each test file (`setupFiles`).
 *
 * Installs the `wx` mock on the global scope so modules that reference `wx`
 * at import time (e.g. the request layer and the stores) resolve cleanly.
 * Per-test isolation (clearing storage / recorded calls) is the job of each
 * suite's `beforeEach` via `resetWxMock()`.
 */

import { installWxMock } from './wx-mock'

installWxMock()
