import { ChevronLeft, ChevronRight, Monitor, Smartphone, X, createElement, type IconNode } from 'lucide';
import type { UiClickVariant } from '../audio/SoundEngine';
import { t } from '../i18n';
import { GUIDE_TOPICS, type GuidePlatform } from './guideData';

function renderIcon(node: IconNode, cls = ''): string {
  const el = createElement(node);
  if (cls) el.setAttribute('class', cls);
  el.setAttribute('aria-hidden', 'true');
  return el.outerHTML;
}

function detectDefaultPlatform(): GuidePlatform {
  if (typeof window === 'undefined') return 'pc';
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  return coarse || window.innerWidth <= 900 ? 'mobile' : 'pc';
}

function esc(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export class GuideModal {
  private dialog: HTMLDialogElement;
  private videoEl!: HTMLVideoElement;
  private fallbackEl!: HTMLElement;
  private hintEl!: HTMLElement;
  private keysEl!: HTMLElement;
  private titleEl!: HTMLElement;
  private countEl!: HTMLElement;
  private navEl!: HTMLElement;
  private prevBtn!: HTMLButtonElement;
  private nextBtn!: HTMLButtonElement;
  private platformBtns: NodeListOf<HTMLButtonElement>;
  private platform: GuidePlatform = 'pc';
  private activeIdx = 0;
  private activeVideoUrl = '';
  private backdropDown = false;
  private onUiClick?: (variant?: UiClickVariant) => void;

  constructor(parent: HTMLElement, opts?: { onUiClick?: (variant?: UiClickVariant) => void }) {
    this.onUiClick = opts?.onUiClick;
    this.platform = detectDefaultPlatform();

    this.dialog = document.createElement('dialog');
    this.dialog.className = 'guide-modal';
    this.dialog.setAttribute('aria-labelledby', 'guide-modal-title');
    this.dialog.innerHTML = `
      <div class="guide-shell">
        <header class="guide-head">
          <div class="guide-head-left">
            <h2 id="guide-modal-title">${esc(t('Hướng dẫn'))}</h2>
            <span class="guide-count" data-guide-count>01 / 06</span>
          </div>
          <div class="guide-tabs" role="tablist" aria-label="${esc(t('Nền tảng'))}">
            <button type="button" class="guide-tab" role="tab" data-guide-platform="pc" aria-selected="false">
              ${renderIcon(Monitor)}<span>PC</span>
            </button>
            <button type="button" class="guide-tab" role="tab" data-guide-platform="mobile" aria-selected="false">
              ${renderIcon(Smartphone)}<span>Mobile</span>
            </button>
          </div>
          <button type="button" class="guide-close" data-guide-close aria-label="${esc(t('Đóng'))}">
            ${renderIcon(X)}
          </button>
        </header>

        <div class="guide-body">
          <nav class="guide-nav" aria-label="${esc(t('Cơ chế chơi'))}" data-guide-nav></nav>

          <section class="guide-stage" aria-live="polite">
            <div class="guide-video-frame">
              <video
                data-guide-video
                autoplay
                loop
                muted
                playsinline
                preload="metadata"
              ></video>
              <div class="guide-video-fallback" data-guide-fallback hidden>
                <span>${esc(t('Chưa tải được video minh họa.'))}</span>
              </div>
            </div>

            <div class="guide-copy">
              <div class="guide-copy-head">
                <strong data-guide-topic-title></strong>
                <div class="guide-keys" data-guide-keys></div>
              </div>
              <p class="guide-hint" data-guide-hint></p>
            </div>
          </section>
        </div>

        <footer class="guide-foot">
          <div class="guide-step-btns">
            <button type="button" class="guide-step-btn" data-guide-prev>
              ${renderIcon(ChevronLeft)}<span>${esc(t('Trước'))}</span>
            </button>
            <button type="button" class="guide-step-btn" data-guide-next>
              <span>${esc(t('Tiếp'))}</span>${renderIcon(ChevronRight)}
            </button>
          </div>
          <button type="button" class="gold guide-done-btn" data-guide-close>${esc(t('Đã hiểu'))}</button>
        </footer>
      </div>
    `;

    parent.appendChild(this.dialog);

    this.videoEl = this.dialog.querySelector('[data-guide-video]')!;
    this.fallbackEl = this.dialog.querySelector('[data-guide-fallback]')!;
    this.hintEl = this.dialog.querySelector('[data-guide-hint]')!;
    this.keysEl = this.dialog.querySelector('[data-guide-keys]')!;
    this.titleEl = this.dialog.querySelector('[data-guide-topic-title]')!;
    this.countEl = this.dialog.querySelector('[data-guide-count]')!;
    this.navEl = this.dialog.querySelector('[data-guide-nav]')!;
    this.prevBtn = this.dialog.querySelector('[data-guide-prev]')!;
    this.nextBtn = this.dialog.querySelector('[data-guide-next]')!;
    this.platformBtns = this.dialog.querySelectorAll('[data-guide-platform]');

    this.navEl.innerHTML = GUIDE_TOPICS.map(
      (topic, i) => `
        <button type="button" class="guide-nav-item" data-guide-idx="${i}" aria-pressed="false">
          <span class="guide-nav-num">${topic.num}</span>
          <span class="guide-nav-label">${esc(t(topic.title))}</span>
        </button>
      `
    ).join('');

    this.videoEl.addEventListener('error', () => {
      if (this.activeVideoUrl) this.fallbackEl.hidden = false;
    });
    this.videoEl.addEventListener('loadeddata', () => {
      this.fallbackEl.hidden = true;
      void this.videoEl.play().catch(() => {});
    });

    this.dialog.addEventListener('pointerdown', (e) => {
      this.backdropDown = e.target === this.dialog;
    });
    this.dialog.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (this.backdropDown && e.target === this.dialog && this.dialog.open) {
        this.onUiClick?.('back');
        this.close();
      }
      this.backdropDown = false;
      if (!target) return;

      if (target.closest('[data-guide-close]')) {
        this.onUiClick?.('back');
        this.close();
        return;
      }

      const platBtn = target.closest<HTMLButtonElement>('[data-guide-platform]');
      if (platBtn) {
        const nextPlat = platBtn.dataset.guidePlatform === 'mobile' ? 'mobile' : 'pc';
        if (nextPlat !== this.platform) {
          this.platform = nextPlat;
          this.onUiClick?.('tap');
          this.syncPlatformAndCopy();
        }
        return;
      }

      const navBtn = target.closest<HTMLButtonElement>('[data-guide-idx]');
      if (navBtn) {
        const nextIdx = Number(navBtn.dataset.guideIdx);
        if (Number.isInteger(nextIdx) && nextIdx >= 0 && nextIdx < GUIDE_TOPICS.length && nextIdx !== this.activeIdx) {
          this.activeIdx = nextIdx;
          this.onUiClick?.('tap');
          this.syncTopic(true);
        }
        return;
      }

      if (target.closest('[data-guide-prev]')) {
        if (this.activeIdx > 0) {
          this.activeIdx -= 1;
          this.onUiClick?.('tap');
          this.syncTopic(true);
        }
        return;
      }

      if (target.closest('[data-guide-next]')) {
        if (this.activeIdx < GUIDE_TOPICS.length - 1) {
          this.activeIdx += 1;
          this.onUiClick?.('tap');
          this.syncTopic(true);
        }
      }
    });

    this.dialog.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        if (this.activeIdx < GUIDE_TOPICS.length - 1) {
          this.activeIdx += 1;
          this.syncTopic(true);
        }
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        if (this.activeIdx > 0) {
          this.activeIdx -= 1;
          this.syncTopic(true);
        }
      }
    });

    this.dialog.addEventListener('close', () => {
      this.unloadVideo();
    });
  }

  private unloadVideo() {
    this.activeVideoUrl = '';
    try {
      this.videoEl.pause();
      this.videoEl.removeAttribute('src');
      this.videoEl.load();
    } catch {
      // ignore
    }
    this.fallbackEl.hidden = true;
  }

  private refreshStaticLabels() {
    const titleNode = this.dialog.querySelector('#guide-modal-title');
    if (titleNode) titleNode.textContent = t('Hướng dẫn');
    this.dialog.querySelectorAll<HTMLButtonElement>('[data-guide-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.guideIdx);
      const topic = GUIDE_TOPICS[idx];
      const lbl = btn.querySelector('.guide-nav-label');
      if (topic && lbl) lbl.textContent = t(topic.title);
    });
    const prevSpan = this.prevBtn.querySelector('span');
    if (prevSpan) prevSpan.textContent = t('Trước');
    const nextSpan = this.nextBtn.querySelector('span');
    if (nextSpan) nextSpan.textContent = t('Tiếp');
    const doneBtn = this.dialog.querySelector<HTMLButtonElement>('.guide-done-btn');
    if (doneBtn) doneBtn.textContent = t('Đã hiểu');
  }

  private syncPlatformAndCopy() {
    this.platformBtns.forEach((btn) => {
      const active = btn.dataset.guidePlatform === this.platform;
      btn.setAttribute('aria-selected', String(active));
      btn.classList.toggle('is-active', active);
    });

    const topic = GUIDE_TOPICS[this.activeIdx] ?? GUIDE_TOPICS[0];
    const info = this.platform === 'mobile' ? topic.mobile : topic.pc;
    this.titleEl.textContent = t(topic.title);
    this.hintEl.textContent = t(info.hint);
    this.keysEl.innerHTML = info.keys.map((k) => `<kbd class="guide-key">${esc(t(k))}</kbd>`).join('');
  }

  private syncTopic(loadMedia: boolean) {
    const topic = GUIDE_TOPICS[this.activeIdx] ?? GUIDE_TOPICS[0];
    const total = String(GUIDE_TOPICS.length).padStart(2, '0');
    this.countEl.textContent = `${topic.num} / ${total}`;

    this.navEl.querySelectorAll<HTMLButtonElement>('[data-guide-idx]').forEach((btn) => {
      const active = Number(btn.dataset.guideIdx) === this.activeIdx;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active', active);
    });

    this.prevBtn.disabled = this.activeIdx <= 0;
    this.nextBtn.disabled = this.activeIdx >= GUIDE_TOPICS.length - 1;
    this.syncPlatformAndCopy();

    if (loadMedia && this.activeVideoUrl !== topic.video) {
      this.activeVideoUrl = topic.video;
      this.fallbackEl.hidden = true;
      this.videoEl.src = topic.video;
      this.videoEl.load();
      void this.videoEl.play().catch(() => {});
    }
  }

  open(initialTopicId?: string) {
    this.platform = detectDefaultPlatform();
    if (initialTopicId) {
      const idx = GUIDE_TOPICS.findIndex((item) => item.id === initialTopicId);
      if (idx >= 0) this.activeIdx = idx;
    }
    this.refreshStaticLabels();
    if (!this.dialog.open) this.dialog.showModal();
    this.syncTopic(true);
  }

  close() {
    if (this.dialog.open) this.dialog.close();
    this.unloadVideo();
  }

  dispose() {
    this.close();
    this.dialog.remove();
  }
}
