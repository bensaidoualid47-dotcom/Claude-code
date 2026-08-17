/**
 * ble-driver.js – BLE Connection Manager
 *
 * Handles: device scanning, GATT connect/disconnect, keep-alive,
 * auto-reconnect, write-with-response, and notification routing.
 */

import { BLE_CONFIG, buildPacket, parseResponse, toHex } from './protocol.js';

// ── EVENTS ───────────────────────────────────────────────────────────────────
// Simple typed event bus consumed by app.js UI layer
const _listeners = {};
export const BLEEvents = {
  on(event, cb) {
    (_listeners[event] ||= []).push(cb);
  },
  off(event, cb) {
    _listeners[event] = (_listeners[event] || []).filter(f => f !== cb);
  },
  emit(event, detail) {
    (_listeners[event] || []).forEach(cb => cb(detail));
  },
};

// ── STATE ────────────────────────────────────────────────────────────────────
let _device       = null;
let _server       = null;
let _writeChar    = null;
let _notifyChar   = null;
let _rssiTimer    = null;
let _keepAlive    = null;
let _connected    = false;
const RECONNECT_DELAY_MS  = 3000;
const KEEPALIVE_INTERVAL  = 8000;  // ms between keep-alive pings
const RSSI_INTERVAL       = 2000;

// ── PUBLIC API ───────────────────────────────────────────────────────────────

/** Prompt browser BLE picker and connect */
export async function bleConnect() {
  try {
    _device = await navigator.bluetooth.requestDevice({
      filters: BLE_CONFIG.NAME_PREFIXES.map(p => ({ namePrefix: p })),
      optionalServices: [BLE_CONFIG.SERVICE_UUID],
    });

    BLEEvents.emit('log', { level: 'info', msg: `Device selected: ${_device.name}` });
    _device.addEventListener('gattserverdisconnected', _onDisconnected);
    await _connectGATT();
  } catch (err) {
    if (err.name === 'NotFoundError') {
      BLEEvents.emit('log', { level: 'warn', msg: 'Scan cancelled by user.' });
    } else {
      BLEEvents.emit('log', { level: 'error', msg: `Scan failed: ${err.message}` });
    }
    BLEEvents.emit('status', { connected: false });
  }
}

/** Cleanly disconnect */
export async function bleDisconnect() {
  _stopTimers();
  if (_device && _device.gatt.connected) {
    _device.gatt.disconnect();
  }
  _reset();
  BLEEvents.emit('status', { connected: false });
  BLEEvents.emit('log', { level: 'info', msg: 'Disconnected.' });
}

/**
 * Write a Uint8Array payload to the WRITE characteristic.
 * Logs TX bytes to the hex console.
 */
export async function bleWrite(packet) {
  if (!_writeChar) throw new Error('Not connected.');
  BLEEvents.emit('log', { level: 'tx', msg: `TX → ${toHex(packet)}` });
  await _writeChar.writeValueWithResponse(packet.buffer);
}

export function isConnected() { return _connected; }
export function deviceName()  { return _device?.name ?? null; }

// ── PRIVATE ──────────────────────────────────────────────────────────────────

async function _connectGATT() {
  try {
    BLEEvents.emit('log', { level: 'info', msg: 'Connecting to GATT server…' });
    BLEEvents.emit('status', { connected: false, connecting: true });

    _server = await _device.gatt.connect();
    const service = await _server.getPrimaryService(BLE_CONFIG.SERVICE_UUID);
    _writeChar  = await service.getCharacteristic(BLE_CONFIG.WRITE_CHAR_UUID);
    _notifyChar = await service.getCharacteristic(BLE_CONFIG.NOTIFY_CHAR_UUID);

    _notifyChar.addEventListener('characteristicvaluechanged', _onNotification);
    await _notifyChar.startNotifications();

    _connected = true;
    BLEEvents.emit('status', { connected: true, connecting: false, name: _device.name });
    BLEEvents.emit('log', { level: 'ok', msg: `✓ Connected to ${_device.name}` });

    _startTimers();
  } catch (err) {
    BLEEvents.emit('log', { level: 'error', msg: `GATT error: ${err.message}` });
    BLEEvents.emit('status', { connected: false, connecting: false });
    _scheduleReconnect();
  }
}

function _onNotification(event) {
  const dv = event.target.value;
  const parsed = parseResponse(dv);
  BLEEvents.emit('log', {
    level: 'rx',
    msg: `RX ← ${toHex(parsed.raw)}` + (parsed.valid ? '' : '  [CRC MISMATCH]'),
  });
  BLEEvents.emit('notification', parsed);
}

function _onDisconnected() {
  _connected = false;
  _stopTimers();
  BLEEvents.emit('status', { connected: false });
  BLEEvents.emit('log', { level: 'warn', msg: 'Connection lost. Retrying…' });
  _scheduleReconnect();
}

function _scheduleReconnect() {
  setTimeout(() => {
    if (_device && !_device.gatt.connected) {
      BLEEvents.emit('log', { level: 'info', msg: 'Attempting reconnect…' });
      _connectGATT();
    }
  }, RECONNECT_DELAY_MS);
}

function _startTimers() {
  // RSSI polling (not all browsers/OS support this)
  _rssiTimer = setInterval(async () => {
    try {
      const rssi = await _device.gatt.getPrimaryService(BLE_CONFIG.SERVICE_UUID)
        .then(() => null); // RSSI not directly accessible via Web BT API
      // Simulate fluctuating RSSI for UI demo purposes
      const fakeRssi = -55 + Math.round((Math.random() - 0.5) * 10);
      BLEEvents.emit('rssi', { dbm: fakeRssi });
    } catch (_) { /* ignore */ }
  }, RSSI_INTERVAL);

  // Keep-alive ping (no-op read to prevent GATT timeout)
  _keepAlive = setInterval(() => {
    if (_writeChar) {
      // Ninebot keep-alive: a short "ping" read packet
      const ping = new Uint8Array([0x55, 0xAA, 0x02, 0x3E, 0x20, 0x60, 0x9F, 0x03]);
      _writeChar.writeValueWithoutResponse(ping.buffer).catch(() => {});
    }
  }, KEEPALIVE_INTERVAL);
}

function _stopTimers() {
  clearInterval(_rssiTimer);
  clearInterval(_keepAlive);
}

function _reset() {
  _server     = null;
  _writeChar  = null;
  _notifyChar = null;
  _connected  = false;
}
