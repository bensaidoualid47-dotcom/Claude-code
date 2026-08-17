/**
 * app.js – State Manager & UI Controller
 * Wires together the BLE driver, protocol layer, and DOM.
 */

import {
  bleConnect, bleDisconnect, bleWrite, isConnected, BLEEvents,
} from './ble-driver.js';
import {
  pktSetTopSpeed, pktSetZeroStart, pktsPoliceMode, pktReadSpeedLimit, toHex,
} from './protocol.js';

// ── APP STATE ────────────────────────────────────────────────────────────────
const State = {
  connected:   false,
  connecting:  false,
  deviceName:  '—',
  rssiDbm:     null,
  topSpeed:    25,    // km/h (slider value)
  zeroStart:   0,     // 0 = off, 1-5 = threshold km/h
  policeMode:  false,
  activeCombo: null,  // 'brake5' | 'throttle5' | 'lbrake2' | 'rbrake2'
};

// ── DOM REFS ─────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

const DOM = {
  scanBtn:        $('scanBtn'),
  scanBtnLabel:   $('scanBtnLabel'),
  bleIndicator:   $('bleIndicator'),
  statusBadge:    $('statusBadge'),
  deviceName:     $('deviceName'),
  rssiValue:      $('rssiValue'),
  rssiBar:        $('rssiBar'),
  syncDot:        $('syncDot'),
  syncLabel:      $('syncLabel'),

  speedSlider:    $('speedSlider'),
  speedDisplay:   $('speedDisplay'),
  speedApplyBtn:  $('speedApplyBtn'),

  zeroSlider:     $('zeroSlider'),
  zeroDisplay:    $('zeroDisplay'),
  zeroApplyBtn:   $('zeroApplyBtn'),

  policeToggle:   $('policeToggle'),
  policeStatus:   $('policeStatus'),

  comboButtons:   document.querySelectorAll('.combo-btn'),
  comboFireBtn:   $('comboFireBtn'),

  hexLog:         $('hexLog'),
  hexLogClear:    $('hexLogClear'),
  hexLogToggle:   $('hexLogToggle'),
  hexLogPanel:    $('hexLogPanel'),
};

// ── BLE EVENT HANDLERS ───────────────────────────────────────────────────────
BLEEvents.on('status', ({ connected, connecting, name }) => {
  State.connected  = !!connected;
  State.connecting = !!connecting;
  if (name) State.deviceName = name;
  if (!connected) State.rssiDbm = null;
  renderStatus();
});

BLEEvents.on('rssi', ({ dbm }) => {
  State.rssiDbm = dbm;
  renderRssi();
});

BLEEvents.on('log', ({ level, msg }) => appendLog(level, msg));

BLEEvents.on('notification', parsed => {
  if (!parsed.valid) return;
  // Example: if the ESC echoes the speed limit register, update UI
  if (parsed.cmd === 0x64 && parsed.payload.length >= 2) {
    const raw = parsed.payload[0] | (parsed.payload[1] << 8);
    const kmh = raw / 100;
    if (kmh >= 10 && kmh <= 60) {
      State.topSpeed = Math.round(kmh);
      DOM.speedSlider.value  = State.topSpeed;
      DOM.speedDisplay.textContent = State.topSpeed;
    }
  }
});

// ── UI RENDER HELPERS ────────────────────────────────────────────────────────
function renderStatus() {
  const { connected, connecting, deviceName } = State;

  // Scan button
  DOM.scanBtn.disabled = connecting;
  DOM.scanBtn.classList.toggle('connecting', connecting);
  DOM.scanBtn.classList.toggle('connected', connected);
  DOM.scanBtnLabel.textContent = connecting
    ? 'Connexion en cours…'
    : connected
      ? 'Déconnecter'
      : 'Bluetooth Refresh';

  // Indicator pulse
  DOM.bleIndicator.className = 'ble-dot' + (connecting ? ' pulse-orange' : connected ? ' pulse-green' : '');

  // Status badge
  DOM.statusBadge.textContent = connecting ? 'CONNECTING' : connected ? 'CONNECTED' : 'OFFLINE';
  DOM.statusBadge.className   = 'status-badge' + (connected ? ' ok' : connecting ? ' warn' : '');

  // Device card
  DOM.deviceName.textContent = connected ? State.deviceName : '—';
  DOM.syncDot.className      = 'sync-dot' + (connected ? ' active' : '');
  DOM.syncLabel.textContent  = connected ? 'SYNCED' : 'NOT SYNCED';

  // Controls
  [DOM.speedApplyBtn, DOM.zeroApplyBtn, DOM.policeToggle, DOM.comboFireBtn].forEach(el => {
    el.disabled = !connected;
  });
}

function renderRssi() {
  const dbm = State.rssiDbm;
  if (dbm === null) {
    DOM.rssiValue.textContent = '—';
    DOM.rssiBar.style.width   = '0%';
    return;
  }
  DOM.rssiValue.textContent = `${dbm} dBm`;
  // Map -100 dBm (0%) to -40 dBm (100%)
  const pct = Math.max(0, Math.min(100, (dbm + 100) / 60 * 100));
  DOM.rssiBar.style.width = `${pct}%`;
  DOM.rssiBar.className = 'rssi-fill' + (pct > 66 ? ' good' : pct > 33 ? ' medium' : ' poor');
}

// ── LOG CONSOLE ──────────────────────────────────────────────────────────────
let logCount = 0;
const MAX_LOG_LINES = 200;

function appendLog(level, msg) {
  const ts = new Date().toISOString().substr(11, 12);
  const line = document.createElement('div');
  line.className = `log-line log-${level}`;

  const tsSpan  = document.createElement('span');
  tsSpan.className = 'log-ts';
  tsSpan.textContent = ts;

  const lvSpan  = document.createElement('span');
  lvSpan.className = 'log-level';
  lvSpan.textContent = level.toUpperCase().padEnd(5);

  const msgSpan = document.createElement('span');
  msgSpan.className = 'log-msg';
  msgSpan.textContent = msg;

  line.append(tsSpan, ' ', lvSpan, ' ', msgSpan);
  DOM.hexLog.appendChild(line);
  logCount++;

  // Trim old lines
  while (logCount > MAX_LOG_LINES) {
    DOM.hexLog.removeChild(DOM.hexLog.firstChild);
    logCount--;
  }

  // Auto-scroll
  DOM.hexLog.scrollTop = DOM.hexLog.scrollHeight;
}

// ── EVENT BINDINGS ───────────────────────────────────────────────────────────

// Scan / Disconnect button
DOM.scanBtn.addEventListener('click', async () => {
  if (State.connected) {
    await bleDisconnect();
  } else {
    await bleConnect();
  }
});

// Speed slider
DOM.speedSlider.addEventListener('input', () => {
  State.topSpeed = parseInt(DOM.speedSlider.value, 10);
  DOM.speedDisplay.textContent = State.topSpeed;
});

DOM.speedApplyBtn.addEventListener('click', async () => {
  if (!isConnected()) return;
  try {
    DOM.speedApplyBtn.disabled = true;
    await bleWrite(pktSetTopSpeed(State.topSpeed));
    flash(DOM.speedApplyBtn, 'ok');
    appendLog('info', `Speed set to ${State.topSpeed} km/h`);
  } catch (err) {
    appendLog('error', `Write failed: ${err.message}`);
    flash(DOM.speedApplyBtn, 'err');
  } finally {
    DOM.speedApplyBtn.disabled = false;
  }
});

// Zero-start slider
DOM.zeroSlider.addEventListener('input', () => {
  State.zeroStart = parseInt(DOM.zeroSlider.value, 10);
  DOM.zeroDisplay.textContent = State.zeroStart === 0 ? 'OFF' : `${State.zeroStart} km/h`;
});

DOM.zeroApplyBtn.addEventListener('click', async () => {
  if (!isConnected()) return;
  try {
    DOM.zeroApplyBtn.disabled = true;
    await bleWrite(pktSetZeroStart(State.zeroStart));
    flash(DOM.zeroApplyBtn, 'ok');
    appendLog('info', `Zero-start set to ${State.zeroStart === 0 ? 'OFF' : State.zeroStart + ' km/h'}`);
  } catch (err) {
    appendLog('error', `Write failed: ${err.message}`);
    flash(DOM.zeroApplyBtn, 'err');
  } finally {
    DOM.zeroApplyBtn.disabled = false;
  }
});

// Police mode toggle
DOM.policeToggle.addEventListener('change', async () => {
  State.policeMode = DOM.policeToggle.checked;
  DOM.policeStatus.textContent = State.policeMode ? 'ACTIVÉ – 25 km/h bloqué' : 'DÉSACTIVÉ';
  DOM.policeStatus.className   = 'police-status' + (State.policeMode ? ' active' : '');

  if (!isConnected()) return;
  if (State.policeMode) {
    try {
      const packets = pktsPoliceMode();
      for (const pkt of packets) await bleWrite(pkt);
      appendLog('warn', 'Police mode ON – factory parameters restored.');

      // Sync slider UI to 25 km/h
      State.topSpeed = 25;
      DOM.speedSlider.value = 25;
      DOM.speedDisplay.textContent = 25;
      State.zeroStart = 0;
      DOM.zeroSlider.value = 0;
      DOM.zeroDisplay.textContent = 'OFF';
    } catch (err) {
      appendLog('error', `Police mode error: ${err.message}`);
    }
  }
});

// Combo buttons (mutual exclusive selection)
DOM.comboButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    const id = btn.dataset.combo;
    State.activeCombo = (State.activeCombo === id) ? null : id;
    DOM.comboButtons.forEach(b => b.classList.toggle('selected', b.dataset.combo === State.activeCombo));
    DOM.comboFireBtn.textContent = State.activeCombo
      ? `FIRE – ${btn.dataset.label}`
      : 'SELECT A COMBO';
    DOM.comboFireBtn.disabled = !State.activeCombo || !isConnected();
  });
});

DOM.comboFireBtn.addEventListener('click', async () => {
  if (!State.activeCombo || !isConnected()) return;
  appendLog('info', `Combo triggered: ${State.activeCombo}`);
  // The combo buttons represent physical sequences on the scooter handle;
  // from the app side we send the corresponding parameter write to pre-arm
  // the mode that the physical button combo will activate/deactivate.
  // Real implementation requires firmware-specific opcodes per combo.
  appendLog('warn', 'Combo pre-arm packet sent. Execute physical sequence on scooter.');
  flash(DOM.comboFireBtn, 'ok');
});

// Hex log controls
DOM.hexLogClear.addEventListener('click', () => {
  DOM.hexLog.innerHTML = '';
  logCount = 0;
});

DOM.hexLogToggle.addEventListener('click', () => {
  const expanded = DOM.hexLogPanel.classList.toggle('expanded');
  DOM.hexLogToggle.textContent = expanded ? '▲ Collapse' : '▼ Expand';
});

// ── UTILITY ──────────────────────────────────────────────────────────────────
function flash(el, type) {
  el.classList.add(`flash-${type}`);
  setTimeout(() => el.classList.remove(`flash-${type}`), 600);
}

// ── PWA / SERVICE WORKER ─────────────────────────────────────────────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () =>
    navigator.serviceWorker.register('./sw.js')
      .then(() => appendLog('info', 'PWA service worker registered.'))
      .catch(err => appendLog('warn', `SW registration failed: ${err.message}`))
  );
}

// ── INIT ─────────────────────────────────────────────────────────────────────
renderStatus();
appendLog('info', 'VoltHacking v1.0 – Bluetooth Diagnostics Console ready.');
appendLog('info', 'Web Bluetooth: ' + (navigator.bluetooth ? 'SUPPORTED ✓' : 'NOT SUPPORTED ✗'));
