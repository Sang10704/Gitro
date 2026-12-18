import type { SoundEngine } from '../audio/SoundEngine';
import { clampAvatarPosition } from '../physics/TableCollision';
import type { BilliardsScene } from '../scene/BilliardsScene';
import { isValidBallPlacement } from '../rules/GameRules';
import type { BallState, CameraMode, TableSpec } from '../types/game';

export interface PlayerControllerCallbacks {
  getBalls: () => BallState[];
  getSpec: () => TableSpec;
  getActiveCueBallId: () => number;
  getOtherPlayerPos?: () => { x: number; z: number } | null;
  canLocalAct: () => boolean;
  isBallInHand: () => boolean;
  isBehindHeadString: () => boolean;
  onPlaceCueBall: (x: number, z: number) => void;
  onToggleLookAround: () => void;
  onChalkShortcut: () => void;
  onQuickShoot: () => void;
  onAimInput?: () => void;
  onHudDirty: () => void;
}

export class PlayerController {
  cameraMode: CameraMode = 'walk';
  thirdPerson = false;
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
  selectedPower = 0.55; // 0.05..1.0 simple manual power setting
  pullbackNorm = 0;     // 0..1 visual pullback during stroke

  // Virtual joystick input (-1..1) from HUD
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
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
  }

  exitPointerLock() {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
  }

  clearMovementInputs() {
    for (const k of ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']) {
      this.keys.delete(k);
    }
    this.joyX = 0;
    this.joyY = 0;
    this.walkSpeed = 0;
  }

  private onWindowBlur = () => {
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
      this.exitPointerLock();
    }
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

  private onKeyDown = (e: KeyboardEvent) => {
    const target = e.target;
    if (
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement && target.type !== 'range')
    ) {
      return;
    }
    const k = e.key.toLowerCase();
    this.keys.add(k);

    if (k === 'f') {
      if (this.cb.canLocalAct()) {
        this.cb.onToggleLookAround();
      }
    } else if (k === 'v') {
      this.thirdPerson = !this.thirdPerson;
      this.cb.onHudDirty();
    } else if (k === 'c') {
      this.cb.onAimInput?.();
      this.crouchedLow = !this.crouchedLow;
      this.cb.onHudDirty();
    } else if (k === 'q') {
      this.cb.onAimInput?.();
      this.peekUp = true;
    } else if (k === 'k') {
      this.cb.onChalkShortcut();
    } else if (k === 'shift') {
      this.fineAim = true;
      this.cb.onHudDirty();
    } else if (e.code === 'Space') {
      if (this.cameraMode !== 'walk' && this.cb.canLocalAct() && !this.cb.isBallInHand()) {
        e.preventDefault();
        e.stopPropagation();
        (document.activeElement as HTMLElement | null)?.blur?.();
        this.cb.onAimInput?.();
        this.cb.onQuickShoot();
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

    if (this.cameraMode === 'walk') {
      // Smooth manual orbit look around walking character (never snaps!)
      this.walkYaw -= dx * 0.005;
      this.walkPitch = Math.max(-0.75, Math.min(0.45, this.walkPitch - dy * 0.0035));
    } else if (this.cb.canLocalAct()) {
      this.cb.onAimInput?.();
      const mult = this.fineAim ? 0.0014 : 0.0052;
      this.aimAngle += dx * mult;
    }

    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerId !== this.activePointerId) return;
    const wasTap = !this.dragMoved;
    this.draggingCanvas = false;
    this.activePointerId = null;

    if (!wasTap) return;

    // Only tap-place when Ball-in-Hand is active (ZERO unexpected mode jumps on tap!)
    if (this.cb.isBallInHand() && this.cb.canLocalAct()) {
      this.updateBallPlacementPreview(e.clientX, e.clientY);
      if (this.placementPreview?.valid) {
        this.cb.onPlaceCueBall(this.placementPreview.x, this.placementPreview.z);
        this.placementPreview = null;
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

    // Manual keyboard fine aim rotation in first-person aim mode
    if (this.cb.canLocalAct()) {
      const rotSpeed = this.fineAim ? 0.35 : 1.25;
      if (this.keys.has('a') || this.keys.has('arrowleft')) {
        this.cb.onAimInput?.();
        this.aimAngle -= rotSpeed * dt;
      }
      if (this.keys.has('d') || this.keys.has('arrowright')) {
        this.cb.onAimInput?.();
        this.aimAngle += rotSpeed * dt;
      }
    }
  }
}
