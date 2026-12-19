import type { SoundEngine } from '../audio/SoundEngine';
import { clampAvatarPosition } from '../physics/TableCollision';
import type { BilliardsScene } from '../scene/BilliardsScene';
import { isValidBallPlacement } from '../rules/GameRules';
import { EMOTES, type BallState, type CameraMode, type EmoteId, type TableSpec } from '../types/game';

export function detectDesktopPC(): boolean {
  if (typeof window === 'undefined') return true;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return false;
  return window.matchMedia('(any-pointer: fine)').matches;
}

const FKEY_EMOTES: Record<string, EmoteId> = {
  f1: EMOTES[0].id, // laugh
  f2: EMOTES[1].id, // clap
  f3: EMOTES[2].id, // jump
  f4: EMOTES[3].id, // wave
  f5: EMOTES[4].id, // flex
};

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
  onPlaceCueBall: (x: number, z: number) => void;
  onToggleLookAround: () => void;
  onChalkShortcut: () => void;
  onQuickShoot: () => void;
  onToggleEscapeMenu?: () => void;
  onOpenEscapeMenu?: () => void;
  onQuickEmote?: (emoteId: EmoteId) => void;
  onAimInput?: () => void;
  onHudDirty: () => void;
}

export class PlayerController {
  cameraMode: CameraMode = 'walk';
  thirdPerson = false;
  isDesktop = detectDesktopPC();
  /** When false on PC, mouse cursor is hidden/locked for instant camera & aim control. Press C to toggle. */
  cursorUnlocked = false;

  walkX = -2.14;
  walkZ = 1.35;
  walkYaw = Math.atan2(-2.14, 1.35);
  walkPitch = -0.22;
  walkSpeed = 0;

  aimAngle = 0;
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

  // Ball-in-hand preview
  placementPreview: { x: number; z: number; valid: boolean } | null = null;

  private keys = new Set<string>();
  private draggingCanvas = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragMoved = false;
  private activePointerId: number | null = null;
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
    } else {
      this.canvas.style.cursor = '';
    }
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
    for (const k of ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']) {
      this.keys.delete(k);
    }
    this.joyX = 0;
    this.joyY = 0;
    this.walkSpeed = 0;
    this.draggingCanvas = false;
    this.activePointerId = null;
    this.lockedMouseCharging = false;
    this.cancelPowerCharge();
  }

  startPowerCharge() {
    if (this.cameraMode === 'walk' || !this.cb.canLocalAct() || this.cb.isBallInHand()) return;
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

  private onWindowBlur = () => {
    this.intentionalPointerUnlock = true;
    this.clearMovementInputs();
  };

  setCameraMode(mode: CameraMode) {
    this.cameraMode = mode;
    if (mode === 'walk') {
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
    } else if (this.cb.canLocalAct() && !this.cb.isBallInHand()) {
      this.cb.onAimInput?.();
      const mult = (this.fineAim ? 0.0014 : 0.0052) * sensitivityScale;
      this.aimAngle += dx * mult;
      if (Math.abs(dy) > Math.abs(dx) * 0.32 || this.elevationDeg > 6) {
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
      if (performance.now() - this.lastPointerLockEscAt > 180) {
        e.preventDefault();
        e.stopPropagation();
        this.cb.onToggleEscapeMenu?.();
      }
      return;
    }

    // F1 - F5 quick emotes on PC
    if (inMatch && !e.ctrlKey && !e.altKey && !e.metaKey && k in FKEY_EMOTES) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && !this.cb.isOverlayBlockingCamera?.()) {
        this.cb.onQuickEmote?.(FKEY_EMOTES[k]);
      }
      return;
    }

    if (!inMatch) return;
    this.keys.add(k);

    if (k === 'c' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (!e.repeat && this.isDesktop && !this.cb.isOverlayBlockingCamera?.()) {
        e.preventDefault();
        this.setCursorUnlocked(!this.cursorUnlocked, true);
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
        !this.cb.isBallInHand() &&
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
    this.keys.delete(k);
    if (k === 'q') this.peekUp = false;
    if (k === 'shift') {
      this.fineAim = false;
      this.cb.onHudDirty();
    }
    if (e.code === 'Space' && this.isChargingPower) {
      e.preventDefault();
      const fired = this.releasePowerCharge();
      if (fired !== null && this.cameraMode !== 'walk' && this.cb.canLocalAct() && !this.cb.isBallInHand()) {
        this.cb.onQuickShoot();
      }
    }
  };

  private onWheel = (e: WheelEvent) => {
    if (this.cameraMode !== 'walk' && this.cb.canLocalAct()) {
      e.preventDefault();
      this.cb.onAimInput?.();
      const sens = this.fineAim ? 0.00045 : 0.0018;
      this.aimAngle += e.deltaY * sens;
    }
  };

  private toNDC(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  private onPointerDown = (e: PointerEvent) => {
    this.sound.unlock();
    if (e.pointerType === 'touch' && this.isDesktop) {
      this.isDesktop = false;
      this.cb.onHudDirty();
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

    if (this.cb.isBallInHand() && this.cb.canLocalAct()) {
      this.updateBallPlacementPreview(e.clientX, e.clientY);
    } else if (this.cameraMode !== 'walk' && this.cb.canLocalAct()) {
      this.cb.onAimInput?.();
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (document.pointerLockElement === this.canvas) return;

    if (this.cb.isBallInHand() && this.cb.canLocalAct() && !this.draggingCanvas) {
      this.updateBallPlacementPreview(e.clientX, e.clientY);
    }

    if (!this.draggingCanvas || e.pointerId !== this.activePointerId) return;

    const dx = e.clientX - this.dragStartX;
    const dy = e.clientY - this.dragStartY;
    if (Math.hypot(dx, dy) > 4) {
      this.dragMoved = true;
    }

    if (this.cb.isBallInHand() && this.cb.canLocalAct()) {
      this.updateBallPlacementPreview(e.clientX, e.clientY);
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      return;
    }

    this.applyCameraDelta(dx, dy, 1.0);

    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
  };

  private onPointerUp = (e: PointerEvent) => {
    if (this.lockedMouseCharging && e.button === 0) {
      this.lockedMouseCharging = false;
      const fired = this.releasePowerCharge();
      if (fired !== null && this.cameraMode !== 'walk' && this.cb.canLocalAct() && !this.cb.isBallInHand()) {
        this.cb.onQuickShoot();
      }
      return;
    }

    if (e.pointerId !== this.activePointerId) return;
    const wasTap = !this.dragMoved;
    this.draggingCanvas = false;
    this.activePointerId = null;

    if (!wasTap) return;

    // Tap-place when Ball-in-Hand is active, then re-lock camera pointer on PC if cursorUnlocked === false
    if (this.cb.isBallInHand() && this.cb.canLocalAct()) {
      this.updateBallPlacementPreview(e.clientX, e.clientY);
      if (this.placementPreview?.valid) {
        this.cb.onPlaceCueBall(this.placementPreview.x, this.placementPreview.z);
        this.placementPreview = null;
        if (this.isDesktop && !this.cursorUnlocked) {
          this.requestCameraPointerLock();
        }
      }
    }
  };

  private updateBallPlacementPreview(clientX: number, clientY: number) {
    const spec = this.cb.getSpec();
    const ndc = this.toNDC(clientX, clientY);
    const hit = this.scene.raycastTableBed(ndc.x, ndc.y, spec.bedY);
    if (!hit) {
      this.placementPreview = null;
      return;
    }
    const maxX = this.cb.isBehindHeadString() ? spec.headStringX : spec.halfLength - spec.ballRadius - 0.005;
    const cx = Math.max(-spec.halfLength + spec.ballRadius + 0.005, Math.min(maxX, hit.x));
    const cz = Math.max(
      -spec.halfWidth + spec.ballRadius + 0.005,
      Math.min(spec.halfWidth - spec.ballRadius - 0.005, hit.z)
    );
    const valid = isValidBallPlacement(
      cx,
      cz,
      this.cb.getActiveCueBallId(),
      this.cb.getBalls(),
      spec,
      this.cb.isBehindHeadString()
    );
    this.placementPreview = { x: cx, z: cz, valid };
  }

  private clampToRoom(x: number, z: number, spec: TableSpec): { x: number; z: number } {
    return clampAvatarPosition(x, z, spec, {
      otherPos: this.cb.getOtherPlayerPos?.() ?? null,
    });
  }

  update(dt: number) {
    const spec = this.cb.getSpec();

    if (this.cameraMode === 'walk') {
      let moveForward = 0;
      let moveRight = 0;
      if (this.keys.has('w') || this.keys.has('arrowup')) moveForward += 1;
      if (this.keys.has('s') || this.keys.has('arrowdown')) moveForward -= 1;
      if (this.keys.has('d') || this.keys.has('arrowright')) moveRight += 1;
      if (this.keys.has('a') || this.keys.has('arrowleft')) moveRight -= 1;

      moveRight += this.joyX;
      moveForward -= this.joyY;

      const mag = Math.hypot(moveForward, moveRight);
      if (mag > 0.06) {
        const normF = moveForward / Math.max(1, mag);
        const normR = moveRight / Math.max(1, mag);
        const fwdX = -Math.sin(this.walkYaw);
        const fwdZ = -Math.cos(this.walkYaw);
        const rightX = Math.cos(this.walkYaw);
        const rightZ = -Math.sin(this.walkYaw);

        const speed = 2.15;
        const nextX = this.walkX + (fwdX * normF + rightX * normR) * speed * dt;
        const nextZ = this.walkZ + (fwdZ * normF + rightZ * normR) * speed * dt;
        const clamped = this.clampToRoom(nextX, nextZ, spec);
        this.walkX = clamped.x;
        this.walkZ = clamped.z;
        this.walkSpeed = speed * Math.min(1, mag);
        this.sound.playFootstep();
      } else {
        this.walkSpeed = 0;
      }
      return;
    }

    // Manual keyboard fine aim rotation & cue elevation + hold-to-charge update
    if (this.cb.canLocalAct()) {
      if (this.isChargingPower) {
        if (this.cb.isBallInHand()) {
          this.cancelPowerCharge();
        } else {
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
      }

      const rotSpeed = this.fineAim ? 0.35 : 1.25;
      if (this.keys.has('a') || this.keys.has('arrowleft')) {
        this.cb.onAimInput?.();
        this.aimAngle -= rotSpeed * dt;
      }
      if (this.keys.has('d') || this.keys.has('arrowright')) {
        this.cb.onAimInput?.();
        this.aimAngle += rotSpeed * dt;
      }
      if (this.keys.has('s') || this.keys.has('arrowdown')) {
        this.cb.onAimInput?.();
        this.elevationDeg = Math.min(65, this.elevationDeg + 36 * dt);
      }
      if (this.keys.has('w') || this.keys.has('arrowup')) {
        this.cb.onAimInput?.();
        this.elevationDeg = Math.max(4, this.elevationDeg - 36 * dt);
      }
    } else if (this.isChargingPower) {
      this.cancelPowerCharge();
    }
  }
}
