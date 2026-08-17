/**
 * protocol.js – BLE Protocol / Payload Builder
 *
 * HOW TO ADAPT AFTER A WIRESHARK / HCI SNOOP LOG CAPTURE:
 * ─────────────────────────────────────────────────────────
 * 1. Enable HCI Snoop on Android:  Developer options → Bluetooth HCI snoop log.
 *    On Linux use: sudo btmon -w /tmp/hci.log  then open in Wireshark.
 *
 * 2. Filter on "ATT" protocol in Wireshark.  Look for:
 *    • "Handle Value Notification" (device → phone) – this is your READ_NOTIFY char.
 *    • "Write Request" / "Write Command" (phone → device) – WRITE char.
 *
 * 3. From the handle, resolve the UUID via "Read By Type Request / Response" frames.
 *
 * 4. Copy the UUIDs below into BLE_CONFIG.
 *
 * 5. Inspect the raw payload bytes to reverse-engineer opcodes.
 *    Ninebot/Navee typically use: [0x55, 0xAA, len, src, dst, cmd, ...data, crc_lo, crc_hi]
 *    Xiaomi M365 uses:            [0x55, 0xAA, len, addr, cmd, ...data, crc_lo, crc_hi]
 */

// ── CONFIG ──────────────────────────────────────────────────────────────────
export const BLE_CONFIG = {
  // Replace with UUIDs discovered via HCI snoop / Wireshark
  // Common Ninebot service UUIDs (may vary per firmware):
  SERVICE_UUID:         '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // NUS-like Nordic UART
  WRITE_CHAR_UUID:      '6e400002-b5a3-f393-e0a9-e50e24dcca9e', // RX char (phone → device)
  NOTIFY_CHAR_UUID:     '6e400003-b5a3-f393-e0a9-e50e24dcca9e', // TX char (device → phone)

  // Device name prefixes to scan for (customize for your scooter)
  NAME_PREFIXES: ['Navee', 'Ninebot', 'N', 'YYD', 'ST', 'Mi Scooter'],

  // Packet framing constants (Ninebot/Navee style)
  HEADER:  [0x55, 0xAA],
  SRC_APP: 0x3E,   // Source = mobile app
  DST_ESC: 0x20,   // Destination = ESC (Electronic Speed Controller)
  DST_BMS: 0x25,   // Destination = BMS (Battery Management System)
};

// ── OPCODES ─────────────────────────────────────────────────────────────────
// These are EXAMPLES based on known Ninebot Gen2 / Navee reverse-engineering.
// Verify against your own capture before flashing to a real scooter.
export const OPCODES = {
  // READ commands (0x01 prefix = read register)
  READ_SPEED_LIMIT:   0x64,   // ESC register: current speed limit
  READ_ZERO_START:    0x65,   // ESC register: zero-start threshold
  READ_BATTERY:       0x22,   // BMS: battery percentage
  READ_ODOMETER:      0x29,   // ESC: total mileage

  // WRITE commands (0x03 prefix = write register)
  WRITE_SPEED_LIMIT:  0x64,   // Same register, write with 0x03 cmd byte
  WRITE_ZERO_START:   0x65,
  WRITE_POLICE_MODE:  0x7B,   // Restore factory parameters

  // Authentication
  AUTH_INIT:          0x5B,
  AUTH_RESPONSE:      0x5C,
};

// ── CRC16 ────────────────────────────────────────────────────────────────────
// Ninebot uses CRC-16/CCITT-FALSE variant
export function crc16(buf) {
  let crc = 0xFFFF;
  for (const byte of buf) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xFFFF;
    }
  }
  return crc;
}

// ── PACKET BUILDER ───────────────────────────────────────────────────────────
/**
 * Builds a Ninebot-style binary frame:
 * [0x55][0xAA][len][src][dst][cmd][...payload][crc_lo][crc_hi]
 *
 * @param {number}   cmd       Opcode byte (see OPCODES above)
 * @param {number[]} payload   Data bytes (may be empty for read commands)
 * @param {number}   dst       Destination address (ESC or BMS)
 * @param {boolean}  isWrite   true = write (0x03), false = read (0x01)
 */
export function buildPacket(cmd, payload = [], dst = BLE_CONFIG.DST_ESC, isWrite = false) {
  const cmdByte = isWrite ? 0x03 : 0x01;
  const inner = [BLE_CONFIG.SRC_APP, dst, cmdByte, cmd, ...payload];
  const len = inner.length;
  const frame = [len, ...inner];
  const checksum = crc16(frame);
  return new Uint8Array([
    ...BLE_CONFIG.HEADER,
    ...frame,
    checksum & 0xFF,
    (checksum >> 8) & 0xFF,
  ]);
}

// ── SPECIFIC COMMAND BUILDERS ────────────────────────────────────────────────

/** Read current speed limit from ESC */
export function pktReadSpeedLimit() {
  return buildPacket(OPCODES.READ_SPEED_LIMIT, [0x02, 0x00], BLE_CONFIG.DST_ESC, false);
}

/**
 * Set maximum speed.
 * @param {number} speedKmh  Target speed in km/h (integer, typically 25–45)
 *
 * ⚠ The ESC usually stores speed as raw RPM or in units of 0.1 km/h.
 *   For Navee ST3: value = speedKmh * 100 (stored as little-endian uint16).
 *   Adjust the multiplier after verifying against your HCI capture.
 */
export function pktSetTopSpeed(speedKmh) {
  const raw = Math.round(speedKmh * 100); // unit: 0.01 km/h
  const lo = raw & 0xFF;
  const hi = (raw >> 8) & 0xFF;
  return buildPacket(OPCODES.WRITE_SPEED_LIMIT, [lo, hi], BLE_CONFIG.DST_ESC, true);
}

/**
 * Zero-start threshold.
 * @param {number} threshKmh  0 = full zero-start disabled, 1-5 = kick speed in km/h
 *
 * When set to 0 the rider must push the scooter to ~4 km/h before the motor engages.
 * When set to 1-5 the motor will engage from a dead stop up to that speed threshold.
 */
export function pktSetZeroStart(threshKmh) {
  const raw = Math.max(0, Math.min(5, Math.round(threshKmh)));
  // 0 = disabled, 1-5 = threshold in km/h (exact encoding varies per FW)
  return buildPacket(OPCODES.WRITE_ZERO_START, [raw, 0x00], BLE_CONFIG.DST_ESC, true);
}

/**
 * Police / Compliance mode – restores factory speed limit (25 km/h) and
 * locks the scooter into the original EU speed cap.
 * Sends two packets: reset speed + disable zero-start.
 */
export function pktsPoliceMode() {
  return [
    pktSetTopSpeed(25),
    pktSetZeroStart(0),
  ];
}

// ── RESPONSE PARSER ──────────────────────────────────────────────────────────
/**
 * Parse an incoming notification frame.
 * Returns { valid, cmd, payload, raw } or null on framing error.
 */
export function parseResponse(dataView) {
  const buf = new Uint8Array(dataView.buffer);
  if (buf.length < 6) return { valid: false, raw: buf, error: 'too short' };

  const [h0, h1, len, src, dst, cmd, ...rest] = buf;
  if (h0 !== 0x55 || h1 !== 0xAA) return { valid: false, raw: buf, error: 'bad header' };

  const payloadEnd = rest.length - 2;
  const payload = rest.slice(0, payloadEnd);
  const rxCrc = rest[payloadEnd] | (rest[payloadEnd + 1] << 8);
  const calcCrc = crc16([len, src, dst, cmd, ...payload]);

  return {
    valid: rxCrc === calcCrc,
    src, dst, cmd,
    payload: new Uint8Array(payload),
    crcOk: rxCrc === calcCrc,
    raw: buf,
  };
}

// ── HEX UTILITIES ────────────────────────────────────────────────────────────
export function toHex(uint8arr) {
  return Array.from(uint8arr).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}
