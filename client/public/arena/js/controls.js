/**
 * Multi-source control model shared by touch buttons, keyboard and tests.
 * Sources are strings ("KeyA", "pointer:17"); the same control can be held by
 * several sources without one release cancelling another.
 */
export const CONTROL_NAMES = ['left', 'right', 'throttle', 'brake', 'drift'];

export class ControlModel {
  constructor() {
    this.held = { left: new Set(), right: new Set(), throttle: new Set(), brake: new Set(), drift: new Set() };
    this.autoThrottle = true;
  }

  set(control, source, down) {
    if (!this.held[control] || !source) return;
    if (down) this.held[control].add(source);
    else this.held[control].delete(source);
  }

  isHeld(control) {
    return !!(this.held[control] && this.held[control].size > 0);
  }

  releaseSource(source) {
    for (const name of CONTROL_NAMES) this.held[name].delete(source);
  }

  clear() {
    for (const name of CONTROL_NAMES) this.held[name].clear();
  }

  setAutoThrottle(enabled) {
    this.autoThrottle = !!enabled;
  }

  /** Protocol-shaped snapshot consumed by the HexGL iframe. */
  snapshot() {
    const left = this.isHeld('left'), right = this.isHeld('right');
    const steering = (right ? 1 : 0) - (left ? 1 : 0);
    const braking = this.isHeld('brake');
    const manualThrottle = this.isHeld('throttle');
    // Auto-throttle is a convenience for phones: it yields immediately when
    // the pilot brakes or holds the explicit throttle button.
    const throttle = braking ? 0 : (manualThrottle ? 1 : (this.autoThrottle ? 1 : 0));
    return {
      steer: steering,
      throttle,
      brake: braking ? 1 : 0,
      airbrake: 0,
      drift: this.isHeld('drift') ? 1 : 0,
    };
  }
}

export const NEUTRAL_INPUT = Object.freeze({ steer: 0, throttle: 0, brake: 0, airbrake: 0, drift: 0 });

/** Keyboard mapping for desktop players and LAN demos. */
export const KEY_BINDINGS = Object.freeze({
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  KeyW: 'throttle', ArrowUp: 'throttle',
  KeyS: 'brake', ArrowDown: 'brake',
  Space: 'drift',
});

/** Bind keyboard events; returns an unbind function. */
export function bindKeyboard(model, target = window) {
  const down = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const control = KEY_BINDINGS[event.code];
    if (!control) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    model.set(control, `key:${event.code}`, true);
  };
  const up = (event) => {
    const control = KEY_BINDINGS[event.code];
    if (!control) return;
    model.set(control, `key:${event.code}`, false);
  };
  const blur = () => {
    for (const code of Object.keys(KEY_BINDINGS)) model.set(KEY_BINDINGS[code], `key:${code}`, false);
  };
  target.addEventListener('keydown', down, { passive: false });
  target.addEventListener('keyup', up);
  target.addEventListener('blur', blur);
  return () => {
    target.removeEventListener('keydown', down);
    target.removeEventListener('keyup', up);
    target.removeEventListener('blur', blur);
  };
}

/** Bind a press-and-hold DOM button (Pointer Events, multi-touch safe). */
export function bindHoldButton(element, model, control) {
  if (!element) return () => {};
  const down = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    const source = `pointer:${event.pointerId}`;
    try { element.setPointerCapture(event.pointerId); } catch (e) { /* optional */ }
    model.set(control, source, true);
    element.classList.add('is-held');
    element.setAttribute('aria-pressed', 'true');
  };
  const up = (event) => {
    const source = `pointer:${event.pointerId}`;
    model.set(control, source, false);
    // A button can be held by one pointer only; clear any lingering pointer
    // sources for this button when the press ends.
    let any = false;
    for (const heldSource of model.held[control]) if (heldSource.startsWith('pointer:')) any = true;
    if (!any) {
      element.classList.remove('is-held');
      element.setAttribute('aria-pressed', 'false');
    }
  };
  const cancel = (event) => { up(event); };
  element.addEventListener('pointerdown', down);
  element.addEventListener('pointerup', up);
  element.addEventListener('pointercancel', cancel);
  element.addEventListener('lostpointercapture', cancel);
  element.addEventListener('contextmenu', (e) => e.preventDefault());
  return () => {
    element.removeEventListener('pointerdown', down);
    element.removeEventListener('pointerup', up);
    element.removeEventListener('pointercancel', cancel);
    element.removeEventListener('lostpointercapture', cancel);
  };
}
