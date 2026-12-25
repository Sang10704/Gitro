import type { SoundEngine } from '../audio/SoundEngine';
import { clampAvatarPosition } from '../physics/TableCollision';
import type { BilliardsScene } from '../scene/BilliardsScene';
import { clampAndResolveCueBallSpot } from '../rules/GameRules';
import { loadEmoteLoadout, type BallState, type CameraMode, type EmoteId, type TableSpec } from '../types/game';

export function detectDesktopPC(): boolean {
  if (typeof window === 'undefined') return true;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return false;
  return window.matchMedia('(any-pointer: fine)').matches;
}

const FKEY_SLOT_INDEX: Record<string, number> = {
  f1: 0,
  f2: 1,
  f3: 2,
  f4: 3,
  f5: 4,
};

const MOVE_KEY_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export interface PlayerControllerCallbacks {
  getBalls: () => BallState[];
  getSpec: () => TableSpec;
  getActiveCueBallId: () => number;
  getOtherPlayerPos?: () => { x: number; z: number } | null;
  canLocalAct: () => boolean;
  isBallInHand: () => boolean;
  isBehindHeadString: () => boolean;
  isInMatch?: () => boolean;
  isOverlayBlockingCamera?: () => boolean;
  onPlaceCueBall: (x: number, z: number, commitSync?: boolean) => void;
  onConfirmBallPlacement?: () => void;
  onToggleLookAround: () => void;
  onChalkShortcut: () => void;
  onQuickShoot: () => void;
  onToggleEscapeMenu?: () => void;
  onOpenEscapeMenu?: () => void;
  onQuickEmote?: (emoteId: EmoteId) => void;
  onOpenChat?: () => void;
  onToggleSit?: () => void;
  onWalkInteract?: () => void;
  onAutoStandUp?: () => void;
  onAimInput?: () => void;
  isApproaching?: () => boolean;
  onHudDirty: () => void;
}

export class PlayerController {
  cameraMode: CameraMode = 'walk';
  thirdPerson = false;
  isDesktop = detectDesktopPC();
  /** When false on PC, mouse cursor is hidden/locked for instant camera & aim control. Press C to toggle. */
  cursorUnlocked = false;
  /** Sofa seat slot (0..2) when sitting on the map's long sofa, or -1 when standing. */
  seatedSeat = -1;

  walkX = -2.14;
  walkZ = 1.35;
  walkYaw = Math.atan2(-2.14, 1.35);
  walkPitch = -0.22;
  walkSpeed = 0;
  private velocityX = 0;
  private velocityZ = 0;

  aimAngle = 0;
  cameraZoom = 1.0; // 0.55 (close dolly-in) .. 1.55 (wide dolly-out)
  tipOffsetX = 0;
  tipOffsetY = 0;
  elevationDeg = 5;
  fineAim = false;
  crouchedLow = false;
  peekUp = false;
  selectedPower = 0.05; // 0.05..1.0 hold-to-charge power
  pullbackNorm = 0;     // 0..1 visual pullback during charge/stroke
  isChargingPower = false;
  onChargeVisualUpdate: ((power: number, charging: boolean) => void) | null = null;
  private chargeElapsed = 0;
  private lockedMouseCharging = false;

  // Virtual joystick input (-1..1) from HUD (mobile/touch only)
  joyX = 0;
  joyY = 0;

  // Ball-in-hand interactive placement state
  placementPreview: { x: number; z: number; valid: boolean } | null = null;
  placementTopView = false;
  isDraggingCueBall = false;
  private placementGrabOffsetX = 0;
  private placementGrabOffsetZ = 0;
  private hoverCueBall = false;

  private keys = new Set<string>();
  private draggingCanvas = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragMoved = false;
  private activePointerId: number | null = null;
  private touchPointers = new Map<number, { x: number; y: number }>();
  private pinchPrevDist: number | null = null;
  private intentionalPointerUnlock = false;
  private lastPointerLockEscAt = 0;

  private canvas: HTMLCanvasElement;
  private scene: BilliardsScene;
  private sound: SoundEngine;
  private cb: PlayerControllerCallbacks;

  constructor(
    canvas: HTMLCanvasElement,
    scene: BilliardsScene,
    sound: SoundEngine,
    cb: PlayerControllerCallbacks
  ) {
    this.canvas = canvas;
    this.scene = scene;
    this.sound = sound;
    this.cb = cb;
    this.bindEvents();
  }

  private bindEvents() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    window.addEventListener('mousemove', this.onRawMouseMove);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('mousemove', this.onRawMouseMove);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
  }

  private shouldCaptureDesktopCamera(): boolean {
    if (!this.isDesktop || this.cursorUnlocked) return false;
    if (this.cb.isInMatch && !this.cb.isInMatch()) return false;
    if (this.cb.isOverlayBlockingCamera?.()) return false;
    if (this.cb.isBallInHand() && this.cb.canLocalAct()) return false;
    return true;
  }

  requestCameraPointerLock() {
    if (!this.shouldCaptureDesktopCamera()) {
      this.syncCanvasCursorStyle();
      return;
    }
    this.syncCanvasCursorStyle();
    if (document.pointerLockElement === this.canvas) return;
    try {
      const res = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      res?.catch?.(() => {});
    } catch {
      // Browser requires user gesture; cursor:none fallback + next click/key locks immediately
    }
  }

  exitPointerLock() {
    this.intentionalPointerUnlock = true;
    if (document.pointerLockElement === this.canvas) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore
      }
    }
    this.canvas.style.cursor = '';
  }

  syncPointerLockState() {
    if (this.shouldCaptureDesktopCamera()) {
      this.syncCanvasCursorStyle();
    } else {
      if (document.pointerLockElement === this.canvas) {
        this.intentionalPointerUnlock = true;
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
      this.canvas.style.cursor = '';
    }
  }

  private syncCanvasCursorStyle() {
    if (this.shouldCaptureDesktopCamera()) {
      this.canvas.style.cursor = 'none';
    } else if (this.isDraggingCueBall) {
      this.canvas.style.cursor = 'grabbing';
    } else if (
      this.hoverCueBall &&
      this.cameraMode !== 'walk' &&
      this.cb.isBallInHand() &&
      this.cb.canLocalAct()
    ) {
      this.canvas.style.cursor = 'grab';
    } else {
      this.canvas.style.cursor = '';
    }
  }

  togglePlacementTopView() {
    if (!this.cb.isBallInHand() || !this.cb.canLocalAct() || this.cameraMode === 'walk') return;
    this.placementTopView = !this.placementTopView;
    this.cb.onHudDirty();
  }

  setCursorUnlocked(unlocked: boolean, fromUserGesture = false) {
    this.cursorUnlocked = unlocked;
    if (unlocked) {
      if (this.lockedMouseCharging) {
        this.lockedMouseCharging = false;
        this.cancelPowerCharge();
      }
      this.exitPointerLock();
    } else if (fromUserGesture) {
      this.requestCameraPointerLock();
    } else {
      this.syncCanvasCursorStyle();
    }
    this.cb.onHudDirty();
  }

  private onPointerLockChange = () => {
    const locked = document.pointerLockElement === this.canvas;
    if (locked) {
      this.intentionalPointerUnlock = false;
      this.syncCanvasCursorStyle();
      return;
    }

    if (this.lockedMouseCharging) {
      this.lockedMouseCharging = false;
      this.cancelPowerCharge();
    }
    this.draggingCanvas = false;
    this.activePointerId = null;
    this.clearMovementInputs();

    const wasIntentional = this.intentionalPointerUnlock;
    this.intentionalPointerUnlock = false;

    // If pointer lock exited unexpectedly while in an active match and tab is visible,
    // the player pressed Esc (browsers consume Esc to release pointer lock) -> open Settings menu!
    if (
      !wasIntentional &&
      this.isDesktop &&
      !this.cursorUnlocked &&
      !document.hidden &&
      (this.cb.isInMatch ? this.cb.isInMatch() : true) &&
      !this.cb.isOverlayBlockingCamera?.()
    ) {
      this.lastPointerLockEscAt = performance.now();
      this.canvas.style.cursor = '';
      this.cb.onOpenEscapeMenu?.();
      return;
    }

    this.syncCanvasCursorStyle();
  };

  clearMovementInputs() {
    this.velocityX = this.velocityZ = 0;
    this.keys.clear();
    this.peekUp = false;
    this.fineAim = false;
    this.joyX = 0;
    this.joyY = 0;
    this.walkSpeed = 0;
    this.draggingCanvas = false;
    this.isDraggingCueBall = false;
    this.hoverCueBall = false;
    this.activePointerId = null;
    this.touchPointers.clear();
    this.pinchPrevDist = null;
    this.lockedMouseCharging = false;
    this.cancelPowerCharge();
    this.syncCanvasCursorStyle();
  }

  startPowerCharge() {
    if (this.cameraMode === 'walk' || !this.cb.canLocalAct() || this.cb.isApproaching?.()) return;
    this.sound.unlock();
    this.cb.onAimInput?.();
    this.isChargingPower = true;
    this.chargeElapsed = 0;
    this.selectedPower = 0.05;
    this.pullbackNorm = 0.05 * 0.85;
    this.onChargeVisualUpdate?.(this.selectedPower, true);
  }

  releasePowerCharge(): number | null {
    if (!this.isChargingPower) return null;
    const firedPower = Math.max(0.05, Math.min(1.0, this.selectedPower));
    this.isChargingPower = false;
    this.chargeElapsed = 0;
    this.selectedPower = firedPower;
    this.pullbackNorm = 0;
    this.onChargeVisualUpdate?.(0.05, false);
    return firedPower;
  }

  cancelPowerCharge() {
    if (!this.isChargingPower) return;
    this.isChargingPower = false;
    this.chargeElapsed = 0;
    this.pullbackNorm = 0;
    this.onChargeVisualUpdate?.(0.05, false);
  }

  resetTipOffset() {
    this.tipOffsetX = 0;
    this.tipOffsetY = 0;
    this.elevationDeg = 5;
  }

  private onWindowBlur = () => {
    this.intentionalPointerUnlock = true;
    this.clearMovementInputs();
  };

  private onVisibilityChange = () => {
    if (document.hidden) {
      this.intentionalPointerUnlock = true;
      this.clearMovementInputs();
    }
  };

  setCameraMode(mode: CameraMode) {
    this.velocityX = this.velocityZ = 0;
    this.cameraMode = mode;
    if (mode === 'walk') {
      this.placementTopView = false;
      this.isDraggingCueBall = false;
      this.joyX = 0;
      this.joyY = 0;
      this.walkSpeed = 0;
    } else {
      this.clearMovementInputs();
    }
    this.syncPointerLockState();
    this.cb.onHudDirty();
  }

  syncWalkPose(x: number, z: number, lookX: number, lookZ: number, pitch = -0.24) {
    this.velocityX = this.velocityZ = 0;
    const clamped = this.clampToRoom(x, z, this.cb.getSpec());
    this.walkX = clamped.x;
    this.walkZ = clamped.z;
    this.walkYaw = Math.atan2(-(lookX - clamped.x), -(lookZ - clamped.z));
    this.walkPitch = Math.max(-0.75, Math.min(0.45, pitch));
    this.joyX = 0;
    this.joyY = 0;
    this.walkSpeed = 0;
  }

  private applyCameraDelta(dx: number, dy: number, sensitivityScale = 1.0) {
    if (this.cameraMode === 'walk') {
      this.walkYaw -= dx * 0.005 * sensitivityScale;
      this.walkPitch = Math.max(-0.75, Math.min(0.45, this.walkPitch - dy * 0.0035 * sensitivityScale));
    } else if (this.cb.canLocalAct()) {
      // Lock aim angle & cue elevation while charging power so shot never drifts
      if (this.isChargingPower) return;
      this.cb.onAimInput?.();
      const mult = (this.fineAim ? 0.0014 : 0.0052) * sensitivityScale;
      this.aimAngle += dx * mult;
      if (!this.placementTopView && (Math.abs(dy) > Math.abs(dx) * 0.32 || this.elevationDeg > 6)) {
        this.elevationDeg = Math.max(4, Math.min(65, this.elevationDeg + dy * 0.25 * sensitivityScale));
      }
    }
  }

  private onRawMouseMove = (e: MouseEvent) => {
    if (document.pointerLockElement !== this.canvas) return;
    if (this.cb.isInMatch && !this.cb.isInMatch()) return;
    if (this.cb.isOverlayBlockingCamera?.()) return;
    const mx = e.movementX || 0;
    const my = e.movementY || 0;
    if (mx === 0 && my === 0) return;
    this.applyCameraDelta(mx, my, 0.52);
  };

  private onKeyDown = (e: KeyboardEvent) => {
    const target = e.target;
    if (
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement && target.type !== 'range')
    ) {
      return;
    }

    const inMatch = this.cb.isInMatch ? this.cb.isInMatch() : true;
    const k = e.key.toLowerCase();

    // Esc toggles in-match Settings dialog (debounced against pointerlockchange auto-open)
    if (e.key === 'Escape' && inMatch) {
      this.clearMovementInputs();
      if (performance.now() - this.lastPointerLockEscAt > 180) {
        e.preventDefault();
        e.stopPropagation();
        this.cb.onToggleEscapeMenu?.();
      }
      return;
    }

    // Enter or T opens subtle in-match chat composer on PC
    if (
      inMatch &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      (e.key === 'Enter' || k === 't')
    ) {
      if (!e.repeat && !this.cb.isOverlayBlockingCamera?.() && this.cb.onOpenChat) {
        this.clearMovementInputs();
        e.preventDefault();
        e.stopPropagation();
        this.cb.onOpenChat();
        return;
      }
    }

    // F1 - F5 quick emotes on PC (mapped dynamically from Wardrobe emote loadout)
    if (inMatch && !e.ctrlKey && !e.altKey && !e.metaKey && k in FKEY_SLOT_INDEX) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && !this.cb.isOverlayBlockingCamera?.()) {
        const loadout = loadEmoteLoadout();
        const emoteId = loadout[FKEY_SLOT_INDEX[k]];
        if (emoteId) this.cb.onQuickEmote?.(emoteId);
      }
      return;
    }

    if (!inMatch) return;
    // Track physical e.code for movement keys so Shift/CapsLock/Vietnamese IME never leave keys stuck.
    // Never latch movement keys while browser shortcuts (Ctrl/Alt/Meta) or blocking overlays are active.
    if (MOVE_KEY_CODES.has(e.code)) {
      if (e.ctrlKey || e.altKey || e.metaKey || this.cb.isOverlayBlockingCamera?.()) {
        this.keys.delete(e.code);
      } else {
        this.keys.add(e.code);
      }
    }

    if (k === 'c' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (!e.repeat && this.isDesktop && !this.cb.isOverlayBlockingCamera?.()) {
        e.preventDefault();
        if (this.cb.isBallInHand() && this.cb.canLocalAct() && this.cameraMode !== 'walk') {
          this.cb.onConfirmBallPlacement?.();
        } else {
          this.setCursorUnlocked(!this.cursorUnlocked, true);
        }
      }
    } else if (k === 'e' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (!e.repeat && this.cameraMode === 'walk' && !this.cb.isOverlayBlockingCamera?.()) {
        e.preventDefault();
        if (this.cb.onWalkInteract) {
          this.cb.onWalkInteract();
        } else {
          this.cb.onToggleSit?.();
        }
      }
    } else if (k === 'f' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (!e.repeat && this.cb.canLocalAct() && !this.cb.isOverlayBlockingCamera?.()) {
        this.cb.onToggleLookAround();
        if (!this.cursorUnlocked) this.requestCameraPointerLock();
      }
    } else if (k === 'v' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (!e.repeat) {
        this.thirdPerson = !this.thirdPerson;
        this.cb.onHudDirty();
      }
    } else if (k === 'b' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (!e.repeat && this.cb.isBallInHand() && this.cb.canLocalAct() && this.cameraMode !== 'walk') {
        e.preventDefault();
        this.togglePlacementTopView();
      }
    } else if (k === 'q') {
      this.cb.onAimInput?.();
      this.peekUp = true;
    } else if (k === 'k') {
      this.cb.onChalkShortcut();
    } else if (k === 'shift') {
      this.fineAim = true;
      this.cb.onHudDirty();
    } else if (e.code === 'Space') {
      if (
        this.cameraMode !== 'walk' &&
        this.cb.canLocalAct() &&
        !this.cb.isOverlayBlockingCamera?.()
      ) {
        e.preventDefault();
        e.stopPropagation();
        (document.activeElement as HTMLElement | null)?.blur?.();
        if (!e.repeat && !this.isChargingPower) {
          this.startPowerCharge();
        }
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    this.keys.delete(e.code);
    this.keys.delete(k);
    if (e.key === 'Meta') {
      this.keys.clear();
    }
    if (k === 'q' || e.code === 'KeyQ') this.peekUp = false;
    if (k === 'shift') {
      this.fineAim = false;
      this.cb.onHudDirty();
    }
    if (e.code === 'Space' && this.isChargingPower) {
      e.preventDefault();
      const fired = this.releasePowerCharge();
      if (fired !== null && this.cameraMode !== 'walk' && this.cb.canLocalAct()) {
        this.cb.onQuickShoot();
      }
    }
  };

  private onWheel = (e: WheelEvent) => {
    if (this.cb.isOverlayBlockingCamera?.()) return;
    if (e.shiftKey && this.cameraMode !== 'walk' && this.cb.canLocalAct()) {
      e.preventDefault();
      if (this.isChargingPower) return;
      this.cb.onAimInput?.();
      this.aimAngle += e.deltaY * 0.00045;
      return;
    }
    e.preventDefault();
    const delta = Math.max(-180, Math.min(180, e.deltaY));
    this.cameraZoom = Math.max(0.55, Math.min(1.55, this.cameraZoom + delta * 0.00085));
  };

  resetCameraZoom() {
    this.cameraZoom = 1.0;
  }

  private toNDC(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  private onPointerDown = (e: PointerEvent) => {
    this.sound.unlock();
    if (e.pointerType === 'touch') {
      if (this.isDesktop) {
        this.isDesktop = false;
        this.cb.onHudDirty();
      }
      this.touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touchPointers.size >= 2) {
        // Enter 2-finger pinch Dolly Zoom; suspend single-finger camera drag or ball drag
        this.draggingCanvas = false;
        this.isDraggingCueBall = false;
        this.activePointerId = null;
        this.dragMoved = true;
        const pts = Array.from(this.touchPointers.values());
        this.pinchPrevDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        return;
      }
    }

    // On PC with cursor hidden/locked: clicking canvas ensures pointer lock is active,
    // and holding Left Mouse Button in aim mode charges & shoots directly!
    if (this.isDesktop && !this.cursorUnlocked && !(this.cb.isBallInHand() && this.cb.canLocalAct())) {
      this.requestCameraPointerLock();
      if (
        e.button === 0 &&
        document.pointerLockElement === this.canvas &&
        this.cameraMode !== 'walk' &&
        this.cb.canLocalAct() &&
        !this.cb.isApproaching?.() &&
        !this.isChargingPower
      ) {
        this.lockedMouseCharging = true;
        this.startPowerCharge();
      }
      return;
    }

    if (this.activePointerId !== null) return;
    this.activePointerId = e.pointerId;
    this.draggingCanvas = true;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
    this.dragMoved = false;

    if (this.cb.isBallInHand() && this.cb.canLocalAct() && this.cameraMode !== 'walk') {
      const canGrab = e.pointerType === 'touch' || e.button === 0;
      const grab = canGrab ? this.hitTestCueBallGrab(e.clientX, e.clientY, e.pointerType === 'touch') : null;
      if (grab) {
        this.isDraggingCueBall = true;
        this.placementGrabOffsetX = grab.offsetX;
        this.placementGrabOffsetZ = grab.offsetZ;
        this.syncCanvasCursorStyle();
      } else {
        this.isDraggingCueBall = false;
        this.cb.onAimInput?.();
      }
    } else if (this.cameraMode !== 'walk' && this.cb.canLocalAct()) {
      this.cb.onAimInput?.();
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (document.pointerLockElement === this.canvas) return;

    if (e.pointerType === 'touch' && this.touchPointers.has(e.pointerId)) {
      this.touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touchPointers.size >= 2) {
        const pts = Array.from(this.touchPointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (this.pinchPrevDist !== null && this.pinchPrevDist > 12 && dist > 12) {
          const ratio = this.pinchPrevDist / dist;
          this.cameraZoom = Math.max(0.55, Math.min(1.55, this.cameraZoom * Math.pow(ratio, 0.92)));
        }
        this.pinchPrevDist = dist;
        return;
      }
    }

    if (
      !this.draggingCanvas &&
      this.isDesktop &&
      this.cb.isBallInHand() &&
      this.cb.canLocalAct() &&
      this.cameraMode !== 'walk'
    ) {
      const near = this.hitTestCueBallGrab(e.clientX, e.clientY, false) !== null;
      if (near !== this.hoverCueBall) {
        this.hoverCueBall = near;
        this.syncCanvasCursorStyle();
      }
    }

    if (!this.draggingCanvas || e.pointerId !== this.activePointerId) return;

    const dx = e.clientX - this.dragStartX;
    const dy = e.clientY - this.dragStartY;
    if (Math.hypot(dx, dy) > 4) {
      this.dragMoved = true;
    }

    if (this.isDraggingCueBall && this.cb.isBallInHand() && this.cb.canLocalAct()) {
      const spot = this.computeDraggedBallSpot(
        e.clientX,
        e.clientY,
        this.placementGrabOffsetX,
        this.placementGrabOffsetZ
      );
      if (spot) {
        this.placementPreview = spot;
        this.cb.onPlaceCueBall(spot.x, spot.z, false);
      }
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      return;
    }

    this.applyCameraDelta(dx, dy, 1.0);

    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      this.touchPointers.delete(e.pointerId);
      if (this.touchPointers.size < 2) {
        this.pinchPrevDist = null;
      }
    }
    if (this.lockedMouseCharging && e.button === 0) {
      this.lockedMouseCharging = false;
      const fired = this.releasePowerCharge();
      if (fired !== null && this.cameraMode !== 'walk' && this.cb.canLocalAct()) {
        this.cb.onQuickShoot();
      }
      return;
    }

    if (e.pointerId !== this.activePointerId) {
      if (e.type === 'pointercancel') {
        this.draggingCanvas = false;
        this.isDraggingCueBall = false;
        this.activePointerId = null;
      }
      return;
    }
    const wasTap = !this.dragMoved;
    const wasDraggingBall = this.isDraggingCueBall;
    this.draggingCanvas = false;
    this.isDraggingCueBall = false;
    this.activePointerId = null;

    if (wasDraggingBall && this.cb.isBallInHand() && this.cb.canLocalAct()) {
      const spot = this.computeDraggedBallSpot(
        e.clientX,
        e.clientY,
        this.placementGrabOffsetX,
        this.placementGrabOffsetZ
      );
      if (spot) {
        this.placementPreview = spot;
        this.cb.onPlaceCueBall(spot.x, spot.z, true);
      }
      this.syncCanvasCursorStyle();
      return;
    }

    this.syncCanvasCursorStyle();
    if (!wasTap) return;

    // Clean tap/click on empty table bed while Ball-in-Hand moves cue ball there without locking it
    if (
      this.cb.isBallInHand() &&
      this.cb.canLocalAct() &&
      this.cameraMode !== 'walk' &&
      (e.pointerType === 'touch' || e.button === 0)
    ) {
      const spot = this.computeDraggedBallSpot(e.clientX, e.clientY, 0, 0);
      if (spot) {
        this.placementPreview = spot;
        this.cb.onPlaceCueBall(spot.x, spot.z, true);
      }
    }
  };

  private hitTestCueBallGrab(
    clientX: number,
    clientY: number,
    isTouch: boolean
  ): { offsetX: number; offsetZ: number } | null {
    const spec = this.cb.getSpec();
    const cueId = this.cb.getActiveCueBallId();
    const cue = this.cb.getBalls().find((b) => b.id === cueId && !b.pocketed);
    if (!cue) return null;

    const ndc = this.toNDC(clientX, clientY);
    const hit = this.scene.raycastTableBed(ndc.x, ndc.y, spec.bedY);
    const directSphereHit = this.scene.raycastCueBallClicked(ndc.x, ndc.y, cueId);
    const grabRadius = isTouch
      ? Math.max(0.18, spec.ballRadius * 5.6)
      : Math.max(0.1, spec.ballRadius * 3.4);

    if (hit) {
      const dist = Math.hypot(hit.x - cue.pos.x, hit.z - cue.pos.z);
      if (directSphereHit || dist <= grabRadius) {
        return {
          offsetX: cue.pos.x - hit.x,
          offsetZ: cue.pos.z - hit.z,
        };
      }
    } else if (directSphereHit) {
      return { offsetX: 0, offsetZ: 0 };
    }
    return null;
  }

  private computeDraggedBallSpot(
    clientX: number,
    clientY: number,
    offsetX: number,
    offsetZ: number
  ): { x: number; z: number; valid: boolean } | null {
    const spec = this.cb.getSpec();
    const ndc = this.toNDC(clientX, clientY);
    const hit = this.scene.raycastTableBed(ndc.x, ndc.y, spec.bedY);
    if (!hit) return null;

    const cueId = this.cb.getActiveCueBallId();
    const cue = this.cb.getBalls().find((b) => b.id === cueId);
    const prevPos = cue && !cue.pocketed ? { x: cue.pos.x, z: cue.pos.z } : null;

    return clampAndResolveCueBallSpot(
      hit.x + offsetX,
      hit.z + offsetZ,
      cueId,
      this.cb.getBalls(),
      spec,
      this.cb.isBehindHeadString(),
      prevPos
    );
  }

  private clampToRoom(x: number, z: number, spec: TableSpec): { x: number; z: number } {
    return clampAvatarPosition(x, z, spec, {
      otherPos: this.cb.getOtherPlayerPos?.() ?? null,
    });
  }

  update(dt: number) {
    const spec = this.cb.getSpec();
    const activeEl = document.activeElement;
    const typingInInput =
      activeEl instanceof HTMLTextAreaElement ||
      activeEl instanceof HTMLSelectElement ||
      (activeEl instanceof HTMLInputElement && activeEl.type !== 'range');
    if (typingInInput || this.cb.isOverlayBlockingCamera?.()) {
      if (
        this.keys.size > 0 ||
        this.joyX !== 0 ||
        this.joyY !== 0 ||
        this.walkSpeed !== 0 ||
        this.isChargingPower
      ) {
        this.clearMovementInputs();
      }
      return;
    }

    if (this.cameraMode === 'walk') {
      let moveForward = 0;
      let moveRight = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveForward += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveForward -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveRight += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveRight -= 1;

      moveRight += this.joyX;
      moveForward -= this.joyY;

      const mag = Math.hypot(moveForward, moveRight);
      if (this.seatedSeat >= 0) {
        this.velocityX = this.velocityZ = 0;
        if (mag > 0.14) {
          this.cb.onAutoStandUp?.();
        } else {
          this.walkSpeed = 0;
          return;
        }
      }
      const moving = mag > .06;
      if (dt > 0 && (moving || Math.hypot(this.velocityX,this.velocityZ) > .055)) {
        const normF = moveForward / Math.max(1, mag);
        const normR = moveRight / Math.max(1, mag);
        const fwdX = -Math.sin(this.walkYaw);
        const fwdZ = -Math.cos(this.walkYaw);
        const rightX = Math.cos(this.walkYaw);
        const rightZ = -Math.sin(this.walkYaw);

        const speed = moving ? 2.15 : 0;
        const blend = 1-Math.exp(-(moving ? 16 : 24)*dt);
        this.velocityX += ((fwdX*normF + rightX*normR)*speed-this.velocityX)*blend;
        this.velocityZ += ((fwdZ*normF + rightZ*normR)*speed-this.velocityZ)*blend;
        const clamped = this.clampToRoom(this.walkX+this.velocityX*dt, this.walkZ+this.velocityZ*dt, spec);
        // Match the feet to actual travel, even when pushing against a rail.
        this.walkSpeed = Math.min(2.15,Math.hypot(clamped.x-this.walkX,clamped.z-this.walkZ)/dt);
        this.walkX = clamped.x;
        this.walkZ = clamped.z;
        if (this.walkSpeed > .25) this.sound.playFootstep();
      } else {
        this.velocityX = this.velocityZ = 0;
        this.walkSpeed = 0;
      }
      return;
    }

    // Manual keyboard fine aim rotation & cue elevation + hold-to-charge update
    if (this.cb.canLocalAct()) {
      if (this.isChargingPower) {
        this.chargeElapsed += dt;
        const upDur = 1.25;
        const peakHold = 0.2;
        const downDur = 1.25;
        const cycle = upDur + peakHold + downDur;
        const t = this.chargeElapsed % cycle;
        let norm = 0;
        if (t <= upDur) {
          norm = t / upDur;
        } else if (t <= upDur + peakHold) {
          norm = 1;
        } else {
          norm = 1 - (t - upDur - peakHold) / downDur;
        }
        this.selectedPower = 0.05 + Math.max(0, Math.min(1, norm)) * 0.95;
        this.pullbackNorm = this.selectedPower * 0.85;
        this.onChargeVisualUpdate?.(this.selectedPower, true);
      }

      if (!this.isChargingPower) {
        const rotSpeed = this.fineAim ? 0.35 : 1.25;
        if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) {
          this.cb.onAimInput?.();
          this.aimAngle -= rotSpeed * dt;
        }
        if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) {
          this.cb.onAimInput?.();
          this.aimAngle += rotSpeed * dt;
        }
        if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
          this.cb.onAimInput?.();
          this.elevationDeg = Math.min(65, this.elevationDeg + 36 * dt);
        }
        if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
          this.cb.onAimInput?.();
          this.elevationDeg = Math.max(4, this.elevationDeg - 36 * dt);
        }
      }
    } else if (this.isChargingPower) {
      this.cancelPowerCharge();
    }
  }
}
